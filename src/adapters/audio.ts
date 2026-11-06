import type { DictionaryPronunciation } from '../domain/content'
import { preferences } from '../stores/preferences'
import { recordingUrl } from '../domain/audio-cache'
import { audioCacheEvents, audioCacheRepository, fetchRecording, recordingCacheAllowed } from './audio-cache'
import { BufferedAudioPlayer } from './buffered-audio'
import type { CachedAudio } from '../domain/audio-cache'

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
    ? { source: 'recording', label: `${pronunciation?.source === 'merriam-webster' ? 'Merriam-Webster' : 'Wiktionary'} 美式真人录音` }
    : { source: 'tts', label: '系统合成语音 · en-US', ...(pronunciation ? { warning: '此词在所选词典中没有可确认的配套美式录音，当前使用系统语音；音标不是合成语音的配套标注。' } : {}) }
}

export class PronunciationAudioProvider implements AudioProvider {
  private generation = 0
  private current: { element: HTMLAudioElement; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> } | undefined
  private prepared = new Map<string, string>()
  private cacheGeneration = 0
  private cacheAllowed = new Map<string, boolean>()
  private buffering?: AbortController
  constructor(
    private readonly speech: SpeechProvider = new BrowserSpeechProvider(),
    private readonly cache: Pick<typeof audioCacheRepository, 'get'> & Partial<Pick<typeof audioCacheRepository, 'put'>> = audioCacheRepository,
    private readonly buffered = new BufferedAudioPlayer(),
  ) {}

  private remember(recording: CachedAudio): void {
    if (this.prepared.has(recording.url)) return
    this.prepared.set(recording.url, URL.createObjectURL(new Blob([recording.data], { type: 'audio/mpeg' })))
    while (this.prepared.size > 4) {
      const oldest = this.prepared.keys().next().value!
      URL.revokeObjectURL(this.prepared.get(oldest)!)
      this.prepared.delete(oldest)
    }
  }

  async prepare(pronunciation?: DictionaryPronunciation): Promise<void> {
    const url = recordingUrl(pronunciation)
    if (!url || this.prepared.has(url)) return
    const generation = this.cacheGeneration
    try {
      const recording = await this.cache.get(url)
      if (recording && generation === this.cacheGeneration) this.remember(recording)
    } catch { /* Cache failure must not disable online audio or system speech. */ }
    if (pronunciation && this.buffered.available() && generation === this.cacheGeneration && !this.prepared.has(url)) {
      const allowed = await recordingCacheAllowed(pronunciation)
      if (generation === this.cacheGeneration) this.cacheAllowed.set(url, allowed)
    }
  }

  clearPrepared(): void {
    this.stop()
    this.cacheGeneration++
    this.cacheAllowed.clear()
    for (const url of this.prepared.values()) URL.revokeObjectURL(url)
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
        element.pause()
        element.removeAttribute('src')
        element.load()
        if (error) reject(error)
        else resolve()
      }
      const timer = setTimeout(() => finish(new Error('真人录音播放超时。')), 20000)
      this.current = { element, reject, timer }
      element.onended = () => finish()
      element.onerror = () => finish(new Error('真人录音暂时无法播放。'))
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
          const local = { ...preferred, label: `${preferred.label} · 本地离线` }
          onSource?.(local)
          try { await this.playRecording(cached, rate); return local }
          catch (error) { if (generation !== this.generation) throw error }
          onSource?.({ ...preferred, warning: '本地录音无法播放，正在尝试同一来源的在线录音。' })
        }
        if (this.cacheAllowed.get(url) && pronunciation && this.buffered.available()) {
          const controller = new AbortController()
          this.buffering = controller
          const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(25000)])
          let recording: CachedAudio | undefined
          let saving = Promise.resolve()
          let info = preferred
          try {
            await this.buffered.play(async () => {
              recording = await fetchRecording(pronunciation, signal)
              return recording.data
            }, rate, signal, () => {
              if (!recording || signal.aborted) return
              this.remember(recording)
              if (this.cache.put) saving = this.cache.put(recording).then(metadata => {
                audioCacheEvents.dispatchEvent(new CustomEvent('saved', { detail: metadata }))
                if (generation === this.generation) {
                  info = { ...preferred, label: `${preferred.label} · 已自动保存` }
                  onSource?.(info)
                }
              }).catch(error => {
                if (generation !== this.generation) return
                info = { ...preferred, warning: `录音正常播放，但未能保存到本机：${error instanceof Error ? error.message : '本地存储不可用。'}` }
                onSource?.(info)
              })
            })
            await saving
            return info
          } catch (error) {
            if (generation !== this.generation) throw error
            // Keep the same source on a proxy/decode failure. Never save a
            // second response or silently mix this word's pronunciation pair.
            onSource?.({ ...preferred, warning: '自动保存暂不可用，正在尝试同一来源的在线录音。' })
          } finally { if (this.buffering === controller) this.buffering = undefined }
        }
        await this.playRecording(url, rate)
        return preferred
      } catch (error) {
        if (generation !== this.generation) throw error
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
