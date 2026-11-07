<script setup lang="ts">
import { computed, onMounted, watch } from 'vue'
import { useAudioCache } from '../stores/audio-cache'
import type { DictionaryPronunciation } from '../domain/content'
import { audioSize, recordingUrl } from '../domain/audio-cache'
import ContentCredit from './ContentCredit.vue'
import AppIcon from './AppIcon.vue'

const props = defineProps<{ word: string; pronunciation?: DictionaryPronunciation }>()
const cache = useAudioCache()
const downloaded = computed(() => cache.find(props.pronunciation))
async function refresh() {
  try { await cache.refresh() } catch { /* A cache failure does not hide the normal playback button. */ }
  if (props.pronunciation?.source === 'merriam-webster') await cache.refreshPolicy()
}
onMounted(refresh)
watch(() => props.pronunciation, refresh)
</script>

<template>
  <div v-if="recordingUrl(pronunciation)" class="audio-download">
    <template v-if="downloaded">
      <span class="tiny-badge">录音已下载 · {{ audioSize(downloaded.bytes) }}</span>
      <button type="button" class="text-link" :disabled="cache.busy" @click="cache.remove(downloaded.url)">移除本地录音</button>
      <ContentCredit :credit="downloaded.credit" />
    </template>
    <button v-else-if="cache.canDownload(pronunciation)" type="button" class="btn btn-outline" :disabled="cache.busy" @click="cache.download([{ word, pronunciation }])"><AppIcon name="download" :size="17" />{{ cache.busy ? '正在下载录音…' : '下载录音，离线播放' }}</button>
    <p v-else class="settings-hint">{{ pronunciation?.source === 'merriam-webster' ? '此 MW 来源尚未启用离线下载。' : '缺少可核验的录音文件来源，请重新查词后下载。' }}</p>
    <p v-if="cache.error" class="error-text" role="alert">{{ cache.error }}</p>
    <p v-else-if="cache.message" class="text-xs muted" role="status">{{ cache.message }}</p>
  </div>
</template>
