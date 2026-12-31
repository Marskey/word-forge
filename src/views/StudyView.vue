<script setup lang="ts">
import { t } from '../i18n'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useLibrary } from '../stores/library'
import { cardTypes, modeLabels, type CardType, type Rating, type ReviewInput, type StudyCard, type Word } from '../domain/models'
import { dueCards, isSpellingCorrect } from '../domain/learning'
import { spellingDiff } from '../domain/spelling-diff'
import { formatDate } from '../domain/format'
import { buildStudyQueue, compareStudyGroups, isLearningCard, type StudyGroup } from '../domain/study-queue'
import { schedulerReady } from '../adapters/scheduler'
import { audio, preferredAudioInfo } from '../adapters/audio'
import { phoneticLabel, pronunciationFor } from '../domain/content'
import SenseContent from '../components/SenseContent.vue'
import SpellingPrompt from '../components/SpellingPrompt.vue'
import SpellingDiff from '../components/SpellingDiff.vue'
import WordFamily from '../components/WordFamily.vue'
import AppIcon from '../components/AppIcon.vue'

const route = useRoute()
const store = useLibrary()
const initialMode = cardTypes.includes(route.query.mode as CardType) ? route.query.mode as CardType : route.query.start === 'recognition' ? 'recognition' : 'all'
const selected = ref<CardType | 'all'>(initialMode)
type SessionItem = StudyGroup & { word: Word; retry?: boolean }
const queue = ref<SessionItem[]>([])
const current = ref<SessionItem>()
const started = ref(false)
const autoStart = route.query.start === 'recognition' || route.query.start === 'all'
const starting = ref(autoStart)
const complete = ref(0)
const skipped = ref(0)
const saving = ref(false)
const advancing = ref(false)
const answer = ref('')
const revealed = ref(false)
const correct = ref<boolean | null>(null)
const forgotten = ref(false)
const originalAnswer = ref<string | null>(null)
const practice = ref('')
const practiceResult = ref<boolean | null>(null)
const error = ref('')
const audioError = ref('')
const audioInfo = ref(preferredAudioInfo())
const playing = ref(false)
const heard = ref(false)
const rate = ref(1)
const input = ref<HTMLInputElement>()
const verdict = ref<HTMLElement>()
const firstAction = ref<HTMLButtonElement>()
const reviewedAt = ref('')
const responseMs = ref(0)
let startedAt = 0
let eventId = ''
let pendingSubmission: ReviewInput | null = null
let audioGeneration = 0
let alive = true
let startInFlight = false
let wakeTimer: ReturnType<typeof setTimeout> | undefined
const index = computed(() => complete.value + skipped.value)
const total = ref(0)
const awaitingRecognition = computed(() => !!current.value?.recognition && current.value.card.cardType === 'listening')
const answerDiff = computed(() => current.value && correct.value === false && !forgotten.value && originalAnswer.value !== null
  ? spellingDiff(originalAnswer.value, current.value.word.lemma) : null)
const practiceDiff = computed(() => current.value && practiceResult.value === false && practice.value.trim()
  ? spellingDiff(practice.value, current.value.word.lemma) : null)
const selectedPlan = computed(() => selected.value === 'all' ? store.studyPlan : buildStudyQueue(store.data, store.now, selected.value))
const available = computed(() => selectedPlan.value.cards)
const waitingForSiblings = computed(() => !available.value.length && selectedPlan.value.coolingCount > 0)
const nextStepAt = computed(() => {
  const next = Math.min(...queue.value.map(item => Date.parse(item.card.dueAt)))
  return Number.isFinite(next) ? new Date(next).toISOString() : null
})
const finished = computed(() => started.value && !current.value && !queue.value.length)
const ratings: { rating: Rating; en: string }[] = [
  { rating: 1, en: 'Again' }, { rating: 2, en: 'Hard' },
  { rating: 3, en: 'Good' }, { rating: 4, en: 'Easy' },
]

async function prepare() {
  audioGeneration++
  audio.stop()
  playing.value = false
  heard.value = false
  answer.value = ''
  revealed.value = false
  correct.value = null
  forgotten.value = false
  originalAnswer.value = null
  practice.value = ''
  practiceResult.value = null
  error.value = ''
  audioError.value = ''
  pendingSubmission = null
  eventId = crypto.randomUUID()
  startedAt = performance.now()
  reviewedAt.value = ''
  responseMs.value = 0
  const item = current.value
  audioInfo.value = preferredAudioInfo(item ? pronunciationFor(item.word) : undefined)
  if (item) {
    // Load the lazy FSRS model before practice begins, even without time previews.
    await schedulerReady()
  }
  await nextTick()
  if (current.value?.card.cardType === 'spelling') input.value?.focus()
  else firstAction.value?.focus()
  if (selected.value === 'all' && current.value?.card.cardType === 'listening') void play()
}

