<script setup lang="ts">
import { t } from '../i18n'
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import type { Word } from '../domain/models'
import { lookupKey, lookupLocalDictionary, type DictionaryPart, type LocalDictionaryEntry } from '../adapters/local-dictionary'
import { mwRecordingUrl } from '../domain/recording'
import { localLearningContent } from '../adapters/dictionary'
import type { DictionaryPronunciation, LookupSnapshot } from '../domain/content'
import { audio } from '../adapters/audio'
import { useLibrary } from '../stores/library'
import { useModalDialog } from '../composables/use-modal-dialog'
import AppIcon from './AppIcon.vue'
import AudioButton from './AudioButton.vue'
import SenseContent from './SenseContent.vue'
import ExampleSentence from './ExampleSentence.vue'

const props = defineProps<{ lemma: string; initialWord?: Word }>()
const emit = defineEmits<{ close: []; collect: [lemma: string, snapshot?: LookupSnapshot] }>()
const store = useLibrary()
const dialog = ref<HTMLDialogElement>()
const closeButton = ref<HTMLButtonElement>()
const { showModal, close } = useModalDialog(dialog)
const existing = computed(() => store.data.words.find(word => word.lemma === props.lemma))
const word = computed(() => existing.value ?? props.initialWord)
const entries = ref<LocalDictionaryEntry[]>([])
const pronunciation = computed<DictionaryPronunciation | undefined>(() => {
  const entry = entries.value.find(item => item.audioId && lookupKey(item.headword) === lookupKey(props.lemma))
  if (!entry?.audioId) return
  return {
    source: 'merriam-webster', dialect: 'en-US', notation: 'mw', entryId: String(entry.id),
    transcription: entry.collegiate.find(([kind]) => kind === 'pr')?.[1] ?? '',
    recordingUrl: mwRecordingUrl(entry.audioId),
    recordingSourceUrl: `https://www.merriam-webster.com/dictionary/${encodeURIComponent(entry.headword)}`,
  }
})
const busy = ref(false)
const error = ref('')
let controller: AbortController | undefined
let alive = true
let previousFocus: HTMLElement | null = null

function numbered(parts: DictionaryPart[]) {
  let number = 0
  return parts.map(([kind, text, meaningZh]) => ({ kind, text, meaningZh, number: kind === 'dt' ? ++number : undefined }))
}

function collect() {
  const result = localLearningContent(props.lemma, entries.value)
  emit('collect', props.lemma, result ? { lemma: props.lemma, pronunciationSource: 'merriam-webster', result } : undefined)
}

async function lookup() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  controller = new AbortController()
  try {
    const result = await lookupLocalDictionary(props.lemma, controller.signal)
    if (!alive) return
    entries.value = result
    if (!result.length) error.value = '本地词典未收录这个词，可点击收藏后在线查询。'
  } catch (e) {
    if (alive) {
      error.value = e instanceof Error ? e.message : '查词失败，请重试。'
    }
  }
  finally { if (alive) busy.value = false }
}

onMounted(async () => {
  previousFocus = document.activeElement as HTMLElement
  showModal()
  await nextTick()
  closeButton.value?.focus({ preventScroll: true })
  if (!word.value) void lookup()
})
onBeforeUnmount(() => { alive = false; controller?.abort(); audio.stop(); close(); if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true }) })
</script>

