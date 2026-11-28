import { t } from '../i18n'
import type { DictionaryPronunciation } from '../domain/content'
import { preferences } from '../stores/preferences'
import { commonsFilename, recordingUrl } from '../domain/audio-cache'
import { audioCacheEvents, audioCacheRepository, fetchPlayableRecording } from './audio-cache'
import { BufferedAudioPlayer } from './buffered-audio'
import { prepareRecordingPlayback } from './recording-playback'
import type { CachedAudio } from '../domain/audio-cache'
import { AccountAccessError } from './api'

interface SpeechProvider {
  available(): boolean
  play(text: string, rate?: number): Promise<void>
  stop(): void
}

export class BrowserSpeechProvider implements SpeechProvider {
  private active: { utterance: SpeechSynthesisUtterance; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> } | null = null

  available(): boolean {
    return typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window
  }

  stop(): void {
    if (!this.available()) return
    if (this.active) {
      clearTimeout(this.active.timer)
      this.active.utterance.onend = null
      this.active.utterance.onerror = null
      this.active.reject(new Error('发音已停止。'))
      this.active = null
    }
    window.speechSynthesis.cancel()
  }

  play(text: string, rate = 1): Promise<void> {
    if (!this.available()) return Promise.reject(new Error('此浏览器不支持语音。请更换浏览器，或跳过此听写卡片。'))
    this.stop()
    // Called synchronously from a user gesture, including on Safari. Voices can
    // initially be empty; lang lets the browser select its installed en-US voice.
    return new Promise((resolve, reject) => {
      const speech = window.speechSynthesis
      const utterance = new SpeechSynthesisUtterance(text)
      utterance.lang = 'en-US'
      utterance.rate = Math.min(1.5, Math.max(0.5, rate))
      const voices = speech.getVoices()
      const voice = voices.find(v => v.lang.toLowerCase() === 'en-us' && v.localService)
        ?? voices.find(v => v.lang.toLowerCase() === 'en-us')
      if (voice) utterance.voice = voice
      const finish = (error?: Error) => {
        if (this.active?.utterance !== utterance) return
        clearTimeout(this.active.timer)
        this.active = null
        if (error) reject(error)
        else resolve()
      }
      const timer = setTimeout(() => { finish(new Error('发音超时，请检查系统英语语音或网络后重试。')); speech.cancel() }, 20000)
      this.active = { utterance, reject, timer }
      utterance.onend = () => finish()
      utterance.onerror = () => finish(new Error('发音失败，请检查系统英语语音或网络后重试。'))
      try {
        speech.resume()
        speech.speak(utterance)
      } catch {
        finish(new Error('无法启动语音，请重试或跳过此卡片。'))
      }
    })
  }
}

export interface PlaybackInfo {
  source: 'recording' | 'tts' | 'unavailable'
  label: string
  warning?: string
}

export interface AudioProvider {
  prepare(pronunciation?: DictionaryPronunciation): Promise<void>
  clearPrepared(): void
  available(pronunciation?: DictionaryPronunciation): boolean
  play(text: string, rate?: number, pronunciation?: DictionaryPronunciation, onSource?: (info: PlaybackInfo) => void): Promise<PlaybackInfo>
  stop(): void
}

export function preferredAudioInfo(pronunciation?: DictionaryPronunciation): PlaybackInfo {
  if (preferences.value.audioMode === 'tts') return { source: 'tts', label: '系统合成语音 · en-US', ...(pronunciation ? { warning: '当前播放策略为“仅系统合成语音”，未使用词典录音；音标不是合成语音的配套标注。' } : {}) }
  if (preferences.value.audioMode === 'recording-only' && !recordingUrl(pronunciation)) return { source: 'unavailable', label: '暂无配套真人录音 · 已禁用合成语音' }
  return recordingUrl(pronunciation)
    ? { source: 'recording', label: t('{0} 美式真人录音', pronunciation?.source === 'merriam-webster' ? 'Merriam-Webster' : 'Wiktionary') }
    : { source: 'tts', label: '系统合成语音 · en-US', ...(pronunciation ? { warning: '此词在所选词典中没有可确认的配套美式录音，当前使用系统语音；音标不是合成语音的配套标注。' } : {}) }
}

