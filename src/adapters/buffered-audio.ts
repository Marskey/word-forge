import { prepareRecordingPlayback } from './recording-playback'
import { defaultAudioLeadInMs } from '../domain/audio-playback'

// Unlock one native media element in the click, then replace its source with
// the prepared recording. Safari grants permission to the element itself.
const activationClip = 'data:audio/wav;base64,UklGRsQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YaAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'

export class BufferedAudioPlayer {
  private element?: HTMLAudioElement

  available(): boolean {
    return typeof globalThis.Audio !== 'undefined'
  }

  play(load: () => Promise<ArrayBuffer>, rate: number, signal: AbortSignal, onStarted: (playback: Blob) => void, leadInMs = defaultAudioLeadInMs): Promise<void> {
    return new Promise((resolve, reject) => {
      let element: HTMLAudioElement | undefined
      let objectUrl: string | undefined
      let timer: ReturnType<typeof setTimeout> | undefined
      let finished = false
      let recording = false
      const finish = (error?: unknown) => {
        if (finished) return
        finished = true
        clearTimeout(timer)
        signal.removeEventListener('abort', abort)
        if (element) {
          element.onended = null
          element.onerror = null
          element.pause()
          element.removeAttribute('src')
          element.load()
        }
        if (objectUrl) URL.revokeObjectURL(objectUrl)
        if (error) reject(error)
        else resolve()
      }
      const abort = () => finish(new Error(signal.reason?.name === 'TimeoutError' ? '真人录音播放超时。' : '发音已停止。'))
      if (signal.aborted) { abort(); return }
      signal.addEventListener('abort', abort, { once: true })
      try {
        this.element ??= new Audio()
        element = this.element
        const player = element
        player.preload = 'auto'
        player.onended = () => { if (recording) finish() }
        player.onerror = () => finish(new Error('真人录音暂时无法播放。'))
        player.src = activationClip
        player.playbackRate = 1
        const activated = player.play() // Intentionally synchronous with click.
        timer = setTimeout(() => finish(new Error('浏览器未能启动音频，请重试。')), 4000)
        void activated.then(() => { clearTimeout(timer); timer = undefined }, finish)
        void (async () => {
          const data = await load()
          if (finished) return
          await activated
          if (finished) return
          const playback = await prepareRecordingPlayback(data, leadInMs)
          if (finished) return
          objectUrl = URL.createObjectURL(playback)
          recording = true
          player.src = objectUrl
          player.playbackRate = Math.min(1.5, Math.max(0.5, rate))
          timer = setTimeout(() => finish(new Error('真人录音播放超时。')), 20000)
          await player.play()
          if (!finished) onStarted(playback)
        })().catch(finish)
      } catch (error) { finish(error) }
    })
  }
}
