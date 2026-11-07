<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Word } from '../domain/models'
import type { ContentField, HeadwordSuggestion, LookupEntry, WordEnrichment, PronunciationChoice, WordSense } from '../domain/content'
import { phoneticLabel, pronunciationFor } from '../domain/content'
import { normalizeLemma } from '../domain/learning'
import { dictionary } from '../adapters/dictionary'
import { useLibrary } from '../stores/library'
import AppIcon from './AppIcon.vue'
import AudioButton from './AudioButton.vue'
import ContentCredit from './ContentCredit.vue'
import PronunciationPicker from './PronunciationPicker.vue'
import WordForms from './WordForms.vue'
import HeadwordSuggestions from './HeadwordSuggestions.vue'
import { isLegacyTranslation, needsAiCompletion, senseFromEntry, sensesFor, senseTextFields } from '../domain/senses'
import { aiCapabilities, generateLearningContent, mergeGenerated, type AiCapabilities } from '../adapters/learning-content'

const props = defineProps<{ word?: Word; initialLemma?: string }>()
const emit = defineEmits<{ close: []; saved: [id: string] }>()
const store = useLibrary()
const lemma = ref(props.word?.lemma ?? props.initialLemma ?? '')
const meaningZh = ref(props.word?.meaningZh ?? '')
const phonetic = ref(props.word?.phonetic ?? '')
const definition = ref(props.word?.definition ?? '')
const exampleText = ref(props.word?.exampleText ?? '')
const exampleTranslation = ref(props.word?.exampleTranslation ?? '')
const tags = ref(props.word?.tags.join(', ') ?? '')
const partOfSpeech = ref(props.word?.partOfSpeech ?? props.word?.senses?.[0]?.partOfSpeech ?? '')
const primarySenseId = ref(props.word?.senses?.[0]?.id ?? 'legacy')
const extraSenses = ref<WordSense[]>(props.word ? JSON.parse(JSON.stringify(sensesFor(props.word).slice(1))) as WordSense[] : [])
const aiConfig = ref<AiCapabilities>()
const aiBusy = ref(false)
const aiError = ref('')
const aiStatus = ref('')
let aiController: AbortController | undefined
let aiConfigRequest: Promise<AiCapabilities> | undefined
function loadAiConfig(): Promise<AiCapabilities> {
  if (aiConfig.value) return Promise.resolve(aiConfig.value)
  aiConfigRequest ??= aiCapabilities().then(config => { aiConfig.value = config; return config }).catch(error => { aiConfigRequest = undefined; throw error })
  return aiConfigRequest
}
const enrichment = ref<WordEnrichment | undefined>(props.word?.enrichment ? JSON.parse(JSON.stringify(props.word.enrichment)) as WordEnrichment : undefined)
const fields = { meaningZh, phonetic, definition, exampleText, exampleTranslation }
const dirty = new Set<ContentField>()
if (props.word) for (const field of Object.keys(fields) as ContentField[]) {
  const source = enrichment.value?.sources[field]
  if (fields[field].value.trim() && (!source || source.modified || source.name === 'DeepSeek AI 生成' || (field === 'phonetic' && enrichment.value?.pronunciation))) dirty.add(field)
}
// An audio-only saved pronunciation is still a deliberate source choice.
// Looking up meanings must not replace it just because transcription is empty.
if (props.word?.enrichment?.pronunciation) dirty.add('phonetic')
const manual = ref(false)
const composing = ref(false)
const error = ref('')
const lookupError = ref('')
const warnings = ref<string[]>([])
const entries = ref<LookupEntry[]>([])
const headwords = ref<HeadwordSuggestion[]>([])
const selectedId = ref('')
const loading = ref(false)
const pronunciationLoading = ref(false)
const phoneticRevision = ref(0)
const detailsVisible = ref(Boolean(props.word))
const saving = ref(false)
const dialog = ref<HTMLDialogElement>()
const first = ref<HTMLInputElement>()
const duplicate = computed(() => store.data.words.find(w => w.lemma === normalizeLemma(lemma.value) && w.id !== props.word?.id))
const missingContent = computed(() => [!definition.value.trim() ? '英文解释' : '', !exampleText.value.trim() ? '英文例句' : '', ...extraSenses.value.flatMap((sense, index) => [!sense.definition.trim() ? `词义 ${index + 2} 英文解释` : '', !sense.exampleText.trim() ? `词义 ${index + 2} 英文例句` : ''])].filter(Boolean))
const hasLegacyTranslations = computed(() => [currentSense(), ...extraSenses.value].some(sense => senseTextFields.some(field => isLegacyTranslation(sense, field))))
const pronunciation = computed(() => pronunciationFor({ lemma: normalizeLemma(lemma.value), phonetic: phonetic.value, enrichment: enrichment.value }))
const phoneticSourceLabel = computed(() => phoneticLabel({ lemma: normalizeLemma(lemma.value), phonetic: phonetic.value, enrichment: enrichment.value }))
let previousFocus: HTMLElement | null = null
let timer: ReturnType<typeof setTimeout> | undefined
let controller: AbortController | undefined
let generation = 0

