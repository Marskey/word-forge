<script setup lang="ts">
import { t } from '../i18n'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Braces } from '@lucide/vue'
import type { Word } from '../domain/models'
import type { EditorWord } from '../domain/word-json'
import type { ContentField, HeadwordSuggestion, LookupEntry, LookupResult, LookupSnapshot, PersonalExample, WordEnrichment, PronunciationChoice, WordSense } from '../domain/content'
import { phoneticLabel, pronunciationFor } from '../domain/content'
import { normalizeLemma } from '../domain/learning'
import { dictionary } from '../adapters/dictionary'
import { useLibrary } from '../stores/library'
import AppIcon from './AppIcon.vue'
import AudioButton from './AudioButton.vue'
import PronunciationPicker from './PronunciationPicker.vue'
import WordForms from './WordForms.vue'
import HeadwordSuggestions from './HeadwordSuggestions.vue'
import { hasExample, senseFromEntry, sensesFor, senseTextFields, withPrimarySense } from '../domain/senses'
import SenseGroups from './SenseGroups.vue'
import PersonalExamplesEditor from './PersonalExamplesEditor.vue'
import WordFrequency from './WordFrequency.vue'
import WordJsonEditor from './WordJsonEditor.vue'
import AiDraftLink from './AiDraftLink.vue'
import { useModalDialog } from '../composables/use-modal-dialog'
import { parseTags, suggestedTags } from '../domain/tags'
import { preferences, type PronunciationSource } from '../stores/preferences'

const props = defineProps<{ word?: Word; initialLemma?: string; initialLookup?: LookupSnapshot }>()
const emit = defineEmits<{ close: []; saved: [id: string] }>()
const store = useLibrary()
const initialWord = props.word ? withPrimarySense(props.word) : undefined
const lemma = ref(props.word?.lemma ?? props.initialLemma ?? props.initialLookup?.lemma ?? '')
const inheritedLookup = !props.word && props.initialLookup && normalizeLemma(props.initialLookup.lemma) === normalizeLemma(lemma.value)
  ? JSON.parse(JSON.stringify(props.initialLookup)) as LookupSnapshot : undefined
