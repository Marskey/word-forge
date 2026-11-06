<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Word } from '../domain/models'
import type { ContentField, LookupEntry, WordEnrichment, PronunciationChoice } from '../domain/content'
import { notationLabel, pronunciationFor } from '../domain/content'
import { normalizeLemma } from '../domain/learning'
import { dictionary } from '../adapters/dictionary'
import { useLibrary } from '../stores/library'
import AppIcon from './AppIcon.vue'
import AudioButton from './AudioButton.vue'
import ContentCredit from './ContentCredit.vue'
import PronunciationPicker from './PronunciationPicker.vue'

const props = defineProps<{ word?: Word }>()
const emit = defineEmits<{ close: []; saved: [id: string] }>()
const store = useLibrary()
const lemma = ref(props.word?.lemma ?? '')
const meaningZh = ref(props.word?.meaningZh ?? '')
const phonetic = ref(props.word?.phonetic ?? '')
const definition = ref(props.word?.definition ?? '')
const exampleText = ref(props.word?.exampleText ?? '')
const exampleTranslation = ref(props.word?.exampleTranslation ?? '')
const tags = ref(props.word?.tags.join(', ') ?? '')
const enrichment = ref<WordEnrichment | undefined>(props.word?.enrichment ? JSON.parse(JSON.stringify(props.word.enrichment)) as WordEnrichment : undefined)
const fields = { meaningZh, phonetic, definition, exampleText, exampleTranslation }
const dirty = new Set<ContentField>()
const manual = ref(false)
const composing = ref(false)
const error = ref('')
const lookupError = ref('')
const warnings = ref<string[]>([])
const entries = ref<LookupEntry[]>([])
const selectedId = ref('')
const loading = ref(false)
const pronunciationLoading = ref(false)
const phoneticRevision = ref(0)
const detailsVisible = ref(Boolean(props.word))
const saving = ref(false)
const dialog = ref<HTMLDialogElement>()
const first = ref<HTMLInputElement>()
const duplicate = computed(() => store.data.words.find(w => w.lemma === normalizeLemma(lemma.value) && w.id !== props.word?.id))
const missingContent = computed(() => [!definition.value.trim() ? '英文解释' : '', !exampleText.value.trim() ? '英文例句' : ''].filter(Boolean))
const pronunciation = computed(() => pronunciationFor({ lemma: normalizeLemma(lemma.value), phonetic: phonetic.value, enrichment: enrichment.value }))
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
  selectedId.value = entry.id
  detailsVisible.value = true
}

async function lookup() {
  cancelLookup()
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
    warnings.value = result.warnings
    if (result.entries[0]) applyEntry(result.entries.find(e => e.meaningZh) ?? result.entries[0])
    else lookupError.value = result.warnings[0] ?? '暂未找到这个单词，可以检查拼写或手动填写。'
  } catch (e) {
    if (requestId !== generation) return
    lookupError.value = e instanceof Error && e.name !== 'TimeoutError' && e.name !== 'AbortError' ? e.message : '查词超时，请重试或手动填写。'
  } finally { if (requestId === generation) loading.value = false }
}

function changeEntry(event: Event) {
  const entry = entries.value.find(e => e.id === (event.target as HTMLSelectElement).value)
  if (entry) applyEntry(entry)
}

function manualMode() {
  cancelLookup()
  manual.value = true
  detailsVisible.value = true
  lookupError.value = ''
}

watch(lemma, (value, oldValue) => {
  if (normalizeLemma(value) === normalizeLemma(oldValue)) return
  cancelLookup()
  entries.value = []
  selectedId.value = ''
  warnings.value = []
  lookupError.value = ''
  error.value = ''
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
})
onBeforeUnmount(() => { cancelLookup(); dialog.value?.close(); previousFocus?.focus() })

