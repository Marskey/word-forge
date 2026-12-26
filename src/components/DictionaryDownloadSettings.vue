<script setup lang="ts">
import { t } from '../i18n'
import { onMounted, ref } from 'vue'
import { clearDownloadedDictionary, dictionaryDownloadSize, dictionaryDownloadStatus, downloadDictionary } from '../adapters/local-dictionary'
import AppIcon from './AppIcon.vue'

const status = ref<Awaited<ReturnType<typeof dictionaryDownloadStatus>>>('empty')
const busy = ref(true)
const supported = ref(Boolean(globalThis.indexedDB && globalThis.DecompressionStream && globalThis.crypto?.subtle))
const error = ref('')
const progress = ref('')
const size = ref('')

onMounted(async () => {
  try { status.value = await dictionaryDownloadStatus() }
  catch { supported.value = false }
  finally { busy.value = false }
  if (supported.value) {
    try { size.value = (await dictionaryDownloadSize() / 1_000_000).toFixed(1) + ' MB' }
    catch { /* The button can retry fetching the manifest. */ }
  }
})

async function manage(action: 'download' | 'clear') {
  busy.value = true
  progress.value = ''
  error.value = ''
  try {
    if (action === 'clear') await clearDownloadedDictionary()
    else await downloadDictionary((done, total) => { progress.value = t('正在下载 {0}%', Math.floor(done / total * 100)) })
  } catch (e) {
    error.value = e instanceof DOMException && e.name === 'QuotaExceededError' ? '存储空间不足，请清理后继续下载。'
      : action === 'clear' ? '清除失败，请重试。' : '下载失败，请重试。'
  } finally {
    try { status.value = await dictionaryDownloadStatus() }
    catch { supported.value = false }
    busy.value = false
    progress.value = ''
  }
}
</script>

<template>
  <section class="settings-group dictionary-group" aria-labelledby="dictionary-download-title">
    <h2 id="dictionary-download-title"><AppIcon name="book" />Merriam-Webster</h2>
    <p class="setting-row dictionary-status" role="status">
      <span>{{ progress || (status === 'update' ? t('双语词典可更新') : status === 'ready' ? t('已下载，可离线查词') : status === 'partial' ? t('下载未完成') : t('未下载')) }}</span>
      <span v-if="size">{{ size }}</span>
    </p>
    <div class="setting-actions">
      <button v-if="status !== 'ready'" type="button" class="btn btn-primary" :disabled="busy || !supported" @click="manage('download')"><AppIcon name="download" :size="16" />{{ status === 'update' ? t('更新词典') : status === 'partial' ? t('继续下载') : t('下载词典') }}</button>
      <button v-if="status !== 'empty'" type="button" class="btn btn-outline" :disabled="busy || !supported" @click="manage('clear')">{{ t('清除下载') }}</button>
    </div>
    <p v-if="!supported" class="error-text" role="alert">{{ t('当前浏览器无法保存离线词典。') }}</p>
    <p v-else-if="error" class="error-text" role="alert">{{ t(error) }}</p>
  </section>
</template>
