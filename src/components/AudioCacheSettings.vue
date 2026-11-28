<script setup lang="ts">
import { t } from '../i18n'
import { onMounted, ref } from 'vue'
import { useLibrary } from '../stores/library'
import { useAudioCache } from '../stores/audio-cache'
import { audioSize, maxAudioCacheBytes } from '../domain/audio-cache'
import ContentCredit from './ContentCredit.vue'
import AppIcon from './AppIcon.vue'

const library = useLibrary()
const cache = useAudioCache()
const confirming = ref(false)
const storageMessage = ref('')
onMounted(async () => {
  try { await cache.refresh() } catch { cache.error = '本地录音存储不可用，请刷新后重试。' }
  await cache.refreshPolicy()
})
async function retain() {
  try {
    storageMessage.value = await navigator.storage?.persist?.() ? '浏览器已授予持久存储；手动清理网站数据仍会删除录音。' : '浏览器暂未授予持久存储，录音仍已保存；空间不足时可能被系统清理。'
  } catch { storageMessage.value = '此浏览器暂不支持申请持久存储，已下载录音仍可使用。' }
}
function filename(url: string): string {
  try { return decodeURIComponent(new URL(url).pathname.split('/').at(-1) ?? '') }
  catch { return '录音文件' }
}
async function refresh() {
  try { await cache.refresh(); await cache.refreshPolicy() }
  catch { cache.error = '下载状态读取失败，请重试。' }
}
</script>

<template>
  <section class="panel settings-panel" aria-labelledby="audio-cache-title">
    <span class="settings-icon sage"><AppIcon name="download" :size="25" /></span>
    <div>
      <h2 id="audio-cache-title">{{ t('离线录音') }}</h2>
      <div class="data-summary"><span><strong>{{ cache.tracks.length }}</strong> {{ t('份录音') }}</span><span>{{ t('已用') }} <strong>{{ audioSize(cache.totalBytes) }}</strong></span><span>{{ t('上限 {0}', audioSize(maxAudioCacheBytes)) }}</span></div>
      <div class="flex flex-wrap gap-3">
        <button class="btn btn-primary" :disabled="cache.busy || !library.activeWords.length" @click="cache.downloadAll(library.activeWords)"><AppIcon name="download" :size="17" />{{ t('下载词库录音') }}</button>
        <button v-if="cache.busy" class="btn btn-outline" @click="cache.cancel">{{ t('停止下载') }}</button>
        <button v-else class="btn btn-outline" @click="refresh">{{ t('刷新下载状态') }}</button>
        <button class="btn btn-outline" :disabled="cache.busy || !cache.tracks.length" @click="confirming = true">{{ t('清理全部录音') }}</button>
      </div>
      <div v-if="confirming" class="lookup-message"><span>{{ t('只删除本机音频文件，保留单词、卡片和复习记录。') }}</span><button class="text-link" :disabled="cache.busy" @click="cache.remove(); confirming = false">{{ t('确认清理录音') }}</button><button class="text-link" @click="confirming = false">{{ t('取消清理') }}</button></div>
      <p v-if="cache.busy" role="status" class="settings-hint">{{ t('正在处理 {0} / {1} 份录音；已完成的下载会保留。', cache.progress.done, cache.progress.total) }}</p>
      <p v-if="cache.message" role="status" class="success-text">{{ t(cache.message) }}</p>
      <p v-if="cache.error" role="alert" class="error-text">{{ t(cache.error) }}</p>
      <ul v-if="cache.failures.length" class="lookup-warnings"><li v-for="failure in cache.failures" :key="failure.word">{{ failure.word }}：{{ t(failure.reason) }}</li></ul>
      <p class="settings-hint">{{ cache.merriamWebster ? t('播放时自动保存可下载录音。') : t('Wiktionary 录音可下载；MW 暂未开放离线存储。') }}</p>
      <button class="text-link" @click="retain">{{ t('申请保留本机下载') }}</button>
      <p v-if="storageMessage" role="status" class="settings-hint">{{ t(storageMessage) }}</p>
      <details v-if="cache.tracks.length" class="mt-4"><summary>{{ t('已下载录音与来源') }}</summary><ul class="cached-audio-list"><li v-for="track in cache.tracks" :key="track.url"><div class="flex flex-wrap items-center justify-between gap-2"><span>{{ filename(track.url) }} · {{ audioSize(track.bytes) }}</span><button class="text-link" :disabled="cache.busy" @click="cache.remove(track.url)">{{ t('移除这份录音') }}</button></div><ContentCredit :credit="track.credit" /></li></ul></details>
    </div>
  </section>
</template>