const meaningZh = ref(initialWord?.meaningZh ?? '')
const phonetic = ref(props.word?.phonetic ?? '')
const definition = ref(initialWord?.definition ?? '')
const exampleText = ref(initialWord?.exampleText ?? '')
const exampleTranslation = ref(initialWord?.exampleTranslation ?? '')
const personalExamples = ref<PersonalExample[]>(initialWord?.senses?.[0]?.personalExamples?.map(example => ({ ...example })) ?? [])
function requiresExample(sense: WordSense) {
  return !sense.id.startsWith('mw-local:') && !hasExample(sense)
}
const needsPrimaryExample = computed(() => !offline.value && !primarySenseId.value.startsWith('mw-local:') && !personalExamples.value.some(example => example.text.trim()))
const tags = ref(props.word?.tags.join(', ') ?? '')
const selectedTags = computed(() => parseTags(tags.value))
const tagSuggestions = computed(() => suggestedTags(store.data.words, selectedTags.value))
function toggleTag(tag: string) {
  const selected = selectedTags.value
  if (selected.includes(tag)) tags.value = selected.filter(value => value !== tag).join(', ')
  else if (selected.length < 10) tags.value = [...selected, tag].join(', ')
}
const partOfSpeech = ref(initialWord?.partOfSpeech ?? initialWord?.senses?.[0]?.partOfSpeech ?? '')
const primarySenseId = ref(initialWord?.senses?.[0]?.id ?? 'legacy')
const primaryChosen = ref(initialWord?.senses?.[0]?.isPrimary === true)
const extraSenses = ref<WordSense[]>(initialWord ? JSON.parse(JSON.stringify(sensesFor(initialWord).slice(1))) as WordSense[] : [])
const enrichment = ref<WordEnrichment | undefined>(initialWord?.enrichment ? JSON.parse(JSON.stringify(initialWord.enrichment)) as WordEnrichment : undefined)
const fields = { meaningZh, phonetic, definition, exampleText, exampleTranslation }
const dirty = new Set<ContentField>()
if (props.word) for (const field of Object.keys(fields) as ContentField[]) {
  const source = enrichment.value?.sources[field]
  if (source?.modified || (fields[field].value.trim() && (!source || source.name === 'DeepSeek AI 生成' || (field === 'phonetic' && enrichment.value?.pronunciation)))) dirty.add(field)
}
// An audio-only saved pronunciation is still a deliberate source choice.
// Looking up meanings must not replace it just because transcription is empty.
if (props.word?.enrichment?.pronunciation) dirty.add('phonetic')
const manual = ref(false)
const jsonMode = ref(false)
const jsonButton = ref<HTMLButtonElement>()
const composing = ref(false)
const error = ref('')
const lookupError = ref('')
const warnings = ref<string[]>([])
const entries = ref<LookupEntry[]>([])
const localResult = ref(false)
const headwords = ref<HeadwordSuggestion[]>([])
const loading = ref(false)
const pronunciationLoading = ref(false)
const phoneticRevision = ref(0)
const pronunciationSource = ref<PronunciationSource>(props.word?.enrichment?.pronunciation?.source ?? (props.word?.enrichment?.sources.phonetic?.name === 'DeepSeek AI 生成' ? 'merriam-webster' : inheritedLookup?.pronunciationSource ?? preferences.value.pronunciationSource))
const pronunciationResult = ref<(NonNullable<LookupResult['pronunciation']> & { revision: number }) | undefined>(inheritedLookup?.result?.pronunciation ? { ...inheritedLookup.result.pronunciation, revision: 0 } : undefined)
const detailsVisible = ref(Boolean(props.word))
const saving = ref(false)
const offline = ref(navigator.onLine === false)
const quickSave = computed(() => !detailsVisible.value && (offline.value || !!lookupError.value || loading.value))
const dialog = ref<HTMLDialogElement>()
const { showModal, close } = useModalDialog(dialog)
const first = ref<HTMLInputElement>()
const duplicate = computed(() => store.data.words.find(w => w.lemma === normalizeLemma(lemma.value) && w.id !== props.word?.id))
const editorSenses = computed(() => [currentSense(), ...extraSenses.value])
const editorWord = computed(() => ({ lemma: lemma.value, phonetic: phonetic.value, tags: selectedTags.value, senses: editorSenses.value }))
const missingContent = computed(() => editorSenses.value.flatMap((sense, index) => [
  !sense.definition.trim() ? (index ? t('词义 {0} 英文解释', index + 1) : t('英文解释')) : '',
  requiresExample(sense) ? (index ? t('词义 {0} 英文例句', index + 1) : t('英文例句')) : '',
]).filter(Boolean))
const pronunciation = computed(() => pronunciationFor({ lemma: normalizeLemma(lemma.value), phonetic: phonetic.value, enrichment: enrichment.value }))
const phoneticSourceLabel = computed(() => phoneticLabel({ lemma: normalizeLemma(lemma.value), phonetic: phonetic.value, enrichment: enrichment.value }, t))
let previousFocus: HTMLElement | null = null
let timer: ReturnType<typeof setTimeout> | undefined
let controller: AbortController | undefined
let generation = 0

function cancelLookup() {
  clearTimeout(timer)
  generation++
  controller?.abort()
  loading.value = false
}

