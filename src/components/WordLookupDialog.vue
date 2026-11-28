<script setup lang="ts">
import { t } from '../i18n'
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import type { Word } from '../domain/models'
import { lookupLocalDictionary, type LocalDictionaryEntry } from '../adapters/oxford-chinese'
import { audio } from '../adapters/audio'
import { useLibrary } from '../stores/library'
import { useModalDialog } from '../composables/use-modal-dialog'
import AppIcon from './AppIcon.vue'
import AudioButton from './AudioButton.vue'
import SenseContent from './SenseContent.vue'
import ExampleSentence from './ExampleSentence.vue'

const props = defineProps<{ lemma: string; initialWord?: Word }>()
const emit = defineEmits<{ close: []; collect: [lemma: string] }>()
const store = useLibrary()
const dialog = ref<HTMLDialogElement>()
const closeButton = ref<HTMLButtonElement>()
const { showModal, close } = useModalDialog(dialog)
const existing = computed(() => store.data.words.find(word => word.lemma === props.lemma))
const word = computed(() => existing.value ?? props.initialWord)
const entries = ref<LocalDictionaryEntry[]>([])
const displayEntries = computed(() => entries.value.map(entry => ({
  ...entry,
  blocks: dictionaryBlocks(entry),
})))
const busy = ref(false)
const error = ref('')
let controller: AbortController | undefined
let alive = true
let previousFocus: HTMLElement | null = null

type PronunciationPart = { text: string; system?: string }
type DictionaryBlock = { kind: 'pronunciation' | 'heading' | 'sense' | 'example' | 'reference' | 'definition'; text: string; number?: string; parts?: PronunciationPart[] }
const senseMarker = /^([①-⑳㉑-㉟㊱-㊿])\s*(.*)$/u
const grammarHeading = /^(?:[A-Z]\.\s|(?:(?:transitive|intransitive|reflexive|modal|auxiliary|plural|singular)\s+)*(?:noun|verb|adjective|adverb|pronoun|preposition|conjunction|determiner|exclamation|interjection|abbreviation)\b|PHRASAL VERBS\b)/u

function dictionaryBlocks(entry: LocalDictionaryEntry): DictionaryBlock[] {
  const blocks: DictionaryBlock[] = []
  for (let index = 0; index < entry.blocks.length; index++) {
    const text = entry.blocks[index]!
    if (index === 0) {
      const parts = pronunciationParts(displayBlock(entry, text))
      if (parts.some(part => part.system)) { blocks.push({ kind: 'pronunciation', text, parts }); continue }
    }
    const sense = text.match(senseMarker)
    if (sense) {
      let definition = sense[2]!
      // Some exported senses put their number on a separate line.
      const next = entry.blocks[index + 1]
      if (!definition && next && !senseMarker.test(next) && !grammarHeading.test(next) && !/^[▸→]/u.test(next)) {
        definition = next
        index++
      }
      blocks.push({ kind: 'sense', number: sense[1]!.normalize('NFKC'), text: definition })
    } else if (grammarHeading.test(text)) blocks.push({ kind: 'heading', text })
    else if (text.startsWith('▸')) blocks.push({ kind: 'example', text: text.slice(1).trimStart() })
    else blocks.push({ kind: text.startsWith('→') ? 'reference' : 'definition', text })
  }
  return blocks
}

function displayBlock(entry: LocalDictionaryEntry, block: string): string {
  if (!block.startsWith(entry.headword)) return block
  const pronunciation = block.slice(entry.headword.length)
  return /^\s+(?:\d+\s+)?(?:\|\s*)?(?:AmE|BrE|NOAD|IPA)\b/u.test(pronunciation) ? pronunciation.trimStart() : block
}