export class PronunciationAudioProvider implements AudioProvider {
  private generation = 0
  private current: { element: HTMLAudioElement; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> } | undefined
  private prepared = new Map<string, { url: string; persistent: boolean }>()
  private cacheGeneration = 0
  private buffering?: AbortController
  constructor(
    private readonly speech: SpeechProvider = new BrowserSpeechProvider(),
    private readonly cacheOverride?: Pick<typeof audioCacheRepository, 'get'> & Partial<Pick<typeof audioCacheRepository, 'put'>>,
    private readonly buffered: Pick<BufferedAudioPlayer, 'available' | 'play'> = new BufferedAudioPlayer(),
  ) {}
  private get cache() { return this.cacheOverride ?? audioCacheRepository }

  private remember(recording: CachedAudio, persistent: boolean, playback: Blob): void {
    const existing = this.prepared.get(recording.url)
    if (existing) { existing.persistent ||= persistent; return }
    this.prepared.set(recording.url, { url: URL.createObjectURL(playback), persistent })
    while (this.prepared.size > 4) {
      const oldest = this.prepared.keys().next().value!
      URL.revokeObjectURL(this.prepared.get(oldest)!.url)
      this.prepared.delete(oldest)
    }
  }

  async prepare(pronunciation?: DictionaryPronunciation): Promise<void> {
    const url = recordingUrl(pronunciation)
    if (!url || this.prepared.has(url)) return
    const generation = this.cacheGeneration
    try {
      const recording = await this.cache.get(url)
      if (recording && generation === this.cacheGeneration) {
        const playback = await prepareRecordingPlayback(recording.data, preferences.value.audioLeadInMs)
        if (generation === this.cacheGeneration) this.remember(recording, true, playback)
      }
    } catch { /* Cache failure must not disable online audio or system speech. */ }
  }

  clearPrepared(): void {
    this.stop()
    this.cacheGeneration++
    for (const value of this.prepared.values()) URL.revokeObjectURL(value.url)
    this.prepared.clear()
  }

  available(pronunciation?: DictionaryPronunciation): boolean {
    if (preferences.value.audioMode === 'recording-only') return Boolean(recordingUrl(pronunciation))
    if (preferences.value.audioMode === 'tts') return this.speech.available()
    return Boolean(recordingUrl(pronunciation)) || this.speech.available()
  }

  stop(): void {
    this.generation++
    this.buffering?.abort()
    this.buffering = undefined
    const current = this.current
    this.current = undefined
    if (current) {
      clearTimeout(current.timer)
      current.element.onended = null
      current.element.onerror = null
      current.element.onplaying = null
      current.element.pause()
      current.element.removeAttribute('src')
      current.element.load()
      current.reject(new Error('发音已停止。'))
    }
    this.speech.stop()
  }

