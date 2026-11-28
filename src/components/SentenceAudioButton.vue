<script setup lang="ts">
import { t } from '../i18n'
import { onBeforeUnmount, ref } from 'vue'
import { audio, BrowserSpeechProvider } from '../adapters/audio'
import AppIcon from './AppIcon.vue'

defineProps<{ text: string }>()
const speech = new BrowserSpeechProvider()
const playing = ref(false)
const error = ref('')
let alive = true
async function play(text: string) {
  audio.stop()
  error.value = ''
  playing.value = true
  try { await speech.play(text) }
  catch (e) { if (alive) error.value = e instanceof Error ? e.message : '例句朗读失败，请重试。' }
  finally { if (alive) playing.value = false }
}
onBeforeUnmount(() => { alive = false; speech.stop() })
</script>

<template>
  <div class="sentence-audio"><button type="button" class="text-link" :disabled="playing" @click="play(text)"><AppIcon name="sound" :size="15" />{{ playing ? t('朗读中…') : t('朗读英文例句') }}</button><span class="text-xs muted">{{ t('系统英语语音 · en-US') }}</span><p v-if="error" class="error-text" role="alert">{{ t(error) }}</p></div>
</template>
