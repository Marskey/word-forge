<script setup lang="ts">
import { t } from '../i18n'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useLibrary } from '../stores/library'
import { cardTypes, modeLabels, stageLabels } from '../domain/models'
import { formatDate } from '../domain/format'
import AppIcon from '../components/AppIcon.vue'
import AudioButton from '../components/AudioButton.vue'
import WordEditor from '../components/WordEditor.vue'
import WordFrequency from '../components/WordFrequency.vue'
import { phoneticLabel, pronunciationFor } from '../domain/content'
import SenseContent from '../components/SenseContent.vue'
import WordFamily from '../components/WordFamily.vue'
import { hasExample, sensesFor } from '../domain/senses'
import { lookupPronunciation } from '../adapters/dictionary'
import { recordingUrl } from '../domain/recording'

const store = useLibrary()
const route = useRoute()
const router = useRouter()
const word = computed(() => store.data.words.find(w => w.id === route.params.id))
const modeIcons = { recognition: 'book', spelling: 'keyboard', listening: 'headphones' }
const cards = computed(() => store.data.cards.filter(c => c.wordId === word.value?.id)
  .sort((a, b) => cardTypes.indexOf(a.cardType) - cardTypes.indexOf(b.cardType)))
const archiveLabel = computed(() => word.value?.archivedAt ? t('恢复到词库') : t('归档，暂停复习'))
const missingContent = computed(() => {
  const senses = word.value ? sensesFor(word.value) : []
  return [senses.some(sense => !sense.definition.trim()) ? t('英文解释') : '',
    senses.some(sense => !hasExample(sense)) ? t('英文例句') : ''].filter(Boolean)
})
const editing = ref(false)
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
watch(() => word.value?.id, () => { sourceController?.abort(); switchingSource.value = false; sourceError.value = ''; editing.value = false })
onBeforeUnmount(() => sourceController?.abort())
async function archive() {
  if (!word.value) return
  error.value = ''
  try { await store.archiveWord(word.value.id, !word.value.archivedAt) }
  catch (e) { error.value = e instanceof Error ? e.message : '操作失败，请重试。' }
}
async function remove() {
  if (!word.value || !confirm(t('永久删除“{0}”及其所有复习记录？此操作无法撤销，建议先导出备份。', word.value.lemma))) return
  error.value = ''
  try { await store.deleteWord(word.value.id); await router.push('/words'); store.notice = '单词及相关学习记录已删除。' }
  catch (e) { error.value = e instanceof Error ? e.message : '删除失败，请重试。' }
}
</script>

<template>
  <RouterLink to="/words" class="text-link back-link"><AppIcon name="back" :size="17" />{{ t('返回词库') }}</RouterLink>
  <div v-if="!word" class="empty-state">
    <h1>{{ t('这个单词已不在词库中') }}</h1>
    <RouterLink to="/words" class="btn btn-primary">{{ t('返回词库') }}</RouterLink>
  </div>
  <div v-else class="word-detail">
    <div class="word-content">
      <section class="detail-panel">
        <div class="detail-word-top">
          <div>
            <span v-if="word.archivedAt" class="tiny-badge">{{ t('已归档') }}</span>
            <h1 lang="en">{{ word.lemma }}</h1>
            <p v-if="word.phonetic" class="detail-phonetic">{{ word.phonetic }}
              <small class="block mt-2 text-xs">{{ word.enrichment?.sources.phonetic ? phoneticLabel(word, t) : t('手动标注') }}</small>
            </p>
          </div>
          <button class="btn btn-outline" @click="editing = true"><AppIcon name="edit" :size="17" />{{ t('编辑单词') }}</button>
        </div>
        <AudioButton :text="word.lemma" :pronunciation="pronunciationFor(word)" />
        <WordFrequency :lemma="word.lemma" :enrichment="word.enrichment" />
        <div v-if="pronunciationFor(word)?.source !== 'merriam-webster'" class="my-3">
          <button class="btn btn-outline" :disabled="switchingSource || store.saving" @click="switchToMw">
            {{ switchingSource ? t('正在查询 MW 配套读音…') : t('换用 MW 音标与真人录音') }}
          </button>
        </div>
        <p v-if="sourceError" role="alert" class="error-text">{{ t(sourceError) }}</p>
        <div v-if="missingContent.length" class="lookup-message">
          <span>{{ t('学习内容待补全：{0}', missingContent.join(t('、'))) }}</span>
          <button class="text-link" @click="editing = true">{{ t('重新查词补全') }}</button>
        </div>
        <SenseContent :key="word.id + word.updatedAt" :word="word" />
        <div class="flex flex-wrap items-center gap-2">
          <span v-for="tag in word.tags" :key="tag" class="tag">{{ tag }}</span>
        </div>
      </section>
      <WordFamily :key="word.id" :word="word" class="detail-family" />
    </div>
    <aside class="detail-aside">
      <section class="card-schedules" aria-labelledby="progress-title">
        <h2 id="progress-title">{{ t('复习进度') }}</h2>
        <article v-for="card in cards" :key="card.id" class="schedule-row">
          <details>
            <summary>
              <h3>
                <span class="schedule-icon" :class="card.cardType"><AppIcon :name="modeIcons[card.cardType]" :size="18" /></span>
                <span>
                  {{ t(modeLabels[card.cardType]) }}
                  <span class="schedule-stage">
                    {{ t(stageLabels[card.stage]) }} ·
                    <span>{{ card.reviewCount === 1 ? t('1 次') : t('{0} 次', card.reviewCount) }}</span>
                  </span>
                </span>
                <AppIcon name="chevron" :size="16" class="schedule-chevron" />
              </h3>
            </summary>
            <dl>
              <div><dt>{{ t('上次复习') }}</dt><dd>{{ formatDate(card.lastReviewAt) }}</dd></div>
              <div><dt>{{ t('下次复习') }}</dt><dd>{{ word.archivedAt ? t('已暂停') : formatDate(card.dueAt) }}</dd></div>
            </dl>
          </details>
        </article>
      </section>
      <div v-if="error" class="alert alert-error" role="alert">{{ t(error) }}</div>
      <div class="detail-actions">
        <button class="btn btn-outline" :aria-label="archiveLabel" :title="archiveLabel" :disabled="store.saving" @click="archive">
          <AppIcon name="archive" :size="17" />{{ word.archivedAt ? t('恢复') : t('归档') }}
        </button>
        <button class="btn detail-delete" :aria-label="t('永久删除')" :title="t('永久删除')" :disabled="store.saving" @click="remove">
          <AppIcon name="trash" :size="17" />{{ t('删除') }}
        </button>
      </div>
    </aside>
    <WordEditor v-if="editing" :word="word" @close="editing = false" @saved="editing = false" />
  </div>
</template>