function cancelLookup() {
  clearTimeout(timer)
  generation++
  controller?.abort()
  aiController?.abort()
  aiBusy.value = false
  aiStatus.value = ''
  loading.value = false
}

function currentSense(): WordSense {
  return { id: primarySenseId.value, partOfSpeech: partOfSpeech.value, definition: definition.value, meaningZh: meaningZh.value,
    exampleText: exampleText.value, exampleTranslation: exampleTranslation.value, sources: { ...enrichment.value?.sources }, pronunciation: pronunciation.value }
}
function applySense(sense: WordSense) {
  primarySenseId.value = sense.id
  partOfSpeech.value = sense.partOfSpeech
  for (const field of senseTextFields) fields[field].value = sense[field]
  const sources = { ...enrichment.value?.sources }
  const phoneticCredit = sources.phonetic
  for (const field of senseTextFields) delete sources[field]
  Object.assign(sources, sense.sources)
  if (dirty.has('phonetic')) {
    if (phoneticCredit) sources.phonetic = phoneticCredit
    else delete sources.phonetic
  }
  enrichment.value = { lemma: normalizeLemma(lemma.value), entryId: enrichment.value?.entryId ?? sense.id, ...enrichment.value, sources }
  if (!dirty.has('phonetic') && sense.pronunciation) {
    phonetic.value = sense.pronunciation.transcription
    enrichment.value.pronunciation = sense.pronunciation
  }
  selectedId.value = sense.id
  detailsVisible.value = true
}
function editExtra(sense: WordSense, field: ContentField) {
  if (sense.sources[field]) sense.sources[field] = { ...sense.sources[field], modified: true }
}
function addSense() {
  if (extraSenses.value.length >= 11) return
  extraSenses.value.push({ id: crypto.randomUUID(), partOfSpeech: '', definition: '', meaningZh: '', exampleText: '', exampleTranslation: '', sources: {} })
}
async function completeWithAi() {
  if (aiBusy.value || !normalizeLemma(lemma.value) || duplicate.value) return
  aiBusy.value = true
  aiError.value = ''
  aiStatus.value = 'DeepSeek 正在补全，请稍候…'
  const requestId = generation
  const word = normalizeLemma(lemma.value)
  const pending = new AbortController()
  aiController = pending
  try {
    const current = [currentSense(), ...extraSenses.value]
    const contentFields = ['partOfSpeech', ...senseTextFields] as const
    if (!current.some(needsAiCompletion)) {
      aiStatus.value = '当前词义内容已齐全，无需补全；未发送生成请求。'
      return
    }
    const config = await loadAiConfig()
    aiConfig.value = config
    const seeds: WordSense[] = current.some(sense => sense.definition || sense.meaningZh || sense.exampleText || sense.partOfSpeech) ? JSON.parse(JSON.stringify(current)) as WordSense[] : []
    const result = await generateLearningContent(word, seeds, config, pending.signal)
    if (pending.signal.aborted || requestId !== generation || normalizeLemma(lemma.value) !== word) return
    const latest = [currentSense(), ...extraSenses.value]
    const hasPersonalInput = latest.some(sense => sense.definition || sense.meaningZh || sense.exampleText || sense.partOfSpeech)
    // An initially empty request has no reliable sense identity for text the
    // user subsequently writes. Keep that personal draft rather than guess.
    const merged = seeds.length ? mergeGenerated(latest, result, seeds) : hasPersonalInput
      ? latest
      : mergeGenerated([], result)
    const filled = merged.reduce((total, sense) => {
      const previous = latest.find(value => value.id === sense.id)
      return total + contentFields.filter(field => sense[field].trim() && (!previous?.[field].trim()
        || (field !== 'partOfSpeech' && isLegacyTranslation(previous, field) && sense.sources[field]?.name === 'DeepSeek AI 生成'))).length
    }, 0)
    if (merged[0]) { applySense(merged[0]); extraSenses.value = merged.slice(1) }
    aiStatus.value = filled
      ? `已补全 ${filled} 个字段，请核对内容并${props.word ? '保存修改' : '添加到词库'}。`
      : '本次未补入新内容。缺失字段仍未补齐；已有内容和你的修改已保留，可重试或手动填写。'
  } catch (e) {
    if (!pending.signal.aborted && requestId === generation) {
      aiStatus.value = ''
      aiError.value = e instanceof Error ? e.message : 'DeepSeek 补全失败，原内容已保留。'
    }
  } finally { if (aiController === pending) aiBusy.value = false }
}