async function save(allowIncomplete = false) {
  if (saving.value || loading.value || pronunciationLoading.value) return
  if (!detailsVisible.value) { await lookup(); return }
  if (!allowIncomplete && missingContent.value.length) {
    error.value = `还缺${missingContent.value.join('和')}。请重新查词或补全；暂时查不到时可选择“先收藏，稍后补全”。`
    return
  }
  saving.value = true
  error.value = ''
  try {
    const word = await store.saveWord({ lemma: lemma.value, meaningZh: meaningZh.value, phonetic: phonetic.value, definition: definition.value, exampleText: exampleText.value, exampleTranslation: exampleTranslation.value, tags: tags.value.split(/[,，]/), enrichment: enrichment.value }, props.word?.id, props.word?.updatedAt)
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
      <label>英文单词 <span class="required">*</span><input ref="first" v-model="lemma" required maxlength="100" autocomplete="off" autocapitalize="none" autocorrect="off" :spellcheck="false" placeholder="例如 meditate，输入后自动查词" lang="en" @compositionstart="composing = true; cancelLookup()" @compositionend="composing = false" @keydown.enter.prevent="!composing && (detailsVisible ? save() : lookup())" /></label>
      <p v-if="duplicate" class="error-text">此单词已在词库中{{ duplicate.archivedAt ? '（已归档）' : '' }}，请编辑已有单词。</p>
      <PronunciationPicker :lemma="lemma" :current="pronunciation" :revision="phoneticRevision" :automatic="!word && entries.length > 0" @apply="applyPronunciation" @busy="pronunciationLoading = $event" />
      <div v-if="loading" role="status" class="lookup-status"><span class="lookup-spinner" />正在查找释义、音标和例句…</div>
      <div v-if="lookupError" role="alert" class="lookup-message"><span>{{ lookupError }}</span><button type="button" class="text-link" :disabled="loading" @click="lookup">重新查询</button><button type="button" class="text-link" @click="manualMode">手动填写</button></div>
      <div v-if="detailsVisible" class="lookup-tools"><span>{{ missingContent.length ? '学习内容待补全' : enrichment ? '已自动填好，可直接收藏或修改' : '核对学习内容' }}</span><button type="button" class="text-link" :disabled="loading || !!duplicate" @click="lookup"><AppIcon name="search" :size="14" />重新查词</button></div>
      <label v-if="entries.length > 1" class="lookup-choice">选择词性 / 词义<select :value="selectedId" @change="changeEntry"><option v-for="entry in entries" :key="entry.id" :value="entry.id">{{ entry.partOfSpeech }} · {{ entry.definition }}</option></select></label>
      <template v-if="detailsVisible">
        <label>简单英文解释 <span class="required">*</span><textarea v-model="definition" required maxlength="1000" rows="2" placeholder="查词后自动填入当前词义的英文解释" lang="en" @input="edited('definition')" /><ContentCredit :credit="enrichment?.sources.definition" /></label>
        <label>英文例句 <span class="required">*</span><textarea v-model="exampleText" required maxlength="2000" rows="2" placeholder="查词后自动填入例句" lang="en" @input="edited('exampleText')" /><ContentCredit :credit="enrichment?.sources.exampleText" /></label>
        <label>例句翻译<input v-model="exampleTranslation" maxlength="2000" placeholder="有译文时自动填入" @input="edited('exampleTranslation')" /><ContentCredit :credit="enrichment?.sources.exampleTranslation" /></label>
        <label>中文核心释义 <span class="required">*</span><input v-model="meaningZh" required maxlength="500" placeholder="自动查询后填入，也可以修改" @input="edited('meaningZh')" /><ContentCredit :credit="enrichment?.sources.meaningZh" /></label>
        <label>发音标注 <span class="optional">{{ notationLabel(pronunciation) }}</span><input v-model="phonetic" maxlength="200" placeholder="有可用音标时自动填入" @input="edited('phonetic')" /><ContentCredit :credit="enrichment?.sources.phonetic" /></label>
        <AudioButton v-if="enrichment" :text="normalizeLemma(lemma)" :pronunciation="pronunciation" label="试听发音" />
        <label>标签 <span class="optional">用逗号分隔</span><input v-model="tags" maxlength="310" placeholder="game, work, daily" /></label>
        <div v-if="missingContent.length" class="lookup-message"><span>待补全：{{ missingContent.join('、') }}。优先重新查词；词典不可用时也能先保留这个单词。</span><button type="button" class="text-link" :disabled="saving || loading || pronunciationLoading || !!duplicate || !meaningZh.trim()" @click="save(true)">先收藏，稍后补全</button></div>
      </template>
      <ul v-if="warnings.length && entries.length" class="lookup-warnings"><li v-for="warning in warnings" :key="warning">{{ warning }}</li></ul>
      <p v-if="error" role="alert" class="alert alert-error">{{ error }}</p>
      <div class="editor-footer"><button v-if="!detailsVisible" type="button" class="btn btn-ghost" @click="manualMode">手动填写</button><button v-else type="button" class="btn btn-ghost" :disabled="saving" @click="emit('close')">取消</button><button type="submit" class="btn btn-primary" :disabled="saving || loading || pronunciationLoading || !!duplicate || !lemma.trim()"><AppIcon :name="detailsVisible ? 'plus' : 'search'" :size="17" />{{ loading ? '正在查词…' : saving ? '保存中…' : !detailsVisible ? '查词并补全' : word ? '保存修改' : '添加到词库' }}</button></div>
      <p class="text-xs muted">查询会联网获取公开词典内容；单词和学习进度仍保存在本机。</p>
    </form>
  </dialog>
</template>
