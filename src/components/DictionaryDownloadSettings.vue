<script setup lang="ts">
import { t } from '../i18n'
import { onMounted, ref } from 'vue'
import { clearDownloadedDictionary, dictionaryDownloadStatus, downloadDictionary } from '../adapters/oxford-chinese'
import AppIcon from './AppIcon.vue'

const status = ref<Awaited<ReturnType<typeof dictionaryDownloadStatus>>>('empty')
const busy = ref(true)
const supported = ref(Boolean(globalThis.caches))
const error = ref('')
const progress = ref('')

onMounted(async () => {
  try { status.value = await dictionaryDownloadStatus() }
  catch { supported.value = false }
  finally { busy.value = false }
})

async function manage(action: 'download' | 'clear') {
  busy.value = true
  progress.value = ''
  error.value = ''
  try {
    if (action === 'clear') await clearDownloadedDictionary()
    else await downloadDictionary((done, total) => { progress.value = t('正在下载 {0}%', Math.floor(done / total * 100)) })
  } catch {
    error.value = action === 'clear' ? '清除失败，请重试。' : '下载失败，请重试。'
  } finally {
    try { status.value = await dictionaryDownloadStatus() }
    catch { supported.value = false }
    busy.value = false
    progress.value = ''
  }
}
</script>

<template>
  <section class="panel settings-panel" aria-labelledby="dictionary-download-title">
    <span class="settings-icon sage"><AppIcon name="download" :size="25" /></span>
    <div>
      <h2 id="dictionary-download-title">{{ t('牛津英汉汉英词典') }}</h2>
      <p class="settings-hint mb-3" role="status">{{ t(progress) || (status === 'ready' ? t('已下载，可离线查词') : status === 'partial' ? t('下载未完成') : t('未下载')) }}</p>
      <div class="flex flex-wrap gap-3">
        <button type="button" class="btn btn-primary" :disabled="busy || !supported || status === 'ready'" @click="manage('download')">{{ status === 'partial' ? t('继续下载') : t('下载词典') }}</button>
        <button type="button" class="btn btn-outline" :disabled="busy || !supported || status === 'empty'" @click="manage('clear')">{{ t('清除下载') }}</button>
      </div>
      <p v-if="!supported" class="error-text" role="alert">{{ t('当前浏览器无法保存离线词典。') }}</p>
      <p v-else-if="error" class="error-text" role="alert">{{ t(error) }}</p>
    </div>
  </section>
</template>
