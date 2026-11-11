<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useLibrary } from '../stores/library'
import { cardTypes, modeLabels, type CardType, type Rating, type ReviewInput, type StudyCard, type Word } from '../domain/models'
import { dueCards, isSpellingCorrect } from '../domain/learning'
import { formatDate, intervalLabel } from '../domain/format'
import { buildStudyQueue } from '../domain/study-queue'
import { schedulerAdapter } from '../adapters/scheduler'
import { audio, preferredAudioInfo } from '../adapters/audio'
import { phoneticLabel, pronunciationFor } from '../domain/content'
import SenseContent from '../components/SenseContent.vue'
import SpellingPrompt from '../components/SpellingPrompt.vue'
import WordFamily from '../components/WordFamily.vue'
import AppIcon from '../components/AppIcon.vue'
import { useAudioCache } from '../stores/audio-cache'

const route = useRoute()
const store = useLibrary()
const cache = useAudioCache()
const initialMode = cardTypes.includes(route.query.mode as CardType) ? route.query.mode as CardType : 'all'
const selected = ref<CardType | 'all'>(initialMode)
const queue = ref<{ card: StudyCard; word: Word }[]>([])
const index = ref(0)
const started = ref(false)
const starting = ref(route.query.start === 'all')
const complete = ref(0)
const skipped = ref(0)
const saving = ref(false)
const answer = ref('')
const revealed = ref(false)
const correct = ref<boolean | null>(null)
const originalAnswer = ref<string | null>(null)
const practice = ref('')
const practiceResult = ref<boolean | null>(null)
const error = ref('')
const audioError = ref('')
const audioInfo = ref(preferredAudioInfo())
const playing = ref(false)
const preparingAudio = ref(false)
const heard = ref(false)
const rate = ref(1)
const input = ref<HTMLInputElement>()
const firstAction = ref<HTMLButtonElement>()
const reviewedAt = ref('')
const responseMs = ref(0)
const previews = ref<{ rating: Rating; dueAt: string }[]>([])
let startedAt = 0
let eventId = ''
let pendingSubmission: ReviewInput | null = null
let audioGeneration = 0
let alive = true
let startInFlight = false
const current = computed(() => queue.value[index.value])
const mixedPlan = computed(() => buildStudyQueue(store.data, store.now))
const available = computed(() => selected.value === 'all' ? mixedPlan.value.cards : dueCards(store.data, store.now, selected.value))
const waitingForSiblings = computed(() => selected.value === 'all' && !available.value.length && mixedPlan.value.coolingCount > 0)
const finished = computed(() => started.value && !current.value)
const ratings: { rating: Rating; en: string; zh: string }[] = [
  { rating: 1, en: 'Again', zh: '还没记住' }, { rating: 2, en: 'Hard', zh: '有点吃力' },
  { rating: 3, en: 'Good', zh: '顺利想起' }, { rating: 4, en: 'Easy', zh: '非常轻松' },
]

async function prepare() {
  audioGeneration++
  audio.stop()
  playing.value = false
  heard.value = false
  answer.value = ''
  revealed.value = false
  correct.value = null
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
    preparingAudio.value = true
    try { await audio.prepare(pronunciationFor(item.word)) }
    finally { preparingAudio.value = false }
    const scheduler = await schedulerAdapter()
    previews.value = scheduler.preview(item.card.fsrsState, new Date())
  }
  await nextTick()
  if (current.value?.card.cardType === 'spelling') input.value?.focus()
  else firstAction.value?.focus()
}

async function start() {
  if (startInFlight) return
  startInFlight = true
  starting.value = true
  error.value = ''
  try {
    await store.refresh()
    if (!alive) return
    queue.value = available.value.flatMap(card => {
      const word = store.data.words.find(w => w.id === card.wordId)
      return word ? [{ card: structuredClone({ ...card, fsrsState: { ...card.fsrsState } }), word: { ...word, tags: [...word.tags] } }] : []
    })
    index.value = 0
    complete.value = 0
    skipped.value = 0
    if (!queue.value.length) { started.value = false; return }
    started.value = true
    starting.value = false
    await prepare()
  } catch (e) { if (alive) error.value = e instanceof Error ? e.message : '无法开始复习，请重试。' }
  finally { starting.value = false; startInFlight = false }
}