// Keep the active question stable. Due learning steps only join at a card
// boundary, so a timer or cloud refresh never replaces an unfinished answer.
async function advance() {
  if (advancing.value || !alive || !started.value) return
  advancing.value = true
  clearTimeout(wakeTimer)
  try {
    const now = new Date()
    store.now = now
    const previous = current.value
    if (previous?.recognition && previous.card.cardType === 'listening') {
      current.value = { ...previous, card: previous.recognition }
      await prepare()
      return
    }
    // Again retries follow the original questions in submission order,
    // independent of the saved FSRS due time.
    const next = queue.value.filter(item => !item.retry && Date.parse(item.card.dueAt) <= now.getTime())
      .sort(compareStudyGroups)[0] ?? queue.value.find(item => item.retry)
    current.value = next
    if (next) {
      queue.value.splice(queue.value.findIndex(item => item.card.id === next.card.id), 1)
      await prepare()
    } else {
      audio.stop()
      await nextTick()
      window.scrollTo({ left: 0, top: 0 })
      if (nextStepAt.value) {
        const delay = Math.min(2147483647, Math.max(1, Date.parse(nextStepAt.value) - Date.now()))
        wakeTimer = setTimeout(() => { void advance().catch(showError) }, delay)
      }
    }
  } finally { advancing.value = false }
}

function showError(e: unknown) {
  if (alive) error.value = e instanceof Error ? e.message : '无法继续复习，请重新加载。'
}

function end() {
  if (saving.value) return
  clearTimeout(wakeTimer)
  started.value = false
  audioGeneration++
  audio.stop()
}

function snapshotCard(card: StudyCard) {
  return structuredClone({ ...card, fsrsState: { ...card.fsrsState } })
}

async function start() {
  if (startInFlight) return
  startInFlight = true
  starting.value = true
  error.value = ''
  try {
    await store.refresh()
    if (!alive) return
    const words = new Map(store.data.words.map(word => [word.id, word]))
    queue.value = selectedPlan.value.groups.map(({ card, recognition }) => {
      const word = words.get(card.wordId)!
      return { card: snapshotCard(card), recognition: recognition && snapshotCard(recognition), word: { ...word, tags: [...word.tags] } }
    })
    total.value = available.value.length
    current.value = undefined
    complete.value = 0
    skipped.value = 0
    if (!queue.value.length) { started.value = false; return }
    started.value = true
    starting.value = false
    await advance()
  } catch (e) { if (alive) error.value = e instanceof Error ? e.message : '无法开始复习，请重试。' }
  finally { starting.value = false; startInFlight = false }
}

function reveal(giveUp = false) {
  if (!current.value || revealed.value) return
  if (current.value.card.cardType !== 'recognition') {
    if ((!giveUp && !answer.value.trim()) || (current.value.card.cardType === 'listening' && !heard.value)) return
    forgotten.value = giveUp
    originalAnswer.value = giveUp ? '' : answer.value
    correct.value = !giveUp && isSpellingCorrect(answer.value, current.value.word.lemma)
  }
  reviewedAt.value = new Date().toISOString()
  responseMs.value = Math.max(0, Math.round(performance.now() - startedAt))
  // Dismiss the mobile keyboard before removing its focused input.
  input.value?.blur()
  revealed.value = true
  void nextTick(() => {
    firstAction.value?.focus({ preventScroll: true })
    // A multi-sense prompt can leave the verdict above the viewport.
    if (verdict.value && verdict.value.getBoundingClientRect().top < (window.visualViewport?.offsetTop ?? 0)) {
      window.scrollTo({ left: 0, top: 0, behavior: 'instant' })
    }
  })
}

async function play() {
  const item = current.value
  if (!item || playing.value) return
  const generation = ++audioGeneration
  audioError.value = ''
  playing.value = true
  try {
    await audio.play(item.word.lemma, rate.value, pronunciationFor(item.word), info => { if (alive && generation === audioGeneration) audioInfo.value = info })
    if (alive && generation === audioGeneration) {
      heard.value = true
      if (!revealed.value && item.card.cardType === 'listening') { await nextTick(); input.value?.focus() }
    }
  } catch (e) { if (alive && generation === audioGeneration) audioError.value = e instanceof Error ? e.message : '发音失败，可以重试或跳过。' }
  finally { if (generation === audioGeneration) playing.value = false }
}