function currentSense(): WordSense {
  const unavailableFields = initialWord?.senses?.find(s => s.id === primarySenseId.value)?.unavailableFields
  return { id: primarySenseId.value, partOfSpeech: partOfSpeech.value, definition: definition.value, meaningZh: meaningZh.value,
    ...(unavailableFields ? { unavailableFields } : {}),
    exampleText: exampleText.value, exampleTranslation: exampleTranslation.value, sources: { ...enrichment.value?.sources }, pronunciation: pronunciation.value,
    ...(personalExamples.value.length ? { personalExamples: personalExamples.value } : {}),
    ...(primaryChosen.value ? { isPrimary: true } : {}) }
}
function applySense(sense: WordSense) {
  primarySenseId.value = sense.id
  primaryChosen.value = sense.isPrimary === true
  partOfSpeech.value = sense.partOfSpeech
  personalExamples.value = sense.personalExamples ?? []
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
  detailsVisible.value = true
}
function editExtra(sense: WordSense, field: ContentField) {
  if (sense.sources[field]) sense.sources[field] = { ...sense.sources[field], modified: true }
}
function addSense() {
  extraSenses.value.push({ id: crypto.randomUUID(), partOfSpeech: '', definition: '', meaningZh: '', exampleText: '', exampleTranslation: '', sources: {} })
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

function selectPronunciationSource(source: PronunciationSource) {
  pronunciationSource.value = source
  pronunciationResult.value = undefined
  dirty.add('phonetic')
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
  next.frequency ??= previous?.lemma === entry.lemma ? previous.frequency : undefined
  enrichment.value = next
  partOfSpeech.value = entry.partOfSpeech
  primarySenseId.value = entry.id
  primaryChosen.value = false
  detailsVisible.value = true
}

function applyLookupResult(result: LookupResult, word: string, requestedSource: PronunciationSource, requestedRevision: number) {
  localResult.value = !!result.local
  entries.value = result.entries
  headwords.value = result.headwords ?? []
  warnings.value = result.warnings
  if (result.entries[0]) {
    const oldSenses = [currentSense(), ...extraSenses.value]
    const preferred = oldSenses.find(sense => sense.isPrimary)
    const selected = preferred ? result.entries.find(entry => entry.id === preferred.id) : result.entries.find(e => e.meaningZh) ?? result.entries[0]
    if (selected) {
      applyEntry(selected)
      const existing = oldSenses.find(sense => sense.id === selected.id)
      personalExamples.value = existing?.personalExamples ?? []
      primaryChosen.value = preferred?.id === selected.id
    } else if (preferred) {
      // A dictionary refresh must not discard a chosen personal/older sense.
      applySense(preferred)
    }
    const additions = result.entries.filter(entry => entry.id !== primarySenseId.value).map(senseFromEntry)
    extraSenses.value = additions.map(sense => {
      const existing = oldSenses.find(old => old.id === sense.id)
      if (!existing) return sense
      const next = { ...sense, sources: { ...sense.sources }, personalExamples: existing.personalExamples }
      for (const field of senseTextFields) if (existing.sources[field]?.modified || (existing[field] && !existing.sources[field])) { next[field] = existing[field]; next.sources[field] = existing.sources[field] }
      return next
    })
    // Primary personal fields have already merged through applyEntry. Do not
    // retain its obsolete dictionary definition as a second copy of the sense.
    for (const [index, old] of oldSenses.entries()) {
      if (old.id === primarySenseId.value || extraSenses.value.some(sense => sense.id === old.id)) continue
      const editedSense = index > 0 && senseTextFields.some(field => old[field].trim() && (!old.sources[field] || old.sources[field]?.modified || old.sources[field]?.name === 'DeepSeek AI 生成'))
      if (old.personalExamples?.length || editedSense) extraSenses.value.push(old)
    }
  }
  else {
    lookupError.value = result.warnings[0] ?? '暂未找到这个单词，可以检查拼写或手动填写。'
  }
  if (result.wordForms) enrichment.value = { lemma: word, entryId: `mw-forms:${word}`, sources: {}, ...enrichment.value, wordForms: result.wordForms }
  if (result.frequency) enrichment.value = { lemma: word, entryId: `frequency:${word}`, sources: {}, ...enrichment.value, frequency: result.frequency }
  if (!props.word && !manual.value && requestedSource === pronunciationSource.value && result.pronunciation) pronunciationResult.value = { ...result.pronunciation, revision: requestedRevision }
}

async function lookup() {
  cancelLookup()
  headwords.value = []
  const word = normalizeLemma(lemma.value)
  if (!word || duplicate.value || saving.value) return
  if (!/^[a-z][a-z '\-’.]*$/.test(word) || word.length > 100) { lookupError.value = '请输入英文单词或短语。'; return }
  const requestId = generation
  const requestedSource = pronunciationSource.value
  const requestedRevision = phoneticRevision.value
  pronunciationResult.value = undefined
  controller = new AbortController()
  loading.value = true
  lookupError.value = ''
  warnings.value = []
  try {
    const result = await dictionary.lookup(word, controller.signal, requestedSource)
    if (requestId !== generation || normalizeLemma(lemma.value) !== word) return
    applyLookupResult(result, word, requestedSource, requestedRevision)
  } catch (e) {
    if (requestId !== generation) return
    lookupError.value = e instanceof Error && e.name !== 'TimeoutError' && e.name !== 'AbortError' ? e.message : '查词超时，请重试或手动填写。'
  } finally {
    if (requestId === generation) {
      loading.value = false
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
  const senses = editorSenses.value
  const selected = senses.find(sense => sense.id === (event.target as HTMLSelectElement).value)
  if (!selected) return
  extraSenses.value = senses.filter(sense => sense.id !== selected.id).map(sense => {
    const next = { ...sense }
    delete next.isPrimary
    return next
  })
  applySense({ ...selected, isPrimary: true })
}

function manualMode() {
  cancelLookup()
  manual.value = true
  detailsVisible.value = true
  lookupError.value = ''
  headwords.value = []
}

function openJson() {
  cancelLookup()
  jsonMode.value = true
}

async function cancelJson() {
  jsonMode.value = false
  await nextTick()
  jsonButton.value?.focus()
}

async function applyJson(word: EditorWord) {
  manualMode()
  error.value = ''
  lemma.value = word.lemma
  // Let the lemma watcher clear the old dictionary data before filling new senses.
  await nextTick()
  const primary = word.senses[0]!
  primarySenseId.value = primary.id
  primaryChosen.value = primary.isPrimary === true
  partOfSpeech.value = primary.partOfSpeech
  personalExamples.value = primary.personalExamples ?? []
  extraSenses.value = word.senses.slice(1)
  for (const field of senseTextFields) {
    if (fields[field].value === primary[field]) continue
    fields[field].value = primary[field]
    edited(field)
  }
  if (phonetic.value !== word.phonetic) {
    phonetic.value = word.phonetic
    edited('phonetic')
  }
  tags.value = word.tags.join(', ')
  jsonMode.value = false
  await nextTick()
  first.value?.focus()
}

watch(lemma, (value, oldValue) => {
  if (normalizeLemma(value) === normalizeLemma(oldValue)) return
  cancelLookup()
  entries.value = []
  localResult.value = false
  pronunciationResult.value = undefined
  headwords.value = []
  warnings.value = []
  lookupError.value = ''
  error.value = ''
  extraSenses.value = props.word ? extraSenses.value.filter(sense => sense.personalExamples?.length) : []
  if (!props.word) personalExamples.value = []
  primarySenseId.value = 'legacy'
  primaryChosen.value = false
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
  window.addEventListener('online', updateNetwork)
  window.addEventListener('offline', updateNetwork)
  showModal()
  await nextTick()
  first.value?.focus()
  if (inheritedLookup) {
    detailsVisible.value = true
    if (inheritedLookup.result) {
      const word = normalizeLemma(lemma.value)
      const result = { ...inheritedLookup.result, entries: inheritedLookup.result.entries.filter(entry => normalizeLemma(entry.lemma) === word) }
      applyLookupResult(result, word, inheritedLookup.pronunciationSource, phoneticRevision.value)
    } else lookupError.value = inheritedLookup.error ?? '查词失败，可重试或手动填写。'
  } else if (props.initialLemma && !props.word) void lookup()
})
onBeforeUnmount(() => { cancelLookup(); close(); previousFocus?.focus({ preventScroll: true }); window.removeEventListener('online', updateNetwork); window.removeEventListener('offline', updateNetwork) })

function updateNetwork() { offline.value = navigator.onLine === false }

async function save(allowIncomplete = false) {
  if (saving.value || duplicate.value) return
  if (!detailsVisible.value) {
    if (!quickSave.value) { await lookup(); return }
    allowIncomplete = true
  }
  cancelLookup()
  if (!allowIncomplete && !offline.value && missingContent.value.length) {
    error.value = t('还缺{0}。请重新查词或补全；暂时查不到时可选择“先收藏，稍后补全”。', missingContent.value.join(t('和')))
    return
  }
  saving.value = true
  error.value = ''
  try {
    const word = await store.saveWord(withPrimarySense({ lemma: lemma.value, meaningZh: meaningZh.value, phonetic: phonetic.value, definition: definition.value, exampleText: exampleText.value, exampleTranslation: exampleTranslation.value, tags: selectedTags.value, enrichment: enrichment.value,
      partOfSpeech: partOfSpeech.value, senses: [currentSense(), ...extraSenses.value] }), props.word?.id, props.word?.updatedAt)
    store.notice = missingContent.value.length ? '已收藏为待补全单词，可在详情页重新查词；学习进度已保留。' : props.word ? '单词已更新，学习进度已保留。' : '单词已添加，3 张独立学习卡片已准备好。'
    emit('saved', word.id)
  } catch (e) { error.value = e instanceof Error ? e.message : '保存失败，请重试。' }
  finally { saving.value = false }
}
</script>

<template>
  <dialog ref="dialog" class="word-dialog" :class="{ 'word-dialog-expanded': detailsVisible && !jsonMode }" aria-labelledby="editor-title" @cancel.prevent="jsonMode ? cancelJson() : !saving && emit('close')">
    <WordJsonEditor v-if="jsonMode" :current="editorWord" @cancel="cancelJson" @apply="applyJson" />
    <form v-else class="editor-form" @submit.prevent="save()">
      <header class="editor-header">
        <h2 id="editor-title">{{ word ? t('编辑单词') : t('添加单词') }}</h2>
        <button ref="jsonButton" type="button" class="text-link ml-auto" :disabled="saving" @click="openJson"><Braces :size="16" aria-hidden="true" />JSON</button>
        <button type="button" class="icon-btn" :aria-label="t('关闭')" :disabled="saving" @click="emit('close')"><AppIcon name="close" /></button>
      </header>
      <div class="editor-body">
        <div class="editor-word-fields" :class="{ 'editor-field-grid': detailsVisible }">
          <label class="editor-word-field">{{ t('英文单词或短语') }} <span class="required">*</span><input ref="first" v-model="lemma" required maxlength="100" autocomplete="off" autocapitalize="none" autocorrect="off" :spellcheck="false" :placeholder="t('例如 run into somebody，输入后自动查词')" lang="en" @compositionstart="composing = true; cancelLookup()" @compositionend="composing = false" @keydown.enter.prevent="!composing && (detailsVisible ? save() : lookup())" /></label>
          <label v-if="detailsVisible">{{ t('词性（Part of Speech）') }}<input v-model="partOfSpeech" maxlength="80" :placeholder="t('例如 verb、adjective、noun')" lang="en" /></label>
        </div>
        <p v-if="duplicate" class="error-text">{{ t('此单词已在词库中{0}，请编辑已有单词。', duplicate.archivedAt ? t('（已归档）') : '') }}</p>
        <div class="editor-tools">
          <button v-if="detailsVisible" type="button" class="text-link editor-lookup-again" :disabled="loading || !!duplicate" @click="lookup"><AppIcon name="search" :size="14" />{{ t('重新查词') }}</button>
          <AiDraftLink :key="normalizeLemma(lemma)" :current="editorWord" :disabled="saving || !!duplicate || offline" @start="cancelLookup" @apply="applyJson" />
        </div>
        <WordFrequency :lemma="normalizeLemma(lemma)" :enrichment="enrichment" />
        <HeadwordSuggestions :headwords="headwords" :disabled="loading || pronunciationLoading || saving" @select="lookupHeadword" />
        <div class="editor-pronunciation" :class="{ 'editor-field-grid': detailsVisible }">
          <PronunciationPicker :lemma="lemma" :current="pronunciation" :revision="phoneticRevision" :result="pronunciationResult" :automatic="!localResult && !word && !manual && !headwords.length && (entries.length > 0 || !!pronunciationResult || !!enrichment?.wordForms?.length)" @source="selectPronunciationSource" @apply="applyPronunciation" @busy="pronunciationLoading = $event" @headword="lookupHeadword" />
          <div v-if="detailsVisible" class="editor-pronunciation-value">
            <label>{{ t('发音标注') }} <span class="optional">{{ phoneticSourceLabel }}</span><input v-model="phonetic" maxlength="200" :placeholder="t('有可用音标时自动填入')" @input="edited('phonetic')" /></label>
            <AudioButton v-if="enrichment" :text="normalizeLemma(lemma)" :pronunciation="pronunciation" :label="t('试听发音')" />
          </div>
        </div>
        <div v-if="loading" role="status" class="lookup-status"><span class="lookup-spinner" />{{ t('正在查找释义、音标和例句…') }}</div>
        <div v-if="lookupError" role="alert" class="lookup-message"><span>{{ t(lookupError) }}</span><button type="button" class="text-link" :disabled="loading" @click="lookup">{{ t('重新查询') }}</button><button type="button" class="text-link" @click="manualMode">{{ t('手动填写') }}</button></div>
        <label v-if="editorSenses.length > 1" class="lookup-choice">{{ t('主要复习词义') }}<select :value="primarySenseId" :disabled="loading || saving" @change="changeEntry"><option v-for="sense in editorSenses" :key="sense.id" :value="sense.id">{{ sense.partOfSpeech }} · {{ sense.definition || sense.meaningZh || t('待填写释义') }}</option></select></label>
        <template v-if="detailsVisible">
          <SenseGroups :senses="editorSenses" v-slot="{ sense, index }">
          <section v-if="index === 0" class="editor-sense" aria-labelledby="editor-primary-sense">
            <h3 id="editor-primary-sense">{{ t('词义 1') }}</h3>
            <div class="editor-field-grid">
              <label>{{ t('简单英文解释') }} <span v-if="!offline" class="required">*</span><span v-if="enrichment?.sources.definition?.modified" class="optional">{{ t('· 已编辑') }}</span><textarea v-model="definition" :required="!offline" maxlength="1000" rows="2" :placeholder="t('查词后自动填入当前词义的英文解释')" lang="en" @input="edited('definition')" /></label>
              <label>{{ t('中文核心释义') }} <span v-if="!offline" class="required">*</span><span v-if="enrichment?.sources.meaningZh?.modified" class="optional">{{ t('· 已编辑') }}</span><textarea v-model="meaningZh" :required="!offline" maxlength="500" rows="2" :placeholder="t('自动查询后填入，也可以修改')" @input="edited('meaningZh')" /></label>
            </div>
            <div class="editor-field-grid editor-examples">
              <label>{{ t('英文例句') }} <span v-if="needsPrimaryExample" class="required">*</span><span v-if="enrichment?.sources.exampleText?.modified" class="optional">{{ t('· 已编辑') }}</span><textarea v-model="exampleText" :required="needsPrimaryExample" maxlength="2000" rows="3" :placeholder="t('查词后自动填入例句')" lang="en" @input="edited('exampleText')" /></label>
              <label>{{ t('例句翻译') }}<span v-if="enrichment?.sources.exampleTranslation?.modified" class="optional">{{ t('· 已编辑') }}</span><textarea v-model="exampleTranslation" maxlength="2000" rows="3" :placeholder="t('有译文时自动填入')" @input="edited('exampleTranslation')" /></label>
            </div>
            <PersonalExamplesEditor v-model="personalExamples" />
          </section>
          <section v-else class="editor-sense additional-sense">
            <div class="sense-heading"><h3>{{ t('词义 {0}', index + 1) }}</h3><button type="button" class="text-link" @click="extraSenses.splice(index - 1, 1)">{{ t('移除此词义') }}</button></div>
            <label class="editor-sense-pos">{{ t('词义 {0} 词性', index + 1) }}<input v-model="sense.partOfSpeech" maxlength="80" lang="en" /></label>
            <div class="editor-field-grid">
              <label>{{ t('词义 {0} 英文释义', index + 1) }}<span v-if="sense.sources.definition?.modified" class="optional">{{ t('· 已编辑') }}</span><textarea v-model="sense.definition" maxlength="1000" rows="2" lang="en" @input="editExtra(sense, 'definition')" /></label>
              <label>{{ t('词义 {0} 中文释义', index + 1) }}<span v-if="sense.sources.meaningZh?.modified" class="optional">{{ t('· 已编辑') }}</span><textarea v-model="sense.meaningZh" maxlength="500" rows="2" @input="editExtra(sense, 'meaningZh')" /></label>
            </div>
            <div class="editor-field-grid editor-examples">
              <label>{{ t('词义 {0} 英文例句', index + 1) }}<span v-if="sense.sources.exampleText?.modified" class="optional">{{ t('· 已编辑') }}</span><textarea v-model="sense.exampleText" maxlength="2000" rows="3" lang="en" @input="editExtra(sense, 'exampleText')" /></label>
              <label>{{ t('词义 {0} 例句翻译', index + 1) }}<span v-if="sense.sources.exampleTranslation?.modified" class="optional">{{ t('· 已编辑') }}</span><textarea v-model="sense.exampleTranslation" maxlength="2000" rows="3" @input="editExtra(sense, 'exampleTranslation')" /></label>
            </div>
            <PersonalExamplesEditor v-model="sense.personalExamples" />
          </section>
          </SenseGroups>
          <button type="button" class="btn btn-outline editor-add-sense" @click="addSense"><AppIcon name="plus" :size="16" />{{ t('添加另一个词义') }}</button>
          <div class="editor-tags">
            <label>{{ t('标签') }} <span class="optional">{{ t('用逗号分隔') }}</span><input v-model="tags" maxlength="310" placeholder="game, work, daily" /></label>
            <div class="tag-suggestions" role="group" :aria-label="t('常用标签')">
              <button v-for="tag in tagSuggestions" :key="tag" type="button" class="tag-choice" :aria-pressed="selectedTags.includes(tag)" :disabled="saving || (!selectedTags.includes(tag) && selectedTags.length >= 10)" @click="toggleTag(tag)">{{ tag }}</button>
            </div>
            <p v-if="selectedTags.length >= 10" class="error-text">{{ t('最多选择 10 个标签，可取消已选标签。') }}</p>
          </div>
          <div v-if="missingContent.length || !meaningZh.trim()" class="lookup-message"><span>{{ offline ? t('当前离线，可以先保存单词，释义稍后补全。') : t('待补全：{0}。优先重新查词；词典不可用时也能先保留这个单词。', missingContent.join(t('、')) || t('中文核心释义')) }}</span><button type="button" class="text-link" :disabled="saving || !!duplicate" @click="save(true)">{{ t('先收藏，稍后补全') }}</button></div>
        </template>
        <WordForms :forms="enrichment?.wordForms" />
        <ul v-if="warnings.length && entries.length" class="lookup-warnings"><li v-for="warning in warnings" :key="warning">{{ t(warning) }}</li></ul>
        <p v-if="error" role="alert" class="alert alert-error">{{ t(error) }}</p>
      </div>
      <footer class="editor-footer">
        <button v-if="!detailsVisible" type="button" class="btn btn-ghost" @click="manualMode">{{ t('手动填写') }}</button>
        <button v-else type="button" class="btn btn-ghost" :disabled="saving" @click="emit('close')">{{ t('取消') }}</button>
        <button type="submit" class="btn btn-primary" :disabled="saving || !!duplicate || !lemma.trim()">
          <AppIcon :name="detailsVisible || quickSave ? 'plus' : 'search'" :size="17" />
          {{ saving ? t('保存中…') : detailsVisible ? word ? t('保存修改') : t('添加到词库') : offline ? t('离线添加') : quickSave ? t('先收藏，稍后补全') : t('查词并补全') }}
        </button>
      </footer>
    </form>
  </dialog>
</template>
