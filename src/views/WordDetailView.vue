<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useLibrary } from '../stores/library'
import { modeLabels, stageLabels } from '../domain/models'
import { formatDate } from '../domain/format'
import AppIcon from '../components/AppIcon.vue'
import PronunciationHelp from '../components/PronunciationHelp.vue'
import AudioButton from '../components/AudioButton.vue'
import WordEditor from '../components/WordEditor.vue'
import { notationLabel, pronunciationFor } from '../domain/content'
import AudioDownload from '../components/AudioDownload.vue'
import SenseContent from '../components/SenseContent.vue'
import WordForms from '../components/WordForms.vue'
import { sensesFor } from '../domain/senses'
import { lookupPronunciation } from '../adapters/dictionary'
import { recordingUrl } from '../domain/audio-cache'

const store = useLibrary()
const route = useRoute()
const router = useRouter()
const word = computed(() => store.data.words.find(w => w.id === route.params.id))
const cards = computed(() => store.data.cards.filter(c => c.wordId === word.value?.id))
const editing = ref(false)
const relatedLemma = ref('')
async function studyRelated(lemma: string) {
  const existing = store.data.words.find(word => word.lemma === lemma)
  if (existing) { await router.push(`/words/${existing.id}`); return }
  relatedLemma.value = lemma
}
const error = ref('')
const switchingSource = ref(false)
const sourceError = ref('')
let sourceController: AbortController | undefined
async function switchToMw() {
  const original = word.value
  if (!original || switchingSource.value) return
  switchingSource.value = true
  sourceError.value = ''
  const controller = new AbortController()
  sourceController = controller
  try {
    const result = await lookupPronunciation(original.lemma, 'merriam-webster', controller.signal)
    if (controller.signal.aborted || word.value?.id !== original.id) return
    const choice = result.choices.find(choice => recordingUrl(choice.pronunciation))
    if (!choice) throw new Error('Merriam-Webster 暂无此词可用的配套美式录音，原音标已保留；可在编辑单词中查看其他读音。')
    await store.saveWord({ ...original, phonetic: choice.pronunciation.transcription, tags: [...original.tags],
      senses: original.senses?.map((sense, index) => index === 0 ? { ...sense, pronunciation: choice.pronunciation, sources: { ...sense.sources, phonetic: choice.credit } } : sense), enrichment: {
      lemma: original.lemma, entryId: original.enrichment?.entryId ?? choice.pronunciation.entryId,
      ...original.enrichment, pronunciation: choice.pronunciation,
      sources: { ...original.enrichment?.sources, phonetic: choice.credit },
    } }, original.id, original.updatedAt)
    store.notice = '已保存 MW 配套音标与美式真人录音，释义与学习进度已保留。新词默认来源可在数据与设置中修改。'
  } catch (e) {
    if (!controller.signal.aborted) sourceError.value = e instanceof Error ? e.message : '切换发音来源失败，原音标与录音已保留。'
  } finally { if (sourceController === controller) switchingSource.value = false }
}
watch(() => word.value?.id, () => { sourceController?.abort(); switchingSource.value = false; sourceError.value = ''; editing.value = false; relatedLemma.value = '' })
onBeforeUnmount(() => sourceController?.abort())
async function archive() {
  if (!word.value) return
  error.value = ''
  try { await store.archiveWord(word.value.id, !word.value.archivedAt) }
  catch (e) { error.value = e instanceof Error ? e.message : '操作失败，请重试。' }
}
async function remove() {
  if (!word.value || !confirm(`永久删除“${word.value.lemma}”及其所有复习记录？此操作无法撤销，建议先导出备份。`)) return
  error.value = ''
  try { await store.deleteWord(word.value.id); await router.push('/words'); store.notice = '单词及相关学习记录已删除。' }
  catch (e) { error.value = e instanceof Error ? e.message : '删除失败，请重试。' }
}
</script>