function reveal() {
  if (!current.value || revealed.value) return
  reviewedAt.value = new Date().toISOString()
  responseMs.value = Math.max(0, Math.round(performance.now() - startedAt))
  if (current.value.card.cardType !== 'recognition') {
    if (!answer.value.trim() || (current.value.card.cardType === 'listening' && !heard.value)) return
    originalAnswer.value = answer.value
    correct.value = isSpellingCorrect(answer.value, current.value.word.lemma)
  }
  // Dismiss the mobile keyboard before removing its focused input. Keep the
  // reading position when moving keyboard focus to the rating controls.
  input.value?.blur()
  revealed.value = true
  void nextTick(() => { firstAction.value?.focus({ preventScroll: true }) })
}

async function play() {
  const item = current.value
  if (!item || playing.value || preparingAudio.value) return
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
  if (!item || !revealed.value || saving.value || (correct.value === false && rating !== 1)) return
  if (pendingSubmission && pendingSubmission.rating !== rating) return
  saving.value = true
  error.value = ''
  pendingSubmission ??= { id: eventId, cardId: item.card.id, expectedVersion: item.card.version, reviewedAt: reviewedAt.value, isCorrect: correct.value, rating, responseMs: responseMs.value, answerText: originalAnswer.value }
  try {
    await store.review(pendingSubmission)
    complete.value++
    index.value++
    await prepare()
  } catch (e) { error.value = e instanceof Error ? e.message : '保存失败，请点击相同评级重试。' }
  finally { saving.value = false }
}

async function skip() {
  if (saving.value) return
  skipped.value++
  index.value++
  await prepare()
}

function practiceAgain() {
  practiceResult.value = isSpellingCorrect(practice.value, current.value?.word.lemma ?? '')
}

function keydown(e: KeyboardEvent) {
  if (!current.value || e.isComposing || e.repeat || document.querySelector('dialog[open]')) return
  if (e.altKey && e.code === 'KeyP') { e.preventDefault(); void play(); return }
  const tag = (e.target as HTMLElement).tagName
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return
  if (e.code === 'Space' && current.value.card.cardType === 'recognition' && !revealed.value) { e.preventDefault(); reveal() }
  if (revealed.value && /^[1-4]$/.test(e.key)) { e.preventDefault(); void grade(Number(e.key) as Rating) }
}

onMounted(() => {
  window.addEventListener('keydown', keydown)
  if (route.query.start === 'all') void start()
})
onBeforeUnmount(() => { alive = false; audioGeneration++; audio.stop(); window.removeEventListener('keydown', keydown) })
watch(() => cache.revision, () => { if (current.value) void audio.prepare(pronunciationFor(current.value.word)) })
</script>

