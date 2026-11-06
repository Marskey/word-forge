<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId } from 'vue'
import type { DictionaryPronunciation } from '../domain/content'
import { notationLabel } from '../domain/content'
import AppIcon from './AppIcon.vue'

const props = defineProps<{ pronunciation?: DictionaryPronunciation }>()
const titleId = useId()
const dialog = ref<HTMLDialogElement>()
const trigger = ref<HTMLButtonElement>()
const opened = ref(false)
const current = computed(() => props.pronunciation ? notationLabel(props.pronunciation) : '')
// NOAD examples checked against the user's Key to pronunciations, pp. 1–5.
// These are sound comparisons, never conversions of a saved transcription.
const vowels = [
  ['a', 'a', 'æ', 'hat, carry'],
  ['ā', 'ā', 'eɪ', 'day, rate'],
  ['ä', 'ä', 'ɑ', 'father, lot'],
  ['e', 'e', 'ɛ', 'men, bet'],
  ['ē', 'ē', 'i', 'feet, receive'],
  ['i', 'i', 'ɪ', 'fit, guild'],
  ['ī', 'ī', 'aɪ', 'time, guide'],
  ['ō', 'ō', 'oʊ', 'go, promote'],
  ['ȯ', 'ô', 'ɔ', 'law, thought'],
  ['u̇', 'oŏ', 'ʊ', 'wood, football'],
  ['ü', 'oō', 'u', 'food'],
  ['ȯi', 'oi', 'ɔɪ', 'boy, noisy'],
  ['au̇', 'ou', 'aʊ', 'mouse'],
  ['ə', 'ə', 'ə', 'about 的首音节'],
  ['ə', 'ə', 'ʌ', 'mother 的首音节'],
]
const consonants = [
  ['ch', 'CH', 'tʃ', 'church, picture'],
  ['sh', 'SH', 'ʃ', 'shut, action'],
  ['ŋ', 'NG', 'ŋ', 'sing'],
  ['zh', 'ZH', 'ʒ', 'measure, vision'],
  ['th', 'TH（清音）', 'θ', 'thin, truth'],
  ['t͟h', 'TH（浊音）', 'ð', 'then, father'],
  ['j', 'j', 'dʒ', 'judge'],
  ['y', 'y', 'j', 'yet'],
]
async function open() {
  opened.value = true
  await nextTick()
  if (dialog.value?.isConnected && !dialog.value.open) dialog.value.showModal()
}
function close() { dialog.value?.close() }
function closed() { opened.value = false; trigger.value?.focus() }
onBeforeUnmount(close)
</script>

