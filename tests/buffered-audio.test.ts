import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PronunciationAudioProvider } from '../src/adapters/audio'
import { audioCacheEvents } from '../src/adapters/audio-cache'
import { preferences } from '../src/stores/preferences'
import { audioCredit, mp3, pronunciation } from './fixtures/audio'
import type { CachedAudio } from '../src/domain/audio-cache'

function bufferSource() {
  return { buffer: null as AudioBuffer | null, playbackRate: { value: 1 }, connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn(), onended: null as (() => void) | null }
}

class Context {
  static instances: Context[] = []
  state = 'suspended'
  destination = {}
  sources: ReturnType<typeof bufferSource>[] = []
  resume = vi.fn(async () => { this.state = 'running' })
  decodeAudioData = vi.fn(async (data: ArrayBuffer) => {
    expect(new Uint8Array(data)).toEqual(mp3)
    // Model the browser's right to detach decode input.
    structuredClone(data, { transfer: [data] })
    return {} as AudioBuffer
  })
  createBufferSource() {
    const source = bufferSource()
    this.sources.push(source)
    return source
  }
  constructor() { Context.instances.push(this) }
}

const response = () => new Response(mp3, { headers: { 'Content-Type': 'audio/mpeg', 'X-WordForge-Audio-Credit': encodeURIComponent(JSON.stringify(audioCredit)) } })
let provider: PronunciationAudioProvider
function setup() {
  const records = new Map<string, CachedAudio>()
  const cache = {
    get: vi.fn(async (url: string) => records.get(url)),
    put: vi.fn(async (recording: CachedAudio) => {
      expect(new Uint8Array(recording.data)).toEqual(mp3)
      records.set(recording.url, recording)
      const { data, ...metadata } = recording
      expect(data.byteLength).toBe(mp3.byteLength)
      return metadata
    }),
  }
  const speech = { available: vi.fn(() => true), stop: vi.fn(), play: vi.fn(async () => undefined) }
  provider = new PronunciationAudioProvider(speech, cache)
  const fetcher = vi.fn<typeof fetch>(async () => response())
  vi.stubGlobal('fetch', fetcher)
  return { cache, records, speech, fetcher }
}
beforeEach(() => { vi.stubGlobal('AudioContext', Context); preferences.value.audioMode = 'prefer-recording' })
afterEach(() => { provider?.clearPrepared(); vi.unstubAllGlobals(); vi.restoreAllMocks(); Context.instances = [] })