function pronunciationParts(block: string): PronunciationPart[] {
  const parts: PronunciationPart[] = []
  let offset = 0
  for (const match of block.matchAll(/(?:\bAmE\s+)?\b(NOAD|IPA)\s*\|?\s*([^|]+)\|/gu)) {
    const prefix = block.slice(offset, match.index).trim()
    if (prefix && prefix !== '|') parts.push({ text: prefix })
    parts.push({ system: match[1]!, text: match[2]!.trim() })
    offset = match.index + match[0].length
  }
  const remainder = block.slice(offset).trim()
  if (remainder) parts.push({ text: remainder })
  return parts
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
      <AudioButton :text="lemma" system-only :label="t('播放单词发音')" />
      <template v-if="word"><p v-if="word.phonetic" class="muted">{{ word.phonetic }}</p><SenseContent :word="word" /></template>
      <template v-else>
        <article v-for="(entry, index) in displayEntries" :key="index" class="local-entry">
          <h4 v-if="entry.headword !== lemma || entries.length > 1" lang="en">{{ entry.headword }}</h4>
          <template v-for="(block, blockIndex) in entry.blocks" :key="blockIndex">
            <p v-if="block.kind === 'pronunciation'" class="local-pronunciations">
              <template v-for="(part, partIndex) in block.parts" :key="partIndex">
                <span v-if="part.system" class="local-pronunciation">
                  <span class="local-pronunciation-label">{{ part.system }}</span> <span>{{ part.text }}</span>
                </span>
                <span v-else class="local-inflections">{{ part.text }}</span>
              </template>
            </p>
            <h5 v-else-if="block.kind === 'heading'" class="local-grammar-heading"><span>{{ block.text }}</span></h5>
            <div v-else-if="block.kind === 'sense'" class="local-sense">
              <span class="local-sense-number">{{ block.number }}</span>
              <p><ExampleSentence :text="block.text" /></p>
            </div>
            <p v-else-if="block.kind === 'example'" class="local-example"><ExampleSentence :text="block.text" /></p>
            <p v-else :class="`local-${block.kind}`"><ExampleSentence :text="block.text" /></p>
          </template>
        </article>
        <p v-if="entries.length" class="muted text-xs">{{ t('牛津英汉汉英词典') }}</p>
      </template>
    </div>
    <footer class="editor-footer"><RouterLink v-if="existing" :to="`/words/${existing.id}`" class="btn btn-primary" @click="emit('close')">{{ t('查看已收藏') }}</RouterLink><button v-else type="button" class="btn btn-primary" @click="emit('collect', lemma)"><AppIcon name="plus" :size="18" />{{ t('收藏') }}</button></footer>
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
.local-pronunciations { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px 24px; margin: 8px 0 22px; }
.local-pronunciation { display: inline-flex; align-items: baseline; gap: 8px; min-width: 0; max-width: 100%; }
.local-pronunciation-label { flex-shrink: 0; color: #849087; font-size: 11px; letter-spacing: .03em; }
.local-inflections { flex-basis: 100%; color: #5c6b61; font-size: 13px; }
.local-grammar-heading { display: flex; align-items: center; gap: 12px; margin: 28px 0 14px; color: #46613d; font-size: 13px; font-weight: 650; }
.local-grammar-heading::after { content: ''; flex: 1; min-width: 24px; height: 1px; background: #dfe6d9; }
.local-sense { display: grid; grid-template-columns: 24px minmax(0, 1fr); align-items: baseline; gap: 10px; margin: 24px 0 12px; padding: 12px 14px; border-radius: 10px; background: #f2f5ed; }
.local-grammar-heading + .local-sense { margin-top: 0; }
.local-sense-number { align-self: start; display: grid; place-items: center; width: 24px; min-height: 24px; border-radius: 6px; background: #dfe8d4; color: #456239; font-size: 12px; font-weight: 700; }
.local-sense p, .local-definition { font-size: 15px; font-weight: 600; color: #293b33; }
.local-sense p { margin: 0; }
.local-definition { margin: 12px 0; }
.local-example { margin: 8px 0 8px 25px; padding-left: 22px; border-left: 2px solid #e3e9dc; color: #5d6a62; font-size: 14px; }
.local-reference { margin: 10px 0 10px 49px; color: #71806c; font-size: 12px; }
@media (max-width: 640px) {
  .lookup-body { padding: 20px; }
  .local-sense { gap: 8px; padding: 10px; }
  .local-example { margin-left: 21px; padding-left: 19px; }
  .local-reference { margin-left: 42px; }
}
</style>