<template>
  <div class="page-heading"><h1>专注复习</h1></div>
  <div v-if="error" class="alert alert-error" role="alert">{{ error }}<button v-if="started" class="btn btn-soft" @click="started = false">返回选择，重新加载</button></div>
  <section v-if="starting" class="panel loading-state" role="status" aria-label="正在准备复习">正在准备复习…</section>
  <section v-else-if="!started" class="panel study-setup">
    <span class="setup-symbol"><AppIcon name="target" :size="34" /></span><h2>选择训练</h2>
    <div class="study-options"><button v-for="mode in (['all', ...cardTypes] as const)" :key="mode" :class="{ selected: selected === mode }" :aria-pressed="selected === mode" @click="selected = mode"><AppIcon :name="mode === 'all' ? 'study' : mode === 'recognition' ? 'book' : mode === 'spelling' ? 'keyboard' : 'headphones'" /><strong>{{ mode === 'all' ? '综合复习' : modeLabels[mode] }}</strong><small>{{ mode === 'all' ? mixedPlan.cards.length : dueCards(store.data, store.now, mode).length }} 张待学习</small></button></div>
    <p v-if="waitingForSiblings && mixedPlan.nextUnlockAt" class="study-note" role="status">下次复习时间：{{ formatDate(mixedPlan.nextUnlockAt) }}。</p>
    <button class="btn btn-primary start-study" :disabled="!available.length" @click="start">{{ available.length ? `开始练习 · ${available.length} 张卡片` : waitingForSiblings ? '稍后再来复习' : '当前没有到期卡片' }}<AppIcon name="arrow" :size="18" /></button>
    <RouterLink v-if="!available.length && !waitingForSiblings" to="/words" class="text-link">前往词库添加单词</RouterLink>
  </section>
  <section v-else-if="finished" class="panel study-finished">
    <span class="finish-check"><AppIcon name="check" :size="40" /></span><h2>{{ complete ? '本轮已完成' : '这轮练习结束了' }}</h2><p>已保存 {{ complete }} 次复习<span v-if="skipped">，跳过 {{ skipped }} 张卡片</span>。</p>
    <div class="flex justify-center flex-wrap gap-3"><RouterLink to="/" class="btn btn-primary">返回学习概览</RouterLink><button class="btn btn-outline" @click="started = false">重新选择训练</button></div>
  </section>
  <div v-else-if="current" class="review-layout">
    <div class="review-progress"><span>{{ modeLabels[current.card.cardType] }}<small>{{ index + 1 }} / {{ queue.length }}</small></span><button class="text-link" :disabled="saving" @click="started = false; audio.stop()">结束本轮</button><div class="progress-track"><div :style="{ width: `${index / queue.length * 100}%` }" /></div></div>
    <section class="panel review-card" :class="{ 'answer-revealed': revealed }">
      <span class="prompt-label">{{ current.card.cardType === 'recognition' ? '回忆单词含义' : current.card.cardType === 'spelling' ? '根据释义拼写单词' : '听音拼写单词' }}</span>
      <template v-if="current.card.cardType === 'recognition'"><h2 class="review-lemma" lang="en">{{ current.word.lemma }}</h2><p v-if="current.word.phonetic" class="muted">{{ current.word.phonetic }}<small class="block text-xs">{{ current.word.enrichment?.sources.phonetic ? phoneticLabel(current.word) : '手动标注' }}</small></p><button class="btn btn-soft" :disabled="playing || preparingAudio" @click="play"><AppIcon name="sound" :size="18" />{{ playing ? '播放中…' : '播放发音' }}</button><button v-if="!revealed" ref="firstAction" class="btn btn-primary reveal-button" @click="reveal">显示答案<AppIcon name="arrow" :size="18" /></button></template>
      <template v-else>
        <template v-if="current.card.cardType === 'spelling'"><SpellingPrompt v-if="!revealed" :key="current.card.id" :word="current.word" /></template>
        <div v-else class="listening-prompt"><button ref="firstAction" class="listen-button" :disabled="playing || preparingAudio" aria-label="播放听写发音" @click="play"><AppIcon name="sound" :size="36" /></button><span>{{ playing ? '仔细听…' : heard ? '可以再次播放' : '点击播放美式发音' }}</span><label class="speech-rate">播放速度<select v-model.number="rate" aria-label="播放速度"><option :value="0.7">0.7× 慢速</option><option :value="1">1× 正常</option><option :value="1.2">1.2× 稍快</option></select></label></div>
        <form v-if="!revealed" class="answer-form" @submit.prevent="reveal"><label class="sr-only" for="spelling-answer">英文拼写</label><input id="spelling-answer" ref="input" v-model="answer" name="recall-input" lang="en" type="text" inputmode="text" autocomplete="off" autocorrect="off" autocapitalize="none" :spellcheck="false" :disabled="saving" placeholder="输入完整英文拼写" aria-describedby="answer-hint" maxlength="200" data-lpignore="true" data-1p-ignore="true" /><p id="answer-hint" class="muted text-xs">忽略首尾空格和大小写 · Enter 提交</p><button type="submit" class="btn btn-primary" :disabled="!answer.trim() || (current.card.cardType === 'listening' && !heard)">检查拼写<AppIcon name="arrow" :size="18" /></button></form>
      </template>
      <p v-if="audioInfo.warning" role="status" class="audio-fallback-note">{{ audioInfo.warning }}</p>
      <p v-if="audioError" class="alert alert-error" role="alert">{{ audioError }}</p>
      <div v-if="revealed" class="answer-content" aria-live="polite">
        <div v-if="current.card.cardType !== 'recognition'" class="answer-verdict" :class="correct ? 'correct' : 'incorrect'"><AppIcon :name="correct ? 'check' : 'close'" :size="19" />{{ correct ? '拼写正确，做得好！' : '这次还没拼对，没关系，再巩固一次。' }}<span v-if="!correct" class="original-answer">你的答案：{{ originalAnswer }}</span></div>
        <h2 v-if="current.card.cardType !== 'recognition'" class="correct-spelling" lang="en">{{ current.word.lemma }}</h2>
        <p v-if="current.card.cardType !== 'recognition' && current.word.phonetic" class="muted">{{ current.word.phonetic }}<small class="block text-xs">{{ phoneticLabel(current.word) }}</small></p>
        <button v-if="current.card.cardType === 'spelling'" class="btn btn-soft" :disabled="playing || preparingAudio" @click="play"><AppIcon name="sound" :size="17" />{{ playing ? '播放中…' : '播放发音' }}</button>
        <SenseContent :key="current.word.id" :word="current.word" />
        <WordFamily :key="current.card.id" :word="current.word" reviewing />
        <details v-if="correct === false" class="retry-details"><summary>再拼一遍，巩固记忆</summary><form class="retry-form" @submit.prevent="practiceAgain"><label class="sr-only" for="practice-input">再次练习拼写</label><input id="practice-input" v-model="practice" lang="en" autocomplete="off" autocorrect="off" autocapitalize="none" :spellcheck="false" placeholder="再试一次" maxlength="200" @input="practiceResult = null" /><button class="btn btn-outline" type="submit">检查</button><span v-if="practiceResult !== null" :class="practiceResult ? 'success-text' : 'error-text'" role="status">{{ practiceResult ? '这次拼对了！本次首次作答仍记录为失败。' : '再看看正确拼写，继续试试。' }}</span></form></details>
      </div>
    </section>
    <section v-if="revealed" class="rating-section"><p>{{ correct === false ? '记录这次失败，让它更早与你再见面' : '刚才回想起来，有多轻松？' }}</p><div class="rating-grid" :class="{ 'only-again': correct === false }"><button v-for="r in ratings.filter(r => correct !== false || r.rating === 1)" :key="r.rating" :ref="el => { if (r.rating === 1) firstAction = el as HTMLButtonElement }" class="rating-button" :class="`rating-${r.rating}`" :disabled="saving || (!!pendingSubmission && pendingSubmission.rating !== r.rating)" @click="grade(r.rating)"><span><kbd>{{ r.rating }}</kbd>{{ r.en }}</span><strong>{{ r.zh }}</strong><small>{{ saving ? '正在保存…' : intervalLabel(previews.find(p => p.rating === r.rating)?.dueAt ?? new Date().toISOString()) + '后' }}</small></button></div></section>
    <div class="review-bottom"><span><AppIcon name="sound" :size="16" />{{ audioInfo.label }} · Alt + P 播放</span><button class="text-link" :disabled="saving" @click="skip">跳过此卡片 →</button></div>
  </div>
</template>