<template>
  <dialog ref="dialog" class="word-dialog lookup-dialog" aria-labelledby="word-lookup-title" @cancel.prevent="emit('close')">
    <header class="editor-header"><h2 id="word-lookup-title">{{ t('查词') }}</h2><button ref="closeButton" type="button" class="icon-btn" :aria-label="t('关闭查词')" @click="emit('close')"><AppIcon name="close" /></button></header>
    <div class="lookup-body">
      <h3 class="lookup-lemma" lang="en">{{ lemma }}</h3>
      <p v-if="busy" role="status">{{ t('正在查词…') }}</p>
      <p v-if="error" class="alert alert-error" role="alert">{{ t(error) }}<button class="text-link" :disabled="busy" @click="lookup">{{ t('重试查词') }}</button></p>
      <AudioButton :text="lemma" :pronunciation="pronunciation" :system-only="!pronunciation" :label="t('播放单词发音')" />
      <template v-if="word"><p v-if="word.phonetic" class="muted">{{ word.phonetic }}</p><SenseContent :word="word" /></template>
      <template v-else>
        <article v-for="entry in entries" :key="entry.id" class="local-entry" lang="en">
          <h4 v-if="entry.headword !== lemma || entries.length > 1">{{ entry.headword }}</h4>
          <template v-for="section in (['collegiate', 'thesaurus'] as const)" :key="section">
            <component :is="section === 'thesaurus' && entry.collegiate.length ? 'details' : 'div'" v-if="entry[section].length">
              <summary v-if="section === 'thesaurus' && entry.collegiate.length" class="text-link">Thesaurus</summary>
              <template v-for="(block, index) in numbered(entry[section])" :key="index">
                <h5 v-if="block.kind === 'pos'" class="local-grammar-heading">{{ block.text }}</h5>
                <p v-else-if="block.kind === 'pr'" class="local-pronunciation"><span class="local-pronunciation-label">MW</span>{{ block.text }}</p>
                <div v-else-if="block.kind === 'dt'" class="local-sense">
                  <span class="local-sense-number">{{ block.number }}</span>
                  <div>
                    <p><ExampleSentence :text="block.text" /></p>
                    <p v-if="block.meaningZh" class="local-meaning" lang="zh-Hans">{{ block.meaningZh }}</p>
                  </div>
                </div>
                <div v-else :class="block.kind === 'vi' ? 'local-example' : 'local-reference'">
                  <p><ExampleSentence :text="block.text" /></p>
                  <p v-if="block.meaningZh" class="local-meaning" lang="zh-Hans">{{ block.meaningZh }}</p>
                </div>
              </template>
            </component>
          </template>
        </article>
        <p v-if="entries.length" class="muted text-xs">Merriam-Webster</p>
      </template>
    </div>
    <footer class="editor-footer"><RouterLink v-if="existing" :to="`/words/${existing.id}`" class="btn btn-primary" @click="emit('close')">{{ t('查看已收藏') }}</RouterLink><button v-else type="button" class="btn btn-primary" :disabled="busy" @click="collect"><AppIcon name="plus" :size="18" />{{ t('收藏') }}</button></footer>
  </dialog>
</template>

<style scoped>
.lookup-dialog { display: none; grid-template-rows: auto minmax(0, 1fr) auto; padding: 0; }
.lookup-dialog[open] { display: grid; }
.lookup-body { padding: 24px 28px; overflow-y: auto; min-height: 0; overscroll-behavior: contain; }
.lookup-lemma { font-family: Georgia, serif; font-size: 36px; font-weight: 500; margin-bottom: 16px; overflow-wrap: anywhere; }
.lookup-body > .audio-control { margin: 12px 0 20px; }
.lookup-body > p { margin-bottom: 14px; }
.local-entry { overflow-wrap: anywhere; line-height: 1.8; margin-bottom: 28px; }
.local-entry + .local-entry { padding-top: 24px; border-top: 1px solid #dfe6d9; }
.local-entry > h4 { font-family: Georgia, serif; font-size: 24px; font-weight: 500; margin-bottom: 12px; }
.local-pronunciation { display: flex; align-items: baseline; gap: 8px; min-width: 0; max-width: 100%; }
.local-pronunciation-label { flex-shrink: 0; color: #849087; font-size: 11px; letter-spacing: .03em; }
.local-grammar-heading { display: flex; align-items: center; gap: 12px; margin: 28px 0 14px; color: #46613d; font-size: 13px; font-weight: 650; }
.local-grammar-heading::after { content: ''; flex: 1; min-width: 24px; height: 1px; background: #dfe6d9; }
.local-sense { display: grid; grid-template-columns: 24px minmax(0, 1fr); align-items: baseline; gap: 10px; margin: 24px 0 12px; padding: 12px 14px; border-radius: 10px; background: #f2f5ed; }
.local-grammar-heading + .local-sense { margin-top: 0; }
.local-sense-number { align-self: start; display: grid; place-items: center; width: 24px; min-height: 24px; border-radius: 6px; background: #dfe8d4; color: #456239; font-size: 12px; font-weight: 700; }
.local-sense p { margin: 0; font-size: 15px; font-weight: 600; color: #293b33; }
.local-entry .local-meaning { margin-top: 4px; font-size: 14px; font-weight: 400; color: #46613d; }
.local-example { margin: 8px 0 8px 25px; padding-left: 22px; border-left: 2px solid #e3e9dc; color: #5d6a62; font-size: 14px; }
.local-reference { margin: 10px 0 10px 49px; color: #71806c; font-size: 12px; }
@media (max-width: 640px) {
  .lookup-body { padding: 20px; }
  .local-sense { gap: 8px; padding: 10px; }
  .local-example { margin-left: 21px; padding-left: 19px; }
  .local-reference { margin-left: 42px; }
}
</style>
