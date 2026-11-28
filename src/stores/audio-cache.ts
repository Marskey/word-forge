import { t } from '../i18n'
import { computed, onScopeDispose, ref } from 'vue'
import { defineStore } from 'pinia'
import { audioCacheEvents, audioCacheRepository, AudioStorageError, fetchRecording } from '../adapters/audio-cache'
import { audio } from '../adapters/audio'
import { commonsFilename, recordingUrl, type CachedAudioMetadata } from '../domain/audio-cache'
import { pronunciationFor, type DictionaryPronunciation } from '../domain/content'
import type { Word } from '../domain/models'
import { accountFetch } from '../adapters/api'

export const useAudioCache = defineStore('audio-cache', () => {
  const tracks = ref<CachedAudioMetadata[]>([])
  const busy = ref(false)
  const merriamWebster = ref(false)
  const message = ref('')
  const error = ref('')
  const failures = ref<{ word: string; reason: string }[]>([])
  const progress = ref({ done: 0, total: 0, downloaded: 0, existing: 0, skipped: 0 })
  const totalBytes = computed(() => tracks.value.reduce((sum, track) => sum + track.bytes, 0))
  const byUrl = computed(() => new Map(tracks.value.map(track => [track.url, track])))
  const revision = ref(0)
  let controller: AbortController | undefined
  const saved = (event: Event) => {
    const metadata = (event as CustomEvent<CachedAudioMetadata>).detail
    tracks.value = [...tracks.value.filter(track => track.url !== metadata.url), metadata]
    revision.value++
  }
  audioCacheEvents.addEventListener('saved', saved)
  function scopeChanged() { controller?.abort(); tracks.value = []; merriamWebster.value = false; failures.value = []; message.value = ''; error.value = ''; revision.value++; void refresh().catch(() => undefined) }
  audioCacheEvents.addEventListener('scope', scopeChanged)
  onScopeDispose(() => { audioCacheEvents.removeEventListener('saved', saved); audioCacheEvents.removeEventListener('scope', scopeChanged) })

  async function refresh() { const source = audioCacheRepository; const metadata = await source.list(); if (source === audioCacheRepository) { tracks.value = metadata; revision.value++ } }
  async function refreshPolicy() {
    const source = audioCacheRepository
    try {
      const response = await accountFetch('/api/audio-download?capabilities=1', { cache: 'no-store', signal: AbortSignal.timeout(10000) })
      const value = await response.json() as { merriamWebster?: boolean }
      if (source === audioCacheRepository) merriamWebster.value = response.ok && value.merriamWebster === true
    } catch { if (source === audioCacheRepository) merriamWebster.value = false }
  }
  function canDownload(pronunciation?: DictionaryPronunciation) {
    return Boolean(recordingUrl(pronunciation) && (pronunciation?.source === 'merriam-webster' ? merriamWebster.value : commonsFilename(pronunciation?.recordingSourceUrl)))
  }
  function find(pronunciation?: DictionaryPronunciation) { return byUrl.value.get(recordingUrl(pronunciation) ?? '') }

  async function download(items: { word: string; pronunciation?: DictionaryPronunciation }[]) {
    if (busy.value) return
    busy.value = true
    message.value = ''
    error.value = ''
    failures.value = []
    controller = new AbortController()
    progress.value = { done: 0, total: 0, downloaded: 0, existing: 0, skipped: 0 }
    try {
      if (items.some(item => item.pronunciation?.source === 'merriam-webster')) await refreshPolicy()
      const unique = new Map<string, { word: string; pronunciation: DictionaryPronunciation }>()
      for (const item of items) {
        const url = recordingUrl(item.pronunciation)
        if (!url || !item.pronunciation || !canDownload(item.pronunciation)) { progress.value.skipped++; continue }
        unique.set(url, { word: item.word, pronunciation: item.pronunciation })
      }
      progress.value.total = unique.size
      let exhausted = false
      for (const [url, item] of unique) {
        if (controller.signal.aborted) break
        try {
          if (await audioCacheRepository.get(url)) progress.value.existing++
          else {
            const recording = await fetchRecording(item.pronunciation, controller.signal)
            if (controller.signal.aborted) break
            await audioCacheRepository.put(recording)
            progress.value.downloaded++
          }
        } catch (e) {
          if (controller.signal.aborted) break
          failures.value.push({ word: item.word, reason: e instanceof Error ? e.message : '下载失败，请重试。' })
          if (e instanceof AudioStorageError) { error.value = e.message; exhausted = true }
        }
        progress.value.done++
        if (exhausted) break
      }
      await refresh()
      // Reload buffers before the next click so play() stays within the user
      // gesture on Safari. The player retains at most four prepared recordings.
      if (items.length === 1) await audio.prepare(items[0]?.pronunciation)
      message.value = t('{0}新增 {1} 份，已有 {2} 份，跳过 {3} 个，失败 {4} 份。', controller.signal.aborted || exhausted ? t('下载已停止。') : t('下载完成。'), progress.value.downloaded, progress.value.existing, progress.value.skipped, failures.value.length)
      if (items.length === 1 && failures.value[0]) error.value = failures.value[0].reason
    } catch (e) { error.value = e instanceof Error ? e.message : '录音存储不可用，请重试。' }
    finally { busy.value = false; controller = undefined }
  }

  const downloadAll = (words: Word[]) => download(words.filter(word => !word.archivedAt).map(word => ({ word: word.lemma, pronunciation: pronunciationFor(word) })))
  function cancel() { controller?.abort() }
  async function remove(url?: string) {
    if (busy.value) return
    busy.value = true
    message.value = ''
    error.value = ''
    try {
      audio.clearPrepared()
      await audioCacheRepository.remove(url)
      await refresh()
      message.value = url ? '本地录音已移除，仍可在线播放。' : '已清理全部下载录音，单词和学习记录已保留。'
    } catch (e) { error.value = e instanceof Error ? e.message : '录音清理失败，请重试。' }
    finally { busy.value = false }
  }
  return { tracks, busy, merriamWebster, message, error, failures, progress, totalBytes, revision, refresh, refreshPolicy, canDownload, find, download, downloadAll, cancel, remove }
})