async function grade(rating: Rating) {
  const item = current.value
  if (!item || !revealed.value || saving.value || advancing.value || (correct.value === false && rating !== 1)) return
  if (pendingSubmission && pendingSubmission.rating !== rating) return
  saving.value = true
  error.value = ''
  pendingSubmission ??= { id: eventId, cardId: item.card.id, expectedVersion: item.card.version, reviewedAt: reviewedAt.value, isCorrect: correct.value, rating, responseMs: responseMs.value, answerText: originalAnswer.value }
  try {
    const updated = await store.review(pendingSubmission, item, selected.value === 'all')
    if (!alive) return
    if (!item.retry && (rating === 1 || (selected.value !== 'all' && isLearningCard(updated)))) {
      // Paired grades are consecutive. Rebuild the pair only if both cards need a retry.
      const last = queue.value.at(-1)
      if (updated.cardType === 'recognition' && last?.retry && last.card.cardType === 'listening'
        && last.card.wordId === updated.wordId) {
        last.recognition = updated
      } else {
        queue.value.push({ card: updated, word: item.word, retry: rating === 1 })
      }
      total.value++
    }
    complete.value++
    pendingSubmission = null
    await advance()
  } catch (e) { error.value = e instanceof Error ? e.message : '保存失败，请点击相同评级重试。' }
  finally { saving.value = false }
}

async function skip() {
  if (saving.value || advancing.value || !current.value) return
  skipped.value++
  await advance().catch(showError)
}

function practiceAgain() {
  practiceResult.value = isSpellingCorrect(practice.value, current.value?.word.lemma ?? '')
}

function keydown(e: KeyboardEvent) {
  if (!started.value || !current.value || e.isComposing || e.repeat || document.querySelector('dialog[open]')) return
  if (e.altKey && e.code === 'KeyP') { e.preventDefault(); void play(); return }
  const tag = (e.target as HTMLElement).tagName
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return
  if (e.code === 'Space' && current.value.card.cardType === 'recognition' && !revealed.value) { e.preventDefault(); reveal() }
  if (revealed.value && /^[1-4]$/.test(e.key)) { e.preventDefault(); void grade(Number(e.key) as Rating) }
}

onMounted(() => {
  window.addEventListener('keydown', keydown)
  if (autoStart) void start()
})
onBeforeUnmount(() => { alive = false; clearTimeout(wakeTimer); audioGeneration++; audio.stop(); window.removeEventListener('keydown', keydown) })
watch(() => store.now, () => {
  if (started.value && !starting.value && !saving.value && !current.value && !error.value && nextStepAt.value && Date.parse(nextStepAt.value) <= Date.now()) void advance().catch(showError)
})
</script>

