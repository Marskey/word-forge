<script setup lang="ts">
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
      <h2 id="audio-cache-title">离线录音</h2>
      <p class="muted">播放时自动保存允许离线存储的配套真人录音，同一次请求用于播放和保存。三种训练共用一份，之后优先使用本机文件；也可提前批量下载。</p>
      <div class="data-summary"><span><strong>{{ cache.tracks.length }}</strong> 份录音</span><span>已用 <strong>{{ audioSize(cache.totalBytes) }}</strong></span><span>上限 {{ audioSize(maxAudioCacheBytes) }}</span></div>
      <div class="flex flex-wrap gap-3">
        <button class="btn btn-primary" :disabled="cache.busy || !library.activeWords.length" @click="cache.downloadAll(library.activeWords)"><AppIcon name="download" :size="17" />下载词库录音</button>
        <button v-if="cache.busy" class="btn btn-outline" @click="cache.cancel">停止下载</button>
        <button v-else class="btn btn-outline" @click="refresh">刷新下载状态</button>
        <button class="btn btn-outline" :disabled="cache.busy || !cache.tracks.length" @click="confirming = true">清理全部录音</button>
      </div>
      <div v-if="confirming" class="lookup-message"><span>只删除本机音频文件，保留单词、卡片和复习记录。</span><button class="text-link" :disabled="cache.busy" @click="cache.remove(); confirming = false">确认清理录音</button><button class="text-link" @click="confirming = false">取消清理</button></div>
      <p v-if="cache.busy" role="status" class="settings-hint">正在处理 {{ cache.progress.done }} / {{ cache.progress.total }} 份录音；已完成的下载会保留。</p>
      <p v-if="cache.message" role="status" class="success-text">{{ cache.message }}</p>
      <p v-if="cache.error" role="alert" class="error-text">{{ cache.error }}</p>
      <ul v-if="cache.failures.length" class="lookup-warnings"><li v-for="failure in cache.failures" :key="failure.word">{{ failure.word }}：{{ failure.reason }}</li></ul>
      <p class="settings-hint">仅下载当前选定的配套录音，不自动更换音标或发音来源。批量下载跳过已归档、无录音和未开放下载的单词；失败可重试，已有文件不重复下载。</p>
      <p class="settings-hint">{{ cache.merriamWebster ? '服务器已启用 MW 账户授权的离线存储。' : 'MW 尚未启用离线存储许可；可下载经 Wikimedia 核验开放许可的录音。' }}每份最多 2 MB，许可或网络无法核验时不保存。</p>
      <button class="text-link" @click="retain">申请保留本机下载</button>
      <p v-if="storageMessage" role="status" class="settings-hint">{{ storageMessage }}</p>
      <p class="settings-hint">下载按设备保存，不随 JSON 备份导出。iPhone 等浏览器仍可能回收存储；本功能提供离线音频，离线打开整个应用仍需后续 PWA 支持。</p>
      <details v-if="cache.tracks.length" class="mt-4"><summary>已下载录音与来源</summary><ul class="cached-audio-list"><li v-for="track in cache.tracks" :key="track.url"><div class="flex flex-wrap items-center justify-between gap-2"><span>{{ filename(track.url) }} · {{ audioSize(track.bytes) }}</span><button class="text-link" :disabled="cache.busy" @click="cache.remove(track.url)">移除这份录音</button></div><ContentCredit :credit="track.credit" /></li></ul></details>
    </div>
  </section>
</template>
