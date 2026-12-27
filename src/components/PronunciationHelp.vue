<script setup lang="ts">
import { t } from '../i18n'
import { nextTick, ref, useId } from 'vue'
import AppIcon from './AppIcon.vue'
import { useModalDialog } from '../composables/use-modal-dialog'

const titleId = useId()
const dialog = ref<HTMLDialogElement>()
const { showModal, close } = useModalDialog(dialog)
const trigger = ref<HTMLButtonElement>()
const opened = ref(false)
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
  showModal()
}
function closed() { opened.value = false; trigger.value?.focus({ preventScroll: true }) }
</script>

<template>
  <button ref="trigger" type="button" class="icon-btn pronunciation-help-trigger" :aria-label="t('帮助')" :title="t('帮助')" aria-haspopup="dialog" @click="open"><AppIcon name="help" :size="18" /></button>
  <Teleport to="body">
  <dialog ref="dialog" class="word-dialog pronunciation-help-dialog" :aria-labelledby="titleId" @cancel.stop.prevent="close" @close="closed">
    <div v-if="opened" class="pronunciation-help-layout">
      <div class="pronunciation-help-heading"><h2 :id="titleId">{{ t('帮助') }}</h2><button type="button" class="icon-btn" :aria-label="t('关闭')" autofocus @click="close"><AppIcon name="close" /></button></div>
      <div class="pronunciation-help-content">
      <h3>{{ t('音标与发音') }}</h3>
      <p>{{ t('先看词条标注的体系，再对照例词理解声音。MW Collegiate / Intermediate 使用 MW 标注，MW Learners 和本应用的 Wiktionary 使用 IPA。') }}</p>
      <p class="settings-hint">{{ t('你提供的 PDF 使用 NOAD 重拼体系，并非 MW 专用音标表。下表将它们分列，方便对照；不会转换或更改词条已保存的音标与录音。') }}</p>
      <section :aria-label="t('音标符号对照')">
        <h3>{{ t('常用元音') }}</h3>
        <div class="pronunciation-help-table"><table><caption>{{ t('美式常见读音对照（例词仅作声音提示）') }}</caption><thead><tr><th scope="col">MW</th><th scope="col">NOAD / PDF</th><th scope="col">IPA</th><th scope="col">{{ t('例词 / 位置') }}</th></tr></thead><tbody><tr v-for="(row, index) in vowels" :key="index"><td v-for="(cell, column) in row" :key="column" :class="{ 'guide-symbol': column < 3 }">{{ t(cell) }}</td></tr></tbody></table></div>
        <p class="settings-hint">{{ t('重拼体系的 ə 可对应不同读音：about 的非重读元音与 mother 的重读元音，在 IPA 中通常分别写作 /ə/ 和 /ʌ/。部分口音合并 lot 与 thought 的元音；带 r 的读音还会受口音影响。IPA 长度符号的使用也可能不同，应以同一词条的标注与录音为准。') }}</p>
        <h3>{{ t('容易混淆的辅音') }}</h3>
        <div class="pronunciation-help-table"><table><caption>{{ t('相似符号在不同体系中的区别') }}</caption><thead><tr><th scope="col">MW</th><th scope="col">NOAD / PDF</th><th scope="col">IPA</th><th scope="col">{{ t('例词') }}</th></tr></thead><tbody><tr v-for="(row, index) in consonants" :key="index"><td v-for="(cell, column) in row" :key="column" :class="{ 'guide-symbol': column < 3 }">{{ t(cell) }}</td></tr></tbody></table></div>
        <p>{{ t('清音 th 不振动声带，浊音 t͟h 振动声带。PDF 里的两种 TH 还依赖原文排版区分；提取成纯文本后可能看起来一样。') }}</p>
        <p class="settings-hint">{{ t('其他常见辅音 b、d、f、g、h、k、l、m、n、p、r、s、t、v、w、z 可参考 big、dog、free、get、her、kettle、lap、main、need、put、run、sit、top、very、wait、zipper。美式 r 在 IPA 中也常写作 /ɹ/。') }}</p>
      </section>
      <section :aria-label="t('重音与读音变体')">
        <h3>{{ t('重音、分节和变体怎么看') }}</h3>
        <ul>
          <li><span class="guide-symbol">ˈ</span> {{ t('主重音：后面的音节读得最突出；') }}<span class="guide-symbol">ˌ</span> {{ t('次重音：比主重音弱。PDF 也用高、低位置的短竖线表示。') }}</li>
          <li>{{ t('例如 MW 的') }} <span class="guide-symbol">ˈme-də-ˌtāt</span>{{ t('：meditate 的主重音在第一节，末节有次重音；连字符用于帮助分节，不是要读出的声音。') }}</li>
          <li>{{ t('括号内的音可能省略，例如 PDF 的 sandwich 中') }} <span class="guide-symbol">(d)</span>{{ t('。分号可分隔不同读音。') }}</li>
          <li>{{ t('PDF 中部分变体或派生词只写变化部分，用连字符代替其余部分；需要回看原词完整标注，不能把缩写当作一个完整单词来读。') }}</li>
        </ul>
      </section>
      <section :aria-label="t('发音参考资料')">
        <h3>{{ t('参考资料与原文') }}</h3>
        <p><a class="text-link" href="/help/noad-pronunciation.pdf" target="_blank" rel="noopener noreferrer">{{ t('查看你提供的 NOAD 原始 PDF（11 页）↗') }}</a></p>
        <p class="settings-hint">{{ t('发音部分在第 1–6 页；后续为词典缩写。KH、鼻化 N、œ 等外来语标记见原文。网页是中文速查说明，原 PDF 保留排版细节。') }}</p>
        <p><a class="text-link" href="https://www.merriam-webster.com/help/pronunciation-key" target="_blank" rel="noopener noreferrer">{{ t('Merriam-Webster 官方发音表 ↗') }}</a></p>
        <p class="settings-hint">{{ t('单词发音可在单词详情中播放，以界面显示的实际音频来源为准。') }}</p>
      </section>
      <button type="button" class="btn btn-primary" @click="close">{{ t('关闭帮助') }}</button>
      </div>
    </div>
  </dialog>
  </Teleport>