<template>
  <div class="page-heading study-heading"><h1>{{ t('专注复习') }}</h1></div>
  <div v-if="error" class="alert alert-error" role="alert">{{ t(error) }}<button v-if="started" class="btn btn-soft" @click="end">{{ t('返回选择，重新加载') }}</button></div>
  <section v-if="starting" class="panel loading-state" role="status" :aria-label="t('正在准备复习')">{{ t('正在准备复习…') }}</section>
  <section v-else-if="!started" class="study-setup">
    <h2>{{ t('选择训练') }}</h2>
    <div class="study-options">
      <button v-for="mode in (['all', ...cardTypes] as const)" :key="mode" :class="{ selected: selected === mode }"
        :aria-pressed="selected === mode" @click="selected = mode">
        <span class="mode-icon" :class="{ sage: mode === 'recognition', peach: mode === 'spelling', lavender: mode === 'listening' }">
          <AppIcon :name="mode === 'all' ? 'study' : mode === 'recognition' ? 'book' : mode === 'spelling' ? 'keyboard' : 'headphones'" :size="24" />
        </span>
        <strong>{{ mode === 'all' ? t('综合复习') : t(modeLabels[mode]) }}</strong>
        <small>{{ t('{0} 张待学习', mode === 'all' ? store.studyPlan.cards.length : dueCards(store.data, store.now, mode).length) }}</small>
        <AppIcon v-if="selected === mode" class="selected-mode" name="completed" :size="18" />
      </button>
    </div>
    <p v-if="!available.length && selectedPlan.nextAvailableAt" class="study-note" role="status">{{ t('下次复习时间：{0}。', formatDate(selectedPlan.nextAvailableAt)) }}</p>
    <button class="btn btn-primary start-study" :disabled="!available.length" @click="start">{{ available.length ? t('开始练习 · {0} 张卡片', available.length) : waitingForSiblings ? t('稍后再来复习') : t('当前没有到期卡片') }}<AppIcon name="arrow" :size="18" /></button>
    <RouterLink v-if="!available.length && !selectedPlan.nextAvailableAt" to="/words" class="text-link">{{ t('前往词库添加单词') }}</RouterLink>
  </section>
  <section v-else-if="!current && nextStepAt" class="study-finished">
    <span class="setup-symbol"><AppIcon name="clock" :size="34" /></span><h2>{{ t('等待下一次练习') }}</h2>
    <p>{{ t('已保存 {0} 次复习', complete) }}<span v-if="skipped">{{ t('，跳过 {0} 张卡片', skipped) }}</span>。</p>
    <p role="status">{{ t('下次复习时间：{0}，到期后自动继续。', formatDate(nextStepAt)) }}</p>
    <div class="flex justify-center flex-wrap gap-3"><RouterLink to="/" class="btn btn-primary">{{ t('返回学习概览') }}</RouterLink><button class="btn btn-outline" @click="end">{{ t('结束本轮') }}</button></div>
  </section>
  <section v-else-if="finished" class="study-finished">
    <span class="finish-check"><AppIcon name="check" :size="40" /></span><h2>{{ complete && !skipped ? t('本轮已完成') : t('这轮练习结束了') }}</h2><p>{{ t('已保存 {0} 次复习', complete) }}<span v-if="skipped">{{ t('，跳过 {0} 张卡片', skipped) }}</span>。</p>
    <p v-if="!available.length && selectedPlan.nextAvailableAt" role="status">{{ t('下次复习时间：{0}。', formatDate(selectedPlan.nextAvailableAt)) }}</p>
    <div class="flex justify-center flex-wrap gap-3"><RouterLink to="/" class="btn btn-primary">{{ t('返回学习概览') }}</RouterLink><button class="btn btn-outline" @click="end">{{ t('重新选择训练') }}</button></div>
  </section>
  <div v-else-if="current" class="review-layout">
    <div class="review-progress"><span>{{ t(modeLabels[current.card.cardType]) }}<small>{{ index + 1 }} / {{ total }}</small></span><button class="text-link" :disabled="saving" @click="end">{{ t('结束本轮') }}</button><div class="progress-track"><div :style="{ width: `${index / total * 100}%` }" /></div></div>
    <section class="review-card" :class="{ 'answer-revealed': revealed }">
      <span class="prompt-label">{{ current.card.cardType === 'recognition' ? t('回忆单词含义') : current.card.cardType === 'spelling' ? t('根据释义拼写单词') : t('听音拼写单词') }}</span>
      <template v-if="current.card.cardType === 'recognition'">
        <h2 class="review-lemma" lang="en">{{ current.word.lemma }}</h2>
        <p v-if="current.word.phonetic" class="muted">{{ current.word.phonetic }}<small class="block text-xs">{{ current.word.enrichment?.sources.phonetic ? phoneticLabel(current.word, t) : t('手动标注') }}</small></p>
        <button class="btn btn-soft" :disabled="playing" @click="play"><AppIcon name="sound" :size="18" />{{ playing ? t('播放中…') : t('播放发音') }}</button>
        <button v-if="!revealed" ref="firstAction" class="btn btn-primary reveal-button" @click="reveal()">{{ current.recognition ? t('揭晓释义') : t('显示答案') }}<AppIcon name="arrow" :size="18" /></button>
      </template>
      <template v-else>
        <template v-if="current.card.cardType === 'spelling'"><SpellingPrompt v-if="!revealed" :key="current.card.id" :word="current.word" /></template>
        <div v-else class="listening-prompt"><button ref="firstAction" class="listen-button" :disabled="playing" :aria-label="t('播放听写发音')" @click="play"><AppIcon name="sound" :size="36" /></button><span>{{ playing ? t('仔细听…') : heard ? t('可以再次播放') : t('点击播放美式发音') }}</span><label class="speech-rate">{{ t('播放速度') }}<select v-model.number="rate" :aria-label="t('播放速度')"><option :value="0.7">{{ t('0.7× 慢速') }}</option><option :value="1">{{ t('1× 正常') }}</option><option :value="1.2">{{ t('1.2× 稍快') }}</option></select></label></div>
        <form v-if="!revealed" class="answer-form" @submit.prevent="reveal()"><label class="sr-only" for="spelling-answer">{{ t('英文拼写') }}</label><input id="spelling-answer" ref="input" v-model="answer" name="recall-input" lang="en" type="text" inputmode="text" autocomplete="off" autocorrect="off" autocapitalize="none" :spellcheck="false" :disabled="saving" :placeholder="t('输入完整英文拼写')" aria-describedby="answer-hint" maxlength="200" data-lpignore="true" data-1p-ignore="true" /><p id="answer-hint" class="muted text-xs">{{ t('忽略首尾空格和大小写 · Enter 提交') }}</p><button type="submit" class="btn btn-primary" :disabled="!answer.trim() || (current.card.cardType === 'listening' && !heard)">{{ t('检查拼写') }}<AppIcon name="arrow" :size="18" /></button><button type="button" class="text-link block mx-auto mt-4" :disabled="saving || (current.card.cardType === 'listening' && !heard)" @click="reveal(true)">{{ t('想不起来') }}</button></form>
      </template>
      <p v-if="audioInfo.warning" role="status" class="audio-fallback-note">{{ t(audioInfo.warning) }}</p>
      <p v-if="audioError" class="alert alert-error" role="alert">{{ t(audioError) }}</p>
      <div v-if="revealed" class="answer-content" aria-live="polite">
        <div v-if="current.card.cardType !== 'recognition'" ref="verdict" class="answer-verdict" :class="correct ? 'correct' : 'incorrect'">
          <AppIcon :name="correct ? 'check' : 'close'" :size="19" />{{ correct ? t('拼写正确，做得好！') : forgotten ? t('想不起来，先看答案再巩固。') : t('这次还没拼对，没关系，再巩固一次。') }}
          <span v-if="answerDiff" class="original-answer">{{ t('你的答案：') }}<SpellingDiff :parts="answerDiff" /></span>
        </div>
        <h2 v-if="current.card.cardType !== 'recognition'" class="correct-spelling" lang="en">
          <SpellingDiff v-if="answerDiff" :parts="answerDiff" show-expected />
          <template v-else>{{ current.word.lemma }}</template>
        </h2>
        <p v-if="current.card.cardType !== 'recognition' && current.word.phonetic" class="muted">{{ current.word.phonetic }}<small class="block text-xs">{{ phoneticLabel(current.word, t) }}</small></p>
        <button v-if="current.card.cardType === 'spelling'" class="btn btn-soft" :disabled="playing" @click="play"><AppIcon name="sound" :size="17" />{{ playing ? t('播放中…') : t('播放发音') }}</button>
        <template v-if="!awaitingRecognition">
          <SenseContent :key="current.card.id" :word="current.word" />
          <WordFamily :key="current.card.id" :word="current.word" reviewing />
        </template>
        <form v-if="correct === false" class="retry-form" @submit.prevent="practiceAgain">
          <label class="sr-only" for="practice-input">{{ t('再次练习拼写') }}</label>
          <input id="practice-input" v-model="practice" lang="en" autocomplete="off" autocorrect="off" autocapitalize="none" :spellcheck="false" :placeholder="t('再拼一遍')" maxlength="200" @input="practiceResult = null" />
          <button class="btn btn-outline" type="submit">{{ t('检查') }}</button>
          <span v-if="practiceResult !== null" :class="practiceResult ? 'success-text' : 'error-text'" role="status">
            <SpellingDiff v-if="practiceDiff" :parts="practiceDiff" />
            <template v-else>{{ practiceResult ? t('这次拼对了！本次首次作答仍记录为失败。') : t('再看看正确拼写，继续试试。') }}</template>
          </span>
        </form>
      </div>
    </section>
    <section v-if="revealed" class="rating-section" :aria-busy="saving" :aria-labelledby="current.recognition ? 'rating-heading' : undefined">
      <h2 v-if="current.recognition" id="rating-heading" class="mb-2 text-sm">{{ awaitingRecognition ? t('听写评分') : t('词义评分') }}</h2>
      <div class="rating-grid" :class="{ 'only-again': correct === false }"><button v-for="r in ratings.filter(r => correct !== false || r.rating === 1)" :key="r.rating" :ref="el => { if (r.rating === 1) firstAction = el as HTMLButtonElement }" class="rating-button" :class="`rating-${r.rating}`" lang="en" :aria-keyshortcuts="String(r.rating)" :disabled="saving || advancing || (!!pendingSubmission && pendingSubmission.rating !== r.rating)" @click="grade(r.rating)">{{ r.en }}</button></div>
    </section>
    <div class="review-bottom"><span><AppIcon name="sound" :size="16" />{{ t('{0} · Alt + P 播放', t(audioInfo.label)) }}</span><button class="text-link" :disabled="saving || advancing" @click="skip">{{ t('跳过此卡片 →') }}</button></div>
  </div>
</template>
