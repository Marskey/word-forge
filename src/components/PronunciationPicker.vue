<script setup lang="ts">
import { t } from '../i18n'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { lookupPronunciation } from '../adapters/dictionary'
import { preferences, type PronunciationSource } from '../stores/preferences'
import type { PronunciationChoice, DictionaryPronunciation, HeadwordSuggestion, LookupResult, PronunciationResult } from '../domain/content'
import HeadwordSuggestions from './HeadwordSuggestions.vue'

const props = defineProps<{ lemma: string; current?: DictionaryPronunciation; automatic?: boolean; revision?: number; result?: NonNullable<LookupResult['pronunciation']> & { revision: number } }>()
const emit = defineEmits<{ source: [source: PronunciationSource]; apply: [choice: PronunciationChoice]; busy: [value: boolean]; headword: [lemma: string] }>()
const source = ref<PronunciationSource>(props.current?.source ?? props.result?.source ?? preferences.value.pronunciationSource)
const choices = ref<PronunciationChoice[]>([])
const selected = ref('')
const loading = ref(false)
const message = ref('')
const error = ref('')
const headwords = ref<HeadwordSuggestion[]>([])
const queried = ref(false)
const missingRecording = computed(() => queried.value && !loading.value && !headwords.value.length && !choices.value.some(choice => choice.pronunciation.recordingUrl))
const alternateSource = computed<PronunciationSource>(() => source.value === 'wiktionary' ? 'merriam-webster' : 'wiktionary')
const alternateLabel = computed(() => alternateSource.value === 'wiktionary' ? 'Wiktionary' : 'Merriam-Webster')
const valid = computed(() => /^[a-z][a-z '\-’.]*$/i.test(props.lemma.trim()) && props.lemma.trim().length <= 100)
let generation = 0
let controller: AbortController | undefined
let explicitlyQueried = false
function cancel() { generation++; controller?.abort(); loading.value = false; emit('busy', false) }
function apply(id: string) {
  const choice = choices.value.find(c => c.id === id)
  if (choice) { selected.value = choice.id; emit('apply', choice) }
}
function applyResult(result: PronunciationResult & { error?: string }, revision: number | undefined) {
  queried.value = true
  choices.value = result.choices
  headwords.value = result.headwords ?? []
  message.value = result.warnings.map(warning => t(warning)).join(' ') || (choices.value.length ? '已换成此来源的配套音标和录音，保存后生效。' : '此来源没有找到可用读音。')
  error.value = result.error ?? ''
  const preferred = choices.value.find(choice => choice.pronunciation.entryId === props.current?.entryId && choice.pronunciation.transcription === props.current?.transcription && choice.pronunciation.recordingUrl === props.current?.recordingUrl)
    ?? choices.value.find(choice => choice.pronunciation.recordingUrl) ?? choices.value[0]
  if (preferred && revision === props.revision) apply(preferred.id)
  else if (preferred) message.value = '查询期间你修改了音标，已保留修改；可从读音列表重新选择。'
  if (preferred && !choices.value.some(choice => choice.pronunciation.recordingUrl)) message.value = '此来源暂无配套真人录音，可手动切换来源查询。'
}
async function query(automatic = false) {
  if (!automatic) explicitlyQueried = true
  cancel()
  choices.value = []
  headwords.value = []
  selected.value = ''
  message.value = ''
  error.value = ''
  if (!valid.value) return
  const id = generation
  const revision = props.revision
  controller = new AbortController()
  loading.value = true
  emit('busy', true)
  try {
    const result = await lookupPronunciation(props.lemma, source.value, controller.signal)
    if (id !== generation) return
    applyResult(result, revision)
  } catch (e) {
    if (id === generation) { queried.value = true; error.value = e instanceof Error && e.name !== 'AbortError' && e.name !== 'TimeoutError' ? e.message : '发音查询超时；原音标和录音已保留，请重试。' }
  } finally { if (id === generation) { loading.value = false; emit('busy', false) } }
}
function changeSource(value: PronunciationSource = source.value) {
  source.value = value
  emit('source', value)
  void query()
}
watch(() => props.lemma, () => { cancel(); explicitlyQueried = false; queried.value = false; choices.value = []; headwords.value = []; message.value = ''; error.value = '' })
watch([() => props.automatic, () => props.result], async ([automatic, result], [wasAutomatic]) => {
  if (!automatic || explicitlyQueried) return
  if (!result) { if (!wasAutomatic && source.value !== 'wiktionary') void query(true); return }
  if (result.source !== source.value) return
  cancel()
  const id = generation
  controller = new AbortController()
  loading.value = true
  emit('busy', true)
  try { applyResult(result, result.revision) }
  finally { if (id === generation) { loading.value = false; emit('busy', false) } }
})
onBeforeUnmount(cancel)
</script>

<template>
  <div class="pronunciation-picker">
    <label>{{ t('音标与真人发音来源') }}<select v-model="source" :disabled="loading" @change="changeSource()"><option value="wiktionary">{{ t('Wiktionary · IPA · 免费') }}</option><option value="merriam-webster">{{ t('Merriam-Webster · 已配置词典 · 需 Key') }}</option></select></label>
    <button type="button" class="text-link" :disabled="loading || !valid" @click="query()">{{ loading ? t('正在查询读音…') : t('查询此来源的读音') }}</button>
    <label v-if="choices.length">{{ t('选择配套读音') }}<select :value="selected" :disabled="loading" @change="apply(($event.target as HTMLSelectElement).value)"><option disabled value="">{{ t('选择以应用读音') }}</option><option v-for="choice in choices" :key="choice.id" :value="choice.id">{{ choice.label.split(' · ').map(part => t(part)).join(' · ') }}</option></select></label>
    <p v-if="message" class="text-xs muted">{{ t(message) }}</p>
    <p v-if="error" class="error-text" role="alert">{{ t(error) }}</p>
    <button v-if="missingRecording" type="button" class="text-link" :disabled="!valid" @click="changeSource(alternateSource)">{{ t('改用 {0} 查询', t(alternateLabel)) }}</button>
    <HeadwordSuggestions :headwords="headwords" :disabled="loading" @select="emit('headword', $event)" />
  </div>
</template>
