<script setup lang="ts">
import { t } from '../i18n'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { lookupPronunciation } from '../adapters/dictionary'
import { preferences, type PronunciationSource } from '../stores/preferences'
import type { PronunciationChoice, DictionaryPronunciation, HeadwordSuggestion, LookupResult, PronunciationResult } from '../domain/content'
import HeadwordSuggestions from './HeadwordSuggestions.vue'
import { aiCapabilities, generateMwPhonetic } from '../adapters/learning-content'
import type { SourceCredit } from '../domain/content'

const props = defineProps<{ lemma: string; current?: DictionaryPronunciation; automatic?: boolean; revision?: number; allowAutomaticReference?: boolean; aiReference?: boolean; result?: NonNullable<LookupResult['pronunciation']> & { revision: number } }>()
const emit = defineEmits<{ source: [source: PronunciationSource]; apply: [choice: PronunciationChoice]; reference: [value: { transcription: string; credit: SourceCredit }]; busy: [value: boolean]; headword: [lemma: string] }>()
const source = ref<PronunciationSource>(props.current?.source ?? props.result?.source ?? (props.aiReference ? 'merriam-webster' : preferences.value.pronunciationSource))
const choices = ref<PronunciationChoice[]>([])
const selected = ref('')
const loading = ref(false)
const message = ref('')
const error = ref('')
const headwords = ref<HeadwordSuggestion[]>([])
const missingReference = ref(false)
const queried = ref(false)
const missingRecording = computed(() => queried.value && !loading.value && !headwords.value.length && !choices.value.some(choice => choice.pronunciation.recordingUrl))
const alternateSource = computed<PronunciationSource>(() => source.value === 'wiktionary' ? 'merriam-webster' : 'wiktionary')
const alternateLabel = computed(() => alternateSource.value === 'wiktionary' ? 'Wiktionary' : 'Merriam-Webster')
const canGenerate = computed(() => source.value === 'merriam-webster' && missingReference.value && !headwords.value.length && (!props.current?.transcription || props.current.source !== 'merriam-webster'))
const valid = computed(() => /^[a-z][a-z '\-’.]*$/i.test(props.lemma.trim()) && props.lemma.trim().length <= 100)
let generation = 0
let controller: AbortController | undefined
let explicitlyQueried = false
function cancel() { generation++; controller?.abort(); loading.value = false; emit('busy', false) }
function apply(id: string) {
  const choice = choices.value.find(c => c.id === id)
  if (choice) { selected.value = choice.id; emit('apply', choice) }
}
async function fillReference(id: number, revision: number | undefined, automatic = false) {
  const lemma = props.lemma.trim().toLowerCase().replace(/\s+/g, ' ')
  const config = await aiCapabilities()
  if (id !== generation || revision !== props.revision) return
  if (!config.configured && automatic) return
  message.value = 'DeepSeek 正在补充 MW 规则参考音标…'
  const result = await generateMwPhonetic(lemma, config, controller?.signal)
  if (id !== generation) return
  if (revision !== props.revision) { message.value = '你已修改音标，保留你的输入。'; return }
  emit('reference', result)
  message.value = '已补充 AI 参考音标（MW 规则），请核对后保存。录音与参考音标分别标明来源。'
}
async function generateReference() {
  if (!canGenerate.value || loading.value) return
  cancel()
  const id = generation
  controller = new AbortController()
  loading.value = true
  emit('busy', true)
  error.value = ''
  try { await fillReference(id, props.revision) }
  catch (e) { if (id === generation) error.value = e instanceof Error ? e.message : '参考音标生成失败，请重试。' }
  finally { if (id === generation) { loading.value = false; emit('busy', false) } }
}
async function applyResult(result: PronunciationResult & { error?: string }, id: number, revision: number | undefined) {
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
  missingReference.value = !preferred?.pronunciation.transcription
  await nextTick()
  if (!result.error && id === generation && canGenerate.value && props.allowAutomaticReference && !props.aiReference && revision === props.revision) {
    try { await fillReference(id, revision, true) }
    catch (e) { if (id === generation) error.value = e instanceof Error ? e.message : '参考音标生成失败，可重试或手动填写。' }
  }
}
async function query(automatic = false) {
  if (!automatic) explicitlyQueried = true
  cancel()
  choices.value = []
  headwords.value = []
  selected.value = ''
  message.value = ''
  error.value = ''
  missingReference.value = false
  if (!valid.value) return
  const id = generation
  const revision = props.revision
  controller = new AbortController()
  loading.value = true
  emit('busy', true)
  try {
    const result = await lookupPronunciation(props.lemma, source.value, controller.signal)
    if (id !== generation) return
    await applyResult(result, id, revision)
  } catch (e) {
    if (id === generation) { queried.value = true; missingReference.value = true; error.value = e instanceof Error && e.name !== 'AbortError' && e.name !== 'TimeoutError' ? e.message : '发音查询超时；原音标和录音已保留，请重试。' }
  } finally { if (id === generation) { loading.value = false; emit('busy', false) } }
}
function changeSource(value: PronunciationSource = source.value) {
  source.value = value
  emit('source', value)
  void query()
}
watch(() => props.lemma, () => { cancel(); explicitlyQueried = false; queried.value = false; choices.value = []; headwords.value = []; message.value = ''; error.value = ''; missingReference.value = false })
watch([() => props.automatic, () => props.result], async ([automatic, result], [wasAutomatic]) => {
  if (!automatic || explicitlyQueried) return
  if (!result) { if (!wasAutomatic && source.value !== 'wiktionary') void query(true); return }
  if (result.source !== source.value) return
  cancel()
  const id = generation
  controller = new AbortController()
  loading.value = true
  emit('busy', true)
  try { await applyResult(result, id, result.revision) }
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
    <div v-if="canGenerate"><button type="button" class="text-link" :disabled="loading" @click="generateReference">{{ t('DeepSeek 补充 MW 参考音标') }}</button></div>
    <HeadwordSuggestions :headwords="headwords" :disabled="loading" @select="emit('headword', $event)" />
  </div>
</template>