describe('one recording response for playback and automatic persistence', () => {
  it('unlocks synchronously, requests once, saves the original bytes and replays locally without another request', async () => {
    const { fetcher, cache, speech } = setup()
    const saved = vi.fn()
    audioCacheEvents.addEventListener('saved', saved)
    try {
      await provider.prepare(pronunciation)
      expect(fetcher).not.toHaveBeenCalled() // Merely viewing a word does not fetch audio.
      const changed = vi.fn()
      const pending = provider.play('meditate', 0.7, pronunciation, changed)
      const context = Context.instances[0]!
      expect(context.resume).toHaveBeenCalledTimes(1)
      expect(context.resume.mock.invocationCallOrder[0]).toBeLessThan(fetcher.mock.invocationCallOrder[0]!)
      await vi.waitFor(() => expect(cache.put).toHaveBeenCalledTimes(1))
      const source = context.sources[0]!
      expect(source.start).toHaveBeenCalledTimes(1)
      expect(source.playbackRate.value).toBe(0.7)
      source.onended?.()
      expect((await pending).label).toContain('已自动保存')
      expect(saved).toHaveBeenCalledTimes(1)
      expect(fetcher).toHaveBeenCalledTimes(1)
      expect(speech.play).not.toHaveBeenCalled()

      const play = vi.fn(async function(this: { onended: (() => void) | null }) { queueMicrotask(() => this.onended?.()) })
      vi.stubGlobal('Audio', class {
        src = ''; onended = null; onerror = null; play = play
        pause() {} removeAttribute() {} load() {}
      })
      expect((await provider.play('meditate', 1, pronunciation)).label).toContain('本地离线')
      expect(fetcher).toHaveBeenCalledTimes(1)
    } finally { audioCacheEvents.removeEventListener('saved', saved) }
  })

  it('continues playing the same bytes on quota failure and never reports a successful save', async () => {
    const { cache, records, fetcher, speech } = setup()
    cache.put.mockRejectedValue(new DOMException('磁盘空间不足', 'QuotaExceededError'))
    await provider.prepare(pronunciation)
    const changed = vi.fn()
    const pending = provider.play('meditate', 1, pronunciation, changed)
    await vi.waitFor(() => expect(changed).toHaveBeenCalledWith(expect.objectContaining({ warning: expect.stringContaining('未能保存到本机') })))
    const source = Context.instances[0]!.sources[0]!
    expect(source.start).toHaveBeenCalledTimes(1)
    source.onended?.()
    expect((await pending).warning).toContain('磁盘空间不足')
    expect(records.size).toBe(0)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(speech.play).not.toHaveBeenCalled()
  })

  it('does not play, save or fall back after a canceled fetch completes late', async () => {
    const { fetcher, cache, speech } = setup()
    let release = () => {}
    const gate = new Promise<void>(resolve => { release = resolve })
    fetcher.mockImplementation(async () => { await gate; return response() })
    await provider.prepare(pronunciation)
    const pending = provider.play('meditate', 1, pronunciation)
    const rejected = expect(pending).rejects.toThrow('停止')
    provider.clearPrepared()
    await rejected
    release()
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(cache.put).not.toHaveBeenCalled()
    expect(Context.instances[0]!.sources).toHaveLength(0)
    expect(speech.play).not.toHaveBeenCalled()
  })

  it('stops the buffer source and never synthesizes after cancellation during playback', async () => {
    const { speech } = setup()
    await provider.prepare(pronunciation)
    const pending = provider.play('meditate', 1, pronunciation)
    const rejected = expect(pending).rejects.toThrow('停止')
    await vi.waitFor(() => expect(Context.instances[0]?.sources[0]?.start).toHaveBeenCalled())
    const source = Context.instances[0]!.sources[0]!
    provider.stop()
    await rejected
    expect(source.stop).toHaveBeenCalled()
    expect(source.disconnect).toHaveBeenCalled()
    expect(speech.play).not.toHaveBeenCalled()
  })

  it('falls back to the same online recording if the cache proxy fails, without saving or synthesizing', async () => {
    const { fetcher, cache, speech } = setup()
    fetcher.mockResolvedValue(Response.json({ error: '许可暂时无法核验' }, { status: 502 }))
    vi.stubGlobal('Audio', class {
      src = ''; onended: (() => void) | null = null; onerror = null
      async play() { expect(this.src).toBe(pronunciation.recordingUrl); queueMicrotask(() => this.onended?.()) }
      pause() {} removeAttribute() {} load() {}
    })
    await provider.prepare(pronunciation)
    const changed = vi.fn()
    expect((await provider.play('meditate', 1, pronunciation, changed)).source).toBe('recording')
    expect(changed).toHaveBeenCalledWith(expect.objectContaining({ warning: expect.stringContaining('同一来源') }))
    expect(cache.put).not.toHaveBeenCalled()
    expect(speech.play).not.toHaveBeenCalled()
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('automatically saves MW only after a successful server capability check', async () => {
    const { fetcher, cache } = setup()
    const mw = { ...pronunciation, source: 'merriam-webster' as const, recordingUrl: 'https://media.merriam-webster.com/audio/prons/en/us/mp3/m/medita01.mp3' }
    fetcher.mockImplementation(async input => String(input).includes('capabilities') ? Response.json({ merriamWebster: true }) : response())
    await provider.prepare(mw)
    const pending = provider.play('meditate', 1, mw)
    await vi.waitFor(() => expect(cache.put).toHaveBeenCalled())
    Context.instances[0]!.sources[0]!.onended?.()
    expect((await pending).label).toBe('Merriam-Webster 美式真人录音 · 已自动保存')
    const audioRequests = fetcher.mock.calls.filter(([url]) => !String(url).includes('capabilities'))
    expect(audioRequests).toHaveLength(1)
    expect(new URL(String(audioRequests[0]![0]), 'http://localhost').searchParams.get('url')).toBe(mw.recordingUrl)
  })

  it.each(['denied', 'unreachable'])('keeps MW online-only when policy is %s', async policy => {
    const { fetcher, cache } = setup()
    const mw = { ...pronunciation, source: 'merriam-webster' as const, recordingUrl: 'https://media.merriam-webster.com/audio/prons/en/us/mp3/m/medita01.mp3' }
    fetcher.mockImplementation(async () => {
      if (policy === 'unreachable') throw new Error('offline')
      return Response.json({ merriamWebster: false })
    })
    vi.stubGlobal('Audio', class {
      src = ''; onended: (() => void) | null = null; onerror = null
      async play() { expect(this.src).toBe(mw.recordingUrl); queueMicrotask(() => this.onended?.()) }
      pause() {} removeAttribute() {} load() {}
    })
    await provider.prepare(mw)
    await provider.play('meditate', 1, mw)
    expect(Context.instances).toHaveLength(0)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(cache.put).not.toHaveBeenCalled()
  })
})