  private playRecording(url: string, rate: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const element = new Audio()
      element.preload = 'none'
      element.src = url
      element.playbackRate = Math.min(1.5, Math.max(0.5, rate))
      const finish = (error?: Error) => {
        if (this.current?.element !== element) return
        clearTimeout(this.current.timer)
        this.current = undefined
        element.onended = null
        element.onerror = null
        element.onplaying = null
        element.pause()
        element.removeAttribute('src')
        element.load()
        if (error) reject(error)
        else resolve()
      }
      const timer = setTimeout(() => finish(new Error('真人录音加载超时。')), url.startsWith('blob:') ? 20000 : 8000)
      this.current = { element, reject, timer }
      element.onended = () => finish()
      element.onerror = () => finish(new Error('真人录音暂时无法播放。'))
      element.onplaying = () => {
        if (this.current?.element !== element) return
        clearTimeout(this.current.timer)
        this.current.timer = setTimeout(() => finish(new Error('真人录音播放超时。')), 20000)
      }
      try { void element.play().catch(() => finish(new Error('真人录音暂时无法播放。'))) }
      catch { finish(new Error('真人录音暂时无法播放。')) }
    })
  }

  async play(text: string, rate = 1, pronunciation?: DictionaryPronunciation, onSource?: (info: PlaybackInfo) => void): Promise<PlaybackInfo> {
    this.stop()
    const generation = this.generation
    const mode = preferences.value.audioMode
    const url = mode === 'tts' ? undefined : recordingUrl(pronunciation)
    const preferred = preferredAudioInfo(pronunciation)
    onSource?.(preferred)
    if (url) {
      try {
        const cached = this.prepared.get(url)
        if (cached) {
          const local = { ...preferred, label: `${preferred.label} · ${cached.persistent ? t('本地离线') : t('已缓冲')}` }
          onSource?.(local)
          try { await this.playRecording(cached.url, rate); return local }
          catch (error) { if (generation !== this.generation) throw error }
          onSource?.({ ...preferred, warning: '本地录音无法播放，正在尝试同一来源的在线录音。' })
        }
        if (pronunciation && this.buffered.available() && (pronunciation.source === 'merriam-webster' || commonsFilename(pronunciation.recordingSourceUrl))) {
          const controller = new AbortController()
          this.buffering = controller
          const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(35000)])
          let recording: CachedAudio | undefined
          let cacheAllowed = false
          let saving = Promise.resolve()
          let info = preferred
          try {
            await this.buffered.play(async () => {
              const loaded = await fetchPlayableRecording(pronunciation, signal)
              recording = loaded.recording
              cacheAllowed = loaded.cacheAllowed
              return recording.data
            }, rate, signal, playback => {
              if (!recording || signal.aborted) return
              this.remember(recording, false, playback)
              if (!cacheAllowed) {
                info = { ...preferred, label: t('{0} · 已缓冲', preferred.label) }
                onSource?.(info)
              }
              if (cacheAllowed && this.cache.put) saving = this.cache.put(recording).then(metadata => {
                if (generation === this.generation && !signal.aborted) {
                  this.remember(recording!, true, playback)
                  audioCacheEvents.dispatchEvent(new CustomEvent('saved', { detail: metadata }))
                  info = { ...preferred, label: t('{0} · 已自动保存', preferred.label) }
                  onSource?.(info)
                }
              }).catch(error => {
                if (generation !== this.generation) return
                info = { ...preferred, warning: t('录音正常播放，但未能保存到本机：{0}', t(error instanceof Error ? error.message : '本地存储不可用。')) }
                onSource?.(info)
              })
            }, preferences.value.audioLeadInMs)
            await saving
            return info
          } catch (error) {
            if (generation !== this.generation || error instanceof AccountAccessError) throw error
            // Keep the same source on a proxy/decode failure. Never save a
            // second response or silently mix this word's pronunciation pair.
            onSource?.({ ...preferred, warning: '自动保存暂不可用，正在尝试同一来源的在线录音。' })
          } finally { if (this.buffering === controller) this.buffering = undefined }
        }
        await this.playRecording(url, rate)
        return preferred
      } catch (error) {
        if (generation !== this.generation || error instanceof AccountAccessError) throw error
        if (mode === 'recording-only') throw new Error('真人录音播放失败；已按设置关闭合成语音回退。请重试或跳过。', { cause: error })
        if (!this.speech.available()) throw new Error('真人录音无法播放，系统语音也不可用。请重试或跳过。', { cause: error })
        const fallback: PlaybackInfo = { source: 'tts', label: '系统合成语音 · en-US', warning: '真人录音暂不可用，已切换系统合成语音；词典音标不是此合成语音的配套标注。' }
        onSource?.(fallback)
        await this.speech.play(text, rate)
        return fallback
      }
    }
    if (mode === 'recording-only') throw new Error('此单词没有可用的配套真人录音；已关闭合成语音回退，可切换来源或跳过。')
    await this.speech.play(text, rate)
    return preferred
  }
}

export const audio: AudioProvider = new PronunciationAudioProvider()