</template>

<style scoped>
.pronunciation-help-trigger { flex-shrink: 0; width: 28px; height: 32px; color: var(--muted); }
.pronunciation-help-dialog { width: min(760px, calc(100vw - 30px)); }
.pronunciation-help-layout { display: grid; grid-template-rows: auto minmax(0, 1fr); max-height: calc(var(--dialog-max-height) - 2px); min-width: 0; }
.pronunciation-help-content { min-height: 0; padding: 24px; display: flex; flex-direction: column; gap: 16px; font-size: 14px; line-height: 1.8; overflow-y: auto; overscroll-behavior: contain; scrollbar-gutter: stable; }
.pronunciation-help-heading { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 17px 24px; border-bottom: 1px solid #e9ede4; }
.pronunciation-help-heading h2 { font-size: 21px; }
section h3 { font-size: 16px; margin: 12px 0 8px; }
section p + p { margin-top: 8px; }
.pronunciation-help-table { overflow-x: auto; margin-bottom: 12px; }
table { width: 100%; border-collapse: collapse; text-align: left; }
caption { text-align: left; font-size: 12px; color: #647268; margin-bottom: 8px; }
th, td { padding: 8px 10px; border-bottom: 1px solid var(--border); }
th { background: #edf5f1; font-size: 12px; white-space: nowrap; }
.guide-symbol { font-family: 'Arial', 'Helvetica Neue', sans-serif; font-size: 17px; }
td.guide-symbol { white-space: nowrap; }
ul { padding-left: 22px; list-style: disc; }
li + li { margin-top: 8px; }
@media (max-width: 600px) {
  .pronunciation-help-trigger { width: 32px; height: 36px; }
  .pronunciation-help-content { padding: 20px 16px; font-size: 13px; }
  .pronunciation-help-heading { padding: 13px 16px; }
  th, td { padding: 7px 6px; }
  .guide-symbol { font-size: 16px; }
}
</style>
