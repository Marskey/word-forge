// Resume in the click handler, before any network await. In particular, Safari
// must not be asked to unlock audio only after the MP3 has finished loading.
export class BufferedAudioPlayer {
  private context?: AudioContext

  available(): boolean {
    return typeof globalThis.AudioContext !== 'undefined'
  }

  play(load: () => Promise<ArrayBuffer>, rate: number, signal: AbortSignal, onDecoded: () => void): Promise<void> {
    return new Promise((resolve, reject) => {
      let source: AudioBufferSourceNode | undefined
      const finish = (error?: unknown) => {
        if (finished) return
        finished = true
        signal.removeEventListener('abort', abort)
        if (source) {
          source.onended = null
          try { source.stop() } catch { /* Not started or already ended. */ }
          source.disconnect()
        }
        if (error) reject(error)
        else resolve()
      }
      let finished = false
      const abort = () => finish(new Error(signal.reason?.name === 'TimeoutError' ? '真人录音播放超时。' : '发音已停止。'))
      if (signal.aborted) { abort(); return }
      signal.addEventListener('abort', abort, { once: true })
      try {
        this.context ??= new AudioContext()
        const context = this.context
        const resumed = context.resume() // Intentionally synchronous with click.
        void resumed.catch(() => undefined)
        void (async () => {
          const data = await load()
          // decodeAudioData may detach its input. Keep the original MP3 bytes
          // intact for storage; never encode or download the recording again.
          const decoded = await context.decodeAudioData(data.slice(0))
          await resumed
          if (finished) return
          if (context.state !== 'running') throw new Error('请再次点击以允许浏览器播放录音。')
          source = context.createBufferSource()
          source.buffer = decoded
          source.playbackRate.value = Math.min(1.5, Math.max(0.5, rate))
          source.connect(context.destination)
          source.onended = () => finish()
          source.start()
          onDecoded()
        })().catch(finish)
      } catch (error) { finish(error) }
    })
  }
}
