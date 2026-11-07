<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import type { Word } from '../domain/models'
import type { PronunciationChoice } from '../domain/content'
import { notationLabel, phoneticLabel, pronunciationFor } from '../domain/content'
import { lookupPronunciation } from '../adapters/dictionary'
import { preferences } from '../stores/preferences'
import AudioButton from './AudioButton.vue'

const props = defineProps<{ lemma: string; word?: Word }>()
const opened = ref(false)
const loading = ref(false)
const tried = ref(false)
const error = ref('')
const choice = ref<PronunciationChoice>()
const pronunciation = computed(() => props.word ? pronunciationFor(props.word) : choice.value?.pronunciation)
const transcription = computed(() => props.word?.phonetic ?? pronunciation.value?.transcription ?? '')
const sourceLabel = computed(() => props.word ? phoneticLabel(props.word) : notationLabel(pronunciation.value))
let controller: AbortController | undefined
async function query() {
  controller?.abort()
  const pending = new AbortController()
  controller = pending
  loading.value = true
  error.value = ''
  tried.value = true
  try {
    const result = await lookupPronunciation(props.lemma, preferences.value.pronunciationSource, pending.signal)
    if (pending.signal.aborted) return
    choice.value = result.choices.find(value => value.pronunciation.recordingUrl) ?? result.choices[0]
    if (!choice.value) error.value = '暂无此词的词典读音，可按播放设置使用系统语音。'
  } catch (e) { if (!pending.signal.aborted) error.value = e instanceof Error ? e.message : '读音查询失败，请重试。' }
  finally { if (controller === pending) loading.value = false }
}
function toggle(event: Event) {
  opened.value = (event.target as HTMLDetailsElement).open
  if (opened.value && !tried.value && !props.word) void query()
}
onBeforeUnmount(() => controller?.abort())
</script>

<template>
  <details class="family-pronunciation" @toggle="toggle">
    <summary :aria-label="`查看 ${lemma} 的发音`">查看发音</summary>
    <div v-if="opened">
      <p v-if="loading" role="status" class="settings-hint">正在查询 {{ lemma }} 的读音…</p>
      <template v-else>
        <p v-if="transcription" class="word-form-meaning">{{ transcription }}<small class="block text-xs muted">{{ sourceLabel }}</small></p>
        <p v-if="error" class="settings-hint">{{ error }} <button type="button" class="text-link" @click="query">重新查询</button></p>
        <AudioButton :text="lemma" :pronunciation="pronunciation" :label="`播放 ${lemma} 发音`" />
      </template>
    </div>
  </details>
</template>
