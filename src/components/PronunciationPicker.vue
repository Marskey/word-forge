<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { lookupPronunciation } from '../adapters/dictionary'
import { preferences, type PronunciationSource } from '../stores/preferences'
import type { PronunciationChoice, DictionaryPronunciation, HeadwordSuggestion } from '../domain/content'
import HeadwordSuggestions from './HeadwordSuggestions.vue'

const props = defineProps<{ lemma: string; current?: DictionaryPronunciation; automatic?: boolean; revision?: number }>()
const emit = defineEmits<{ apply: [choice: PronunciationChoice]; busy: [value: boolean]; headword: [lemma: string] }>()
const source = ref<PronunciationSource>(props.current?.source ?? preferences.value.pronunciationSource)
const choices = ref<PronunciationChoice[]>([])
const selected = ref('')
const loading = ref(false)
const message = ref('')
const error = ref('')
const headwords = ref<HeadwordSuggestion[]>([])
const valid = computed(() => /^[a-z][a-z '\-’.]*$/i.test(props.lemma.trim()) && props.lemma.trim().length <= 100)
let generation = 0
let controller: AbortController | undefined
function cancel() { generation++; controller?.abort(); loading.value = false; emit('busy', false) }
function apply(id: string) {
  const choice = choices.value.find(c => c.id === id)
  if (choice) { selected.value = choice.id; emit('apply', choice) }
}
async function query() {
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
    choices.value = result.choices
    headwords.value = result.headwords ?? []
    message.value = result.warnings.join(' ') || '已换成此来源的配套音标和录音，保存后生效。'
    if (choices.value[0] && revision === props.revision) apply(choices.value[0].id)
    else if (choices.value[0]) message.value = '查询期间你修改了音标，已保留修改；可从读音列表重新选择。'
  } catch (e) {
    if (id === generation) error.value = e instanceof Error && e.name !== 'AbortError' && e.name !== 'TimeoutError' ? e.message : '发音查询超时；原音标和录音已保留，请重试。'
  } finally { if (id === generation) { loading.value = false; emit('busy', false) } }
}
watch(() => props.lemma, () => { cancel(); choices.value = []; headwords.value = []; message.value = ''; error.value = '' })
watch(() => props.automatic, value => { if (value && source.value !== 'wiktionary') void query() })
onBeforeUnmount(cancel)
</script>

<template>
  <div class="pronunciation-picker">
    <label>音标与真人发音来源<select v-model="source" :disabled="loading" @change="query"><option value="wiktionary">Wiktionary · IPA · 免费</option><option value="merriam-webster">Merriam-Webster · 已配置词典 · 需 Key</option></select></label>
    <button type="button" class="text-link" :disabled="loading || !valid" @click="query">{{ loading ? '正在查询读音…' : '查询此来源的读音' }}</button>
    <label v-if="choices.length">选择配套读音<select :value="selected" @change="apply(($event.target as HTMLSelectElement).value)"><option disabled value="">选择以应用读音</option><option v-for="choice in choices" :key="choice.id" :value="choice.id">{{ choice.label }}</option></select></label>
    <p v-if="message" class="text-xs muted">{{ message }}</p>
    <p v-if="error" class="error-text" role="alert">{{ error }}</p>
    <HeadwordSuggestions :headwords="headwords" :disabled="loading" @select="emit('headword', $event)" />
    <p class="text-xs muted">音标与录音成对切换，保存后生效；保留释义与学习记录。</p>
  </div>
</template>