function edited(field: ContentField) {
  dirty.add(field)
  const source = enrichment.value?.sources[field]
  if (source) enrichment.value!.sources[field] = { ...source, modified: true }
  if (field === 'phonetic') {
    phoneticRevision.value++
    if (enrichment.value) enrichment.value.pronunciation = undefined
  }
}

function applyPronunciation(choice: PronunciationChoice) {
  if (!enrichment.value) enrichment.value = { lemma: normalizeLemma(lemma.value), entryId: choice.pronunciation.entryId, sources: {} }
  phonetic.value = choice.pronunciation.transcription
  enrichment.value.pronunciation = JSON.parse(JSON.stringify(choice.pronunciation)) as typeof choice.pronunciation
  enrichment.value.sources.phonetic = { ...choice.credit }
  dirty.add('phonetic')
  detailsVisible.value = true
}

function applyPhoneticReference(value: { transcription: string; credit: import('../domain/content').SourceCredit }) {
  const word = normalizeLemma(lemma.value)
  const audioOnly = pronunciation.value?.source === 'merriam-webster' && !pronunciation.value.transcription ? pronunciation.value : undefined
  enrichment.value = { lemma: word, entryId: `ai-phonetic:${word}`, ...enrichment.value,
    pronunciation: audioOnly, sources: { ...enrichment.value?.sources, phonetic: value.credit } }
  phonetic.value = value.transcription
  dirty.add('phonetic')
  detailsVisible.value = true
}

function applyEntry(entry: LookupEntry) {
  const previous = enrichment.value
  const next = JSON.parse(JSON.stringify(entry.enrichment)) as WordEnrichment
  for (const field of Object.keys(fields) as ContentField[]) {
    if (dirty.has(field)) {
      if (previous?.sources[field]) next.sources[field] = { ...previous.sources[field], modified: true }
      else delete next.sources[field]
    } else fields[field].value = entry[field]
  }
  if (dirty.has('phonetic')) next.pronunciation = previous?.pronunciation
  enrichment.value = next
  partOfSpeech.value = entry.partOfSpeech
  primarySenseId.value = entry.id
  selectedId.value = entry.id
  detailsVisible.value = true
}