<template>
  <RouterLink to="/words" class="text-link back-link"><AppIcon name="back" :size="17" />返回词库</RouterLink>
  <div v-if="!word" class="empty-state panel"><h1>这个单词已不在词库中</h1><RouterLink to="/words" class="btn btn-primary">返回词库</RouterLink></div>
  <template v-else><section class="panel detail-panel"><div class="detail-word-top"><div><p class="eyebrow">{{ word.archivedAt ? 'ARCHIVED WORD · 已归档' : 'YOUR VOCABULARY' }}</p><h1 lang="en">{{ word.lemma }}</h1><p v-if="word.phonetic" class="detail-phonetic">{{ word.phonetic }}<small class="block mt-2 text-xs">{{ word.enrichment?.sources.phonetic ? notationLabel(pronunciationFor(word)) + ' · 发音来源见下方' : '手动录入，非系统合成语音的配套标注' }}</small></p></div><button class="btn btn-outline" @click="editing = true"><AppIcon name="edit" :size="17" />编辑单词</button></div><AudioButton :text="word.lemma" :pronunciation="pronunciationFor(word)" />
    <div v-if="pronunciationFor(word)?.source !== 'merriam-webster'" class="my-3">
      <button class="btn btn-outline" :disabled="switchingSource || store.saving" @click="switchToMw">{{ switchingSource ? '正在查询 MW 配套读音…' : '换用 MW 音标与真人录音' }}</button>
      <p class="settings-hint">同时保存同一读音的标注和录音。新词的默认来源可在数据与设置中修改。</p>
    </div>
    <PronunciationHelp :pronunciation="pronunciationFor(word)" />
    <p v-if="sourceError" role="alert" class="error-text">{{ sourceError }}</p>
    <AudioDownload :word="word.lemma" :pronunciation="pronunciationFor(word)" /><div v-if="sensesFor(word).some(sense => !sense.definition.trim() || !sense.exampleText.trim())" class="lookup-message"><span>学习内容待补全：{{ [!word.definition.trim() ? '英文解释' : '', !word.exampleText.trim() ? '英文例句' : ''].filter(Boolean).join('、') }}</span><button class="text-link" @click="editing = true">重新查词补全</button></div><SenseContent :key="word.id + word.updatedAt" :word="word" /><div class="flex flex-wrap items-center gap-2"><span v-for="tag in word.tags" :key="tag" class="tag">{{ tag }}</span><span class="muted text-xs">{{ word.contentSource === 'ai' ? 'DeepSeek AI 生成 · 支持个人修改' : word.contentSource === 'mixed' ? '词典与 AI 内容 · 已分别标注来源' : word.enrichment ? '自动查词内容 · 支持个人修改' : '内容来源：个人手动填写' }}</span></div></section>
    <div v-if="word.enrichment?.wordForms?.length" class="panel mt-5 p-5"><WordForms :forms="word.enrichment.wordForms" interactive @select="studyRelated" /></div>
    <section class="card-schedules"><h2>三种能力，各自成长</h2><p class="muted">认识一个单词，不代表已经会拼写。每种训练独立安排下次复习。</p><div class="mode-grid"><article v-for="card in cards" :key="card.id" class="panel schedule-card"><div class="section-title"><h3>{{ modeLabels[card.cardType] }}</h3><span class="tiny-badge">{{ stageLabels[card.stage] }}</span></div><dl><div><dt>上次复习</dt><dd>{{ formatDate(card.lastReviewAt) }}</dd></div><div><dt>下次复习</dt><dd>{{ word.archivedAt ? '已暂停' : formatDate(card.dueAt) }}</dd></div><div><dt>累计复习</dt><dd>{{ card.reviewCount }} 次</dd></div></dl></article></div></section>
    <div v-if="error" class="alert alert-error" role="alert">{{ error }}</div><div class="detail-actions"><button class="btn btn-outline" :disabled="store.saving" @click="archive"><AppIcon name="archive" :size="17" />{{ word.archivedAt ? '恢复到词库' : '归档，暂停复习' }}</button><button class="btn btn-danger-ghost" :disabled="store.saving" @click="remove"><AppIcon name="trash" :size="17" />永久删除</button></div>
    <WordEditor v-if="editing" :word="word" @close="editing = false" @saved="editing = false" />
    <WordEditor v-if="relatedLemma" :key="relatedLemma" :initial-lemma="relatedLemma" @close="relatedLemma = ''" @saved="id => { relatedLemma = ''; router.push(`/words/${id}`) }" />
  </template>
</template>