<template>
  <button ref="trigger" type="button" class="text-link pronunciation-help-trigger" aria-haspopup="dialog" @click="open"><AppIcon name="help" :size="16" />音标帮助</button>
  <dialog ref="dialog" class="word-dialog pronunciation-help-dialog" :aria-labelledby="titleId" @cancel.stop.prevent="close" @close="closed">
    <div v-if="opened" class="pronunciation-help-content">
      <div class="pronunciation-help-heading"><h2 :id="titleId">音标与发音帮助</h2><button type="button" class="icon-btn" aria-label="关闭音标帮助" autofocus @click="close"><AppIcon name="close" /></button></div>
      <p v-if="current" class="info-note">当前词条：{{ current }}。</p>
      <p>先看词条标注的体系，再对照例词理解声音。MW Collegiate / Intermediate 使用 MW 标注，MW Learners 和本应用的 Wiktionary 使用 IPA。</p>
      <p class="settings-hint">你提供的 PDF 使用 NOAD 重拼体系，并非 MW 专用音标表。下表将它们分列，方便对照；不会转换或更改词条已保存的音标与录音。</p>
      <section aria-label="音标符号对照">
        <h3>常用元音</h3>
        <div class="pronunciation-help-table"><table><caption>美式常见读音对照（例词仅作声音提示）</caption><thead><tr><th scope="col">MW</th><th scope="col">NOAD / PDF</th><th scope="col">IPA</th><th scope="col">例词 / 位置</th></tr></thead><tbody><tr v-for="(row, index) in vowels" :key="index"><td v-for="(cell, column) in row" :key="column" :class="{ 'guide-symbol': column < 3 }">{{ cell }}</td></tr></tbody></table></div>
        <p class="settings-hint">重拼体系的 ə 可对应不同读音：about 的非重读元音与 mother 的重读元音，在 IPA 中通常分别写作 /ə/ 和 /ʌ/。部分口音合并 lot 与 thought 的元音；带 r 的读音还会受口音影响。IPA 长度符号的使用也可能不同，应以同一词条的标注与录音为准。</p>
        <h3>容易混淆的辅音</h3>
        <div class="pronunciation-help-table"><table><caption>相似符号在不同体系中的区别</caption><thead><tr><th scope="col">MW</th><th scope="col">NOAD / PDF</th><th scope="col">IPA</th><th scope="col">例词</th></tr></thead><tbody><tr v-for="(row, index) in consonants" :key="index"><td v-for="(cell, column) in row" :key="column" :class="{ 'guide-symbol': column < 3 }">{{ cell }}</td></tr></tbody></table></div>
        <p>清音 th 不振动声带，浊音 t͟h 振动声带。PDF 里的两种 TH 还依赖原文排版区分；提取成纯文本后可能看起来一样。</p>
        <p class="settings-hint">其他常见辅音 b、d、f、g、h、k、l、m、n、p、r、s、t、v、w、z 可参考 big、dog、free、get、her、kettle、lap、main、need、put、run、sit、top、very、wait、zipper。美式 r 在 IPA 中也常写作 /ɹ/。</p>
      </section>
      <section aria-label="重音与读音变体">
        <h3>重音、分节和变体怎么看</h3>
        <ul>
          <li><span class="guide-symbol">ˈ</span> 主重音：后面的音节读得最突出；<span class="guide-symbol">ˌ</span> 次重音：比主重音弱。PDF 也用高、低位置的短竖线表示。</li>
          <li>例如 MW 的 <span class="guide-symbol">ˈme-də-ˌtāt</span>：meditate 的主重音在第一节，末节有次重音；连字符用于帮助分节，不是要读出的声音。</li>
          <li>括号内的音可能省略，例如 PDF 的 sandwich 中 <span class="guide-symbol">(d)</span>。分号可分隔不同读音。</li>
          <li>PDF 中部分变体或派生词只写变化部分，用连字符代替其余部分；需要回看原词完整标注，不能把缩写当作一个完整单词来读。</li>
        </ul>
      </section>
      <section aria-label="发音参考资料">
        <h3>参考资料与原文</h3>
        <p><a class="text-link" href="/help/noad-pronunciation.pdf" target="_blank" rel="noopener noreferrer">查看你提供的 NOAD 原始 PDF（11 页）↗</a></p>
        <p class="settings-hint">发音部分在第 1–6 页；后续为词典缩写。KH、鼻化 N、œ 等外来语标记见原文。网页是中文速查说明，原 PDF 保留排版细节。</p>
        <p><a class="text-link" href="https://www.merriam-webster.com/help/pronunciation-key" target="_blank" rel="noopener noreferrer">Merriam-Webster 官方发音表 ↗</a></p>
        <p class="settings-hint">要听目标单词，请关闭帮助后使用“试听发音”。以界面显示的实际音频来源为准，系统语音不保证与词典标注完全一致。</p>
      </section>
      <button type="button" class="btn btn-primary" @click="close">返回单词</button>
    </div>
  </dialog>
</template>

<style scoped>
.pronunciation-help-trigger { display: inline-flex; align-items: center; gap: 5px; align-self: flex-start; }
.pronunciation-help-dialog { width: min(760px, calc(100vw - 30px)); }
.pronunciation-help-content { padding: 24px; display: flex; flex-direction: column; gap: 16px; font-size: 14px; line-height: 1.8; }
.pronunciation-help-heading { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
.pronunciation-help-heading h2 { font-size: 21px; }
section h3 { font-size: 16px; margin: 12px 0 8px; }
section p + p { margin-top: 8px; }
.pronunciation-help-table { overflow-x: auto; margin-bottom: 12px; }
table { width: 100%; border-collapse: collapse; text-align: left; }
caption { text-align: left; font-size: 12px; color: #647268; margin-bottom: 8px; }
th, td { padding: 8px 10px; border-bottom: 1px solid #e4eadf; }
th { background: #f3f6ed; font-size: 12px; white-space: nowrap; }
.guide-symbol { font-family: 'Arial', 'Helvetica Neue', sans-serif; font-size: 17px; }
td.guide-symbol { white-space: nowrap; }
ul { padding-left: 22px; list-style: disc; }
li + li { margin-top: 8px; }
@media (max-width: 600px) {
  .pronunciation-help-content { padding: 20px 16px; font-size: 13px; }
  th, td { padding: 7px 6px; }
  .guide-symbol { font-size: 16px; }
}
</style>