async function lookup() {
  cancelLookup()
  headwords.value = []
  const word = normalizeLemma(lemma.value)
  if (!word || duplicate.value || saving.value) return
  if (!/^[a-z][a-z '\-’.]*$/.test(word) || word.length > 100) { lookupError.value = '请输入英文单词或短语。'; return }
  const requestId = generation
  controller = new AbortController()
  loading.value = true
  lookupError.value = ''
  warnings.value = []
  try {
    const result = await dictionary.lookup(word, controller.signal)
    if (requestId !== generation || normalizeLemma(lemma.value) !== word) return
    entries.value = result.entries
    headwords.value = result.headwords ?? []
    warnings.value = result.warnings
    if (result.entries[0]) {
      const selected = result.entries.find(e => e.meaningZh) ?? result.entries[0]
      const oldSenses = [currentSense(), ...extraSenses.value]
      applyEntry(selected)
      const additions = result.entries.filter(entry => entry.id !== selected.id).map(senseFromEntry)
      extraSenses.value = additions.map(sense => {
        const existing = oldSenses.find(old => old.id === sense.id)
        if (!existing) return sense
        const next = { ...sense, sources: { ...sense.sources } }
        for (const field of senseTextFields) if (existing[field] && (existing.sources[field]?.modified || !existing.sources[field])) { next[field] = existing[field]; next.sources[field] = existing.sources[field] }
        return next
      })
      // Primary personal fields have already merged through applyEntry. Do not
      // retain its obsolete dictionary definition as a second copy of the sense.
      for (const old of oldSenses.slice(1)) if (old.id !== selected.id && !extraSenses.value.some(sense => sense.id === old.id) && senseTextFields.some(field => old[field].trim() && (!old.sources[field] || old.sources[field]?.modified || old.sources[field]?.name === 'DeepSeek AI 生成'))) extraSenses.value.push(old)
    }
    else {
      if (result.wordForms?.length) enrichment.value = { lemma: word, entryId: `mw-forms:${word}`, sources: {}, ...enrichment.value, wordForms: result.wordForms }
      lookupError.value = result.warnings[0] ?? '暂未找到这个单词，可以检查拼写或手动填写。'
    }
  } catch (e) {
    if (requestId !== generation) return
    lookupError.value = e instanceof Error && e.name !== 'TimeoutError' && e.name !== 'AbortError' ? e.message : '查词超时，请重试或手动填写。'
  } finally {
    if (requestId === generation) {
      loading.value = false
      const config = await loadAiConfig().catch(() => undefined)
      if (requestId === generation && !headwords.value.length && config?.configured && [currentSense(), ...extraSenses.value].some(needsAiCompletion)) void completeWithAi()
    }
  }
}

async function lookupHeadword(word: string) {
  if (loading.value || pronunciationLoading.value || saving.value) return
  manual.value = false
  lemma.value = word
  // Allow lemma watchers to cancel old requests/clear their source metadata
  // before starting the new lookup; do not carry the old spelling's audio.
  await nextTick()
  await lookup()
}

function changeEntry(event: Event) {
  const entry = entries.value.find(e => e.id === (event.target as HTMLSelectElement).value)
  if (entry) {
    const previous = currentSense()
    const next = extraSenses.value.find(sense => sense.id === entry.id) ?? senseFromEntry(entry)
    extraSenses.value = extraSenses.value.filter(sense => sense.id !== entry.id)
    if (previous.id !== next.id) extraSenses.value.unshift(previous)
    applySense(next)
  }
}

function manualMode() {
  cancelLookup()
  manual.value = true
  detailsVisible.value = true
  lookupError.value = ''
  headwords.value = []
}

watch(lemma, (value, oldValue) => {
  if (normalizeLemma(value) === normalizeLemma(oldValue)) return
  cancelLookup()
  entries.value = []
  headwords.value = []
  selectedId.value = ''
  warnings.value = []
  lookupError.value = ''
  error.value = ''
  aiError.value = ''
  extraSenses.value = []
  primarySenseId.value = 'legacy'
  partOfSpeech.value = ''
  if (enrichment.value) {
    for (const field of Object.keys(fields) as ContentField[]) {
      if (enrichment.value.sources[field]) { fields[field].value = ''; dirty.delete(field) }
    }
    enrichment.value = undefined
  }
  if (!manual.value && !props.word && !duplicate.value && !composing.value && normalizeLemma(value).length >= 2) timer = setTimeout(() => { void lookup() }, 900)
})

onMounted(async () => {
  previousFocus = document.activeElement as HTMLElement
  dialog.value?.showModal()
  await nextTick()
  first.value?.focus()
  void loadAiConfig().catch(() => undefined)
  if (props.initialLemma && !props.word) void lookup()
})
onBeforeUnmount(() => { cancelLookup(); dialog.value?.close(); previousFocus?.focus() })

async function save(allowIncomplete = false) {
  if (saving.value || loading.value || pronunciationLoading.value || aiBusy.value) return
  if (!detailsVisible.value) { await lookup(); return }
  if (!allowIncomplete && missingContent.value.length) {
    error.value = `还缺${missingContent.value.join('和')}。请重新查词或补全；暂时查不到时可选择“先收藏，稍后补全”。`
    return
  }
  saving.value = true
  error.value = ''
  try {
    const word = await store.saveWord({ lemma: lemma.value, meaningZh: meaningZh.value, phonetic: phonetic.value, definition: definition.value, exampleText: exampleText.value, exampleTranslation: exampleTranslation.value, tags: tags.value.split(/[,，]/), enrichment: enrichment.value,
      partOfSpeech: partOfSpeech.value, senses: [currentSense(), ...extraSenses.value] }, props.word?.id, props.word?.updatedAt)
    store.notice = missingContent.value.length ? '已收藏为待补全单词，可在详情页重新查词；学习进度已保留。' : props.word ? '单词已更新，学习进度已保留。' : '单词已添加，3 张独立学习卡片已准备好。'
    emit('saved', word.id)
  } catch (e) { error.value = e instanceof Error ? e.message : '保存失败，请重试。' }
  finally { saving.value = false }
}
</script>

<template>
  <dialog ref="dialog" class="word-dialog" aria-labelledby="editor-title" @cancel.prevent="!saving && emit('close')">
    <form class="editor-form" @submit.prevent="save()">
      <div class="flex items-start justify-between gap-4">
        <div><p class="eyebrow">GROW YOUR VOCABULARY</p><h2 id="editor-title">{{ word ? '编辑单词' : '收藏一个新单词' }}</h2></div>
        <button type="button" class="icon-btn" aria-label="关闭" :disabled="saving" @click="emit('close')"><AppIcon name="close" /></button>
      </div>
      <p class="muted text-sm">输入英文，自动补全英文解释、例句、中文释义和音标。</p>
      <p class="settings-hint">释义与例句优先使用 Merriam-Webster Learners，适合英语学习；音标与录音来源可单独选择。</p>
      <label>英文单词 <span class="required">*</span><input ref="first" v-model="lemma" required maxlength="100" autocomplete="off" autocapitalize="none" autocorrect="off" :spellcheck="false" placeholder="例如 meditate，输入后自动查词" lang="en" @compositionstart="composing = true; cancelLookup()" @compositionend="composing = false" @keydown.enter.prevent="!composing && (detailsVisible ? save() : lookup())" /></label>
      <p v-if="duplicate" class="error-text">此单词已在词库中{{ duplicate.archivedAt ? '（已归档）' : '' }}，请编辑已有单词。</p>
      <HeadwordSuggestions :headwords="headwords" :disabled="loading || pronunciationLoading || saving" @select="lookupHeadword" />
      <PronunciationPicker :lemma="lemma" :current="pronunciation" :revision="phoneticRevision" :automatic="!word && !manual && (entries.length > 0 || !!enrichment?.wordForms?.length || enrichment?.sources.definition?.name === 'DeepSeek AI 生成')" :allow-automatic-reference="!word && phoneticRevision === 0" :ai-reference="enrichment?.sources.phonetic?.name === 'DeepSeek AI 生成'" @apply="applyPronunciation" @reference="applyPhoneticReference" @busy="pronunciationLoading = $event" @headword="lookupHeadword" />
      <template v-if="detailsVisible">
        <label>发音标注 <span class="optional">{{ phoneticSourceLabel }}</span><input v-model="phonetic" maxlength="200" placeholder="有可用音标时自动填入" @input="edited('phonetic')" /><ContentCredit :credit="enrichment?.sources.phonetic" /></label>
        <AudioButton v-if="enrichment" :text="normalizeLemma(lemma)" :pronunciation="pronunciation" label="试听发音" />
      </template>
      <div v-if="loading" role="status" class="lookup-status"><span class="lookup-spinner" />正在查找释义、音标和例句…</div>
      <div class="ai-completion">
        <button type="button" class="btn btn-soft" :disabled="aiBusy || loading || saving || !lemma.trim() || !!duplicate" @click="completeWithAi">{{ aiBusy ? 'DeepSeek 正在补全…' : hasLegacyTranslations ? 'DeepSeek 重新翻译' : 'DeepSeek 补全缺失内容' }}</button>
        <span v-if="aiStatus" role="status" class="settings-hint">{{ aiStatus }}</span>
        <span v-else class="settings-hint">{{ aiConfig?.configured ? (hasLegacyTranslations ? '替换旧的机器译文，保留你的修改。' : '补全中文释义与例句翻译，保留已有内容。') : '配置 DeepSeek 后自动翻译，也可手动填写。' }}</span>
      </div>
      <p v-if="aiError" role="alert" class="error-text">{{ aiError }}</p>
      <WordForms :forms="enrichment?.wordForms" />
      <div v-if="lookupError" role="alert" class="lookup-message"><span>{{ lookupError }}</span><button type="button" class="text-link" :disabled="loading" @click="lookup">重新查询</button><button type="button" class="text-link" @click="manualMode">手动填写</button></div>
      <div v-if="detailsVisible" class="lookup-tools"><span>{{ missingContent.length ? '学习内容待补全' : enrichment ? '已自动填好，可直接收藏或修改' : '核对学习内容' }}</span><button type="button" class="text-link" :disabled="loading || !!duplicate" @click="lookup"><AppIcon name="search" :size="14" />重新查词</button></div>
      <label v-if="entries.length > 1" class="lookup-choice">选择词性 / 词义<select :value="selectedId" @change="changeEntry"><option v-for="entry in entries" :key="entry.id" :value="entry.id">{{ entry.partOfSpeech }} · {{ entry.definition }}</option></select></label>
      <template v-if="detailsVisible">
        <p class="settings-hint">词义 1 用作当前复习提示；其他常见词义分别保存，不合并成长文本。</p>
        <label>词性（Part of Speech）<input v-model="partOfSpeech" maxlength="80" placeholder="例如 verb、adjective、noun" lang="en" /></label>
        <label>简单英文解释 <span class="required">*</span><textarea v-model="definition" required maxlength="1000" rows="2" placeholder="查词后自动填入当前词义的英文解释" lang="en" @input="edited('definition')" /><ContentCredit :credit="enrichment?.sources.definition" /></label>
        <label>中文核心释义 <span class="required">*</span><input v-model="meaningZh" required maxlength="500" placeholder="自动查询后填入，也可以修改" @input="edited('meaningZh')" /><ContentCredit :credit="enrichment?.sources.meaningZh" /></label>
        <label>英文例句 <span class="required">*</span><textarea v-model="exampleText" required maxlength="2000" rows="2" placeholder="查词后自动填入例句" lang="en" @input="edited('exampleText')" /><ContentCredit :credit="enrichment?.sources.exampleText" /></label>
        <label>例句翻译<input v-model="exampleTranslation" maxlength="2000" placeholder="有译文时自动填入" @input="edited('exampleTranslation')" /><ContentCredit :credit="enrichment?.sources.exampleTranslation" /></label>
        <section v-for="(sense, index) in extraSenses" :key="sense.id" class="additional-sense">
          <div class="sense-heading"><h3>词义 {{ index + 2 }}</h3><button type="button" class="text-link" @click="extraSenses.splice(index, 1)">移除此词义</button></div>
          <label>词义 {{ index + 2 }} 词性<input v-model="sense.partOfSpeech" maxlength="80" lang="en" /></label>
          <label>词义 {{ index + 2 }} 英文释义<textarea v-model="sense.definition" maxlength="1000" rows="2" lang="en" @input="editExtra(sense, 'definition')" /><ContentCredit :credit="sense.sources.definition" /></label>
          <label>词义 {{ index + 2 }} 中文释义<input v-model="sense.meaningZh" maxlength="500" @input="editExtra(sense, 'meaningZh')" /><ContentCredit :credit="sense.sources.meaningZh" /></label>
          <label>词义 {{ index + 2 }} 英文例句<textarea v-model="sense.exampleText" maxlength="2000" rows="2" lang="en" @input="editExtra(sense, 'exampleText')" /><ContentCredit :credit="sense.sources.exampleText" /></label>
          <label>词义 {{ index + 2 }} 例句翻译<input v-model="sense.exampleTranslation" maxlength="2000" @input="editExtra(sense, 'exampleTranslation')" /><ContentCredit :credit="sense.sources.exampleTranslation" /></label>
        </section>
        <button type="button" class="text-link" :disabled="extraSenses.length >= 11 || aiBusy" @click="addSense">添加另一个词义</button>
        <label>标签 <span class="optional">用逗号分隔</span><input v-model="tags" maxlength="310" placeholder="game, work, daily" /></label>
        <div v-if="missingContent.length" class="lookup-message"><span>待补全：{{ missingContent.join('、') }}。优先重新查词；词典不可用时也能先保留这个单词。</span><button type="button" class="text-link" :disabled="saving || loading || pronunciationLoading || aiBusy || !!duplicate || !meaningZh.trim()" @click="save(true)">先收藏，稍后补全</button></div>
      </template>
      <ul v-if="warnings.length && entries.length" class="lookup-warnings"><li v-for="warning in warnings" :key="warning">{{ warning }}</li></ul>
      <p v-if="error" role="alert" class="alert alert-error">{{ error }}</p>
      <div class="editor-footer"><button v-if="!detailsVisible" type="button" class="btn btn-ghost" @click="manualMode">手动填写</button><button v-else type="button" class="btn btn-ghost" :disabled="saving" @click="emit('close')">取消</button><button type="submit" class="btn btn-primary" :disabled="saving || loading || pronunciationLoading || aiBusy || !!duplicate || !lemma.trim()"><AppIcon :name="detailsVisible ? 'plus' : 'search'" :size="17" />{{ loading ? '正在查词…' : saving ? '保存中…' : !detailsVisible ? '查词并补全' : word ? '保存修改' : '添加到词库' }}</button></div>
      <p class="text-xs muted">查询会联网获取公开词典内容；单词和学习进度仍保存在本机。</p>
    </form>
  </dialog>
</template>
