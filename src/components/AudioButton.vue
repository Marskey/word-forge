<script setup lang="ts">
import { t } from '../i18n'
import { onBeforeUnmount, ref, watch } from 'vue'
import type { DictionaryPronunciation } from '../domain/content'
import { audio, BrowserSpeechProvider, preferredAudioInfo } from '../adapters/audio'
import AppIcon from './AppIcon.vue'
import { preferences } from '../stores/preferences'
import { useAudioCache } from '../stores/audio-cache'

const props = withDefaults(defineProps<{ text: string; rate?: number; label?: string; pronunciation?: DictionaryPronunciation; systemOnly?: boolean }>(), { rate: 1, label: '播放发音' })
const speech = new BrowserSpeechProvider()
const playbackInfo = () => props.systemOnly ? { source: 'tts' as const, label: '系统合成语音 · en-US' } : preferredAudioInfo(props.pronunciation)
const cache = useAudioCache()
const error = ref('')
const playing = ref(false)
const preparing = ref(false)
const info = ref(playbackInfo())
let generation = 0
async function play() {
  const requestId = ++generation
  error.value = ''
  playing.value = true
  try {
    if (props.systemOnly) { audio.stop(); await speech.play(props.text, props.rate) }
    else await audio.play(props.text, props.rate, props.pronunciation, value => { if (requestId === generation) info.value = value })
  }
  catch (e) { if (requestId === generation) error.value = e instanceof Error ? e.message : '发音失败，请重试。' }
  finally { if (requestId === generation) playing.value = false }
}
watch(() => [props.text, props.pronunciation, props.systemOnly, preferences.value.audioMode], async () => {
  const requestId = ++generation
  audio.stop()
  speech.stop()
  playing.value = false
  error.value = ''
  info.value = playbackInfo()
  preparing.value = true
  if (!props.systemOnly) await audio.prepare(props.pronunciation)
  if (requestId === generation) preparing.value = false
}, { immediate: true })
watch(() => cache.revision, () => { if (!props.systemOnly) void audio.prepare(props.pronunciation) })
onBeforeUnmount(() => { generation++; audio.stop(); speech.stop() })
</script>

<template>
  <div class="audio-control">
    <button type="button" class="btn btn-soft" :disabled="playing || preparing" @click="play"><AppIcon name="sound" :size="17" />{{ playing ? t('播放中…') : t(label) }}</button>
    <span class="audio-source-label">{{ t(info.label) }}</span>
    <a v-if="info.source === 'recording' && pronunciation?.recordingSourceUrl" :href="pronunciation.recordingSourceUrl" target="_blank" rel="noopener noreferrer" class="audio-source-label">{{ t('录音来源与版权 ↗') }}</a>
    <p v-if="info.warning" class="audio-fallback-note" role="status">{{ t(info.warning) }}</p>
    <RouterLink v-if="info.warning" to="/settings" class="text-link text-xs">{{ t('设置发音来源与播放方式') }}</RouterLink>
    <p v-else-if="pronunciation?.transcription && info.source === 'tts'" class="audio-fallback-note">{{ t('词典音标供参考，不是当前合成语音的配套标注。') }}</p>
    <p v-if="error" role="alert" class="error-text">{{ t(error) }}</p>
  </div>
</template>
