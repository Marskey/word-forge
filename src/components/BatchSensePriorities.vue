<script setup lang="ts">
import { t } from '../i18n'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { generateLearningContent, type AiCapabilities } from '../adapters/learning-content'
import { assessWordPriorities, needsPriorityAssessment, type PriorityBatchProgress } from '../adapters/priority-batch'
import { useAccount } from '../stores/account'
import { useLibrary } from '../stores/library'

const props = defineProps<{ config?: AiCapabilities; loading?: boolean }>()
const account = useAccount(), library = useLibrary()
const running = ref(false), stopping = ref(false)
const progress = ref<PriorityBatchProgress>()
const message = ref(''), error = ref('')
const pending = computed(() => library.data.words.filter(needsPriorityAssessment))
let controller: AbortController | undefined
const disabledReason = computed(() => {
  if (running.value) return '正在评估…'
  if (props.loading) return '正在读取配置…'
  if (!account.user) return '请先登录'
  if (!props.config?.configured) return '请先配置 DeepSeek'
  if (props.config.accessConfigured === false) return 'AI 访问权限未配置'
  if (!library.ready || library.syncing) return '等待词库同步'
  if (library.saving) return '等待保存完成'
  if (!library.data.words.length) return '词库暂无单词'
  if (!pending.value.length) return '全部词义已评估'
  return ''
})

function cancel() { stopping.value = true; controller?.abort() }
function offline() { if (running.value) cancel() }
watch(() => account.scope, () => { cancel(); message.value = ''; error.value = ''; progress.value = undefined }, { flush: 'sync' })
onMounted(() => window.addEventListener('offline', offline))
onBeforeUnmount(() => { cancel(); window.removeEventListener('offline', offline) })

async function start() {
  if (disabledReason.value) return
  if (!navigator.onLine) { error.value = '当前离线，请联网后重试。'; return }
  running.value = true; stopping.value = false; message.value = ''; error.value = ''
  progress.value = { total: pending.value.length, done: 0, saved: 0, skipped: 0, current: '', failures: [] }
  const owner = account.scope
  const task = new AbortController()
  controller = task
  const active = () => account.scope === owner
  try {
    await library.refresh()
    task.signal.throwIfAborted()
    if (!active()) return
    const config = { ...props.config! }
    const result = await assessWordPriorities(pending.value, {
      getWord: id => active() ? library.data.words.find(word => word.id === id) : undefined,
      assess: (lemma, senses, signal) => generateLearningContent(lemma, senses, config, signal),
      save: (word, senses) => {
        task.signal.throwIfAborted()
        if (!active()) throw new Error('账号已切换，任务已停止。')
        return library.saveWord({ ...word, senses }, word.id, word.updatedAt)
      },
      signal: task.signal,
      onProgress: value => { if (active()) progress.value = value },
    })
    if (!active()) return
    message.value = t('{0}：{1}。', t(result.cancelled || result.stopError ? '已停止' : '处理完成'), [
      t('已保存 {0} 个单词', result.saved), result.skipped ? t('跳过 {0} 个', result.skipped) : '', result.failures.length ? t('失败 {0} 个', result.failures.length) : '',
    ].filter(Boolean).join(t('，')))
    error.value = result.stopError
  } catch (cause) {
    if (!active()) return
    if (task.signal.aborted) message.value = t('已停止：已保存 {0} 个单词。', progress.value?.saved ?? 0)
    else error.value = cause instanceof Error ? cause.message : '批量评估失败，请重试。'
  } finally {
    if (controller === task) { running.value = false; stopping.value = false; controller = undefined }
  }
}
</script>

<template>
  <div class="batch-priorities" role="group" :aria-label="t('批量评估词义优先级')">
    <p class="settings-hint">{{ t('{0} 个单词待评估 · 使用 DeepSeek，自动保存优先级', pending.length) }}</p>
    <div class="batch-actions">
      <button type="button" class="btn btn-outline" :disabled="!!disabledReason" @click="start">{{ t(disabledReason) || (progress?.failures.length ? t('重试未完成的评估') : t('一键评估已有词义')) }}</button>
      <button v-if="running" type="button" class="text-link" :disabled="stopping" @click="cancel">{{ stopping ? t('正在停止…') : t('停止评估') }}</button>
    </div>
    <template v-if="running && progress">
      <progress :value="progress.done" :max="progress.total || 1" :aria-label="t('词义评估进度')" />
      <p role="status" class="settings-hint">{{ t('{0}{1} / {2}，已保存 {3} 个', progress.current ? t('正在评估 {0} · ', progress.current) : '', progress.done, progress.total, progress.saved) }}</p>
    </template>
    <p v-if="message" role="status" class="success-text">{{ t(message) }}</p>
    <p v-if="error" role="alert" class="error-text">{{ t(error) }}</p>
    <details v-if="progress?.failures.length" class="batch-failures">
      <summary>{{ t('未完成（{0}）', progress.failures.length) }}</summary>
      <ul><li v-for="failure in progress.failures" :key="failure.wordId"><span lang="en">{{ failure.lemma }}</span>：{{ t(failure.message) }}</li></ul>
    </details>
  </div>
</template>

<style scoped>
.batch-priorities { border-top: 1px solid #eef0e9; margin-top: 20px; padding-top: 8px; }
.batch-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 14px; }
progress { display: block; width: 100%; height: 6px; margin-top: 18px; accent-color: #52744a; }
.batch-failures { margin-top: 14px; }
.batch-failures ul { font-size: 12px; color: #78896e; line-height: 1.8; overflow-wrap: anywhere; padding-left: 18px; }
</style>
