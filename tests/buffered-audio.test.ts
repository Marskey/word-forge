import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PronunciationAudioProvider } from '../src/adapters/audio'
import { audioCacheEvents, audioCacheRepository, setAudioCacheScope } from '../src/adapters/audio-cache'
import { preferences } from '../src/stores/preferences'
import { audioCredit, mp3, pronunciation } from './fixtures/audio'
import type { CachedAudio } from '../src/domain/audio-cache'

class Recording {
  static instances: Recording[] = []
  src = ''; preload = ''; playbackRate = 1
  onended: (() => void) | null = null
  onerror: (() => void) | null = null
  pause = vi.fn()
  load = vi.fn()
  removeAttribute = vi.fn()
  play = vi.fn(async () => undefined)
  constructor() { Recording.instances.push(this) }
}

const response = (cacheAllowed?: boolean) => new Response(mp3, { headers: { 'Content-Type': 'audio/mpeg', 'X-WordForge-Audio-Credit': encodeURIComponent(JSON.stringify(audioCredit)),
  ...(cacheAllowed === undefined ? {} : { 'X-WordForge-Audio-Cache': cacheAllowed ? '1' : '0' }) } })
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
beforeEach(() => { vi.stubGlobal('Audio', Recording); preferences.value.audioMode = 'prefer-recording' })
afterEach(() => { provider?.clearPrepared(); vi.unstubAllGlobals(); vi.restoreAllMocks(); Recording.instances = [] })

describe('one recording response for playback and automatic persistence', () => {
  it('activates native audio synchronously and waits for a delayed recording before saving or resolving', async () => {
    const { fetcher, cache, speech } = setup()
    let release = () => {}
    const gate = new Promise<void>(resolve => { release = resolve })
    fetcher.mockImplementation(async () => { await gate; return response() })
    const pending = provider.play('meditate', 0.7, pronunciation)
    const settled = vi.fn()
    void pending.then(settled, settled)
    const player = Recording.instances[0]!
    expect(player.src).toMatch(/^data:audio\/wav/)
    expect(player.play).toHaveBeenCalledTimes(1)
    player.onended?.()
    expect(cache.put).not.toHaveBeenCalled()
    expect(settled).not.toHaveBeenCalled()
    release()
    await vi.waitFor(() => expect(cache.put).toHaveBeenCalledTimes(1))
    expect(player.play.mock.invocationCallOrder[0]).toBeLessThan(fetcher.mock.invocationCallOrder[0]!)
    expect(player.src).toMatch(/^blob:/)
    expect(player.playbackRate).toBe(0.7)
    expect(player.play).toHaveBeenCalledTimes(2)
    expect(Recording.instances).toHaveLength(1)
    expect(settled).not.toHaveBeenCalled()
    player.onended?.()
    await pending
    expect(speech.play).not.toHaveBeenCalled()
  })

  it('resolves the current account audio cache after the provider has already been created', async () => {
    const provider = new PronunciationAudioProvider({ available: () => true, stop() {}, play: async () => undefined })
    try {
      await setAudioCacheScope('audio-account-one')
      const first = vi.spyOn(audioCacheRepository, 'get').mockResolvedValue(undefined)
      await provider.prepare(pronunciation)
      await setAudioCacheScope('audio-account-two'); provider.clearPrepared()
      const second = vi.spyOn(audioCacheRepository, 'get').mockResolvedValue(undefined)
      await provider.prepare(pronunciation)
      expect(first).toHaveBeenCalledTimes(1)
      expect(second).toHaveBeenCalledTimes(1)
    } finally { provider.clearPrepared(); await setAudioCacheScope() }
  })
  it('unlocks synchronously, requests once, saves the original bytes and replays locally without another request', async () => {
    const { fetcher, cache, speech } = setup()
    const saved = vi.fn()
    audioCacheEvents.addEventListener('saved', saved)
    try {
      await provider.prepare(pronunciation)
      expect(fetcher).not.toHaveBeenCalled() // Merely viewing a word does not fetch audio.
      const changed = vi.fn()
      const pending = provider.play('meditate', 0.7, pronunciation, changed)
      const player = Recording.instances[0]!
      expect(player.play).toHaveBeenCalledTimes(1)
      await vi.waitFor(() => expect(cache.put).toHaveBeenCalledTimes(1))
      expect(player.play.mock.invocationCallOrder[0]).toBeLessThan(fetcher.mock.invocationCallOrder[0]!)
      expect(player.play).toHaveBeenCalledTimes(2)
      expect(player.playbackRate).toBe(0.7)
      player.onended?.()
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
    const player = Recording.instances[0]!
    expect(player.play).toHaveBeenCalledTimes(2)
    player.onended?.()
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
    const player = Recording.instances[0]!
    expect(player.play).toHaveBeenCalledTimes(1)
    expect(player.pause).toHaveBeenCalledTimes(1)
    expect(player.removeAttribute).toHaveBeenCalledWith('src')
    expect(speech.play).not.toHaveBeenCalled()
  })

  it('stops the native recording and never synthesizes after cancellation during playback', async () => {
    const { speech } = setup()
    await provider.prepare(pronunciation)
    const pending = provider.play('meditate', 1, pronunciation)
    const rejected = expect(pending).rejects.toThrow('停止')
    await vi.waitFor(() => expect(Recording.instances[0]?.play).toHaveBeenCalledTimes(2))
    const player = Recording.instances[0]!
    provider.stop()
    await rejected
    expect(player.pause).toHaveBeenCalled()
    expect(player.removeAttribute).toHaveBeenCalledWith('src')
    expect(speech.play).not.toHaveBeenCalled()
  })

  it('falls back to the same online recording if the cache proxy fails, without saving or synthesizing', async () => {
    const { fetcher, cache, speech } = setup()
    fetcher.mockResolvedValue(Response.json({ error: '许可暂时无法核验' }, { status: 502 }))
    vi.stubGlobal('Audio', class {
      src = ''; onended: (() => void) | null = null; onerror = null
      async play() { if (this.src.startsWith('data:')) return; expect(this.src).toBe(pronunciation.recordingUrl); queueMicrotask(() => this.onended?.()) }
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

  it('automatically saves MW only when the playback response permits persistence', async () => {
    const { fetcher, cache } = setup()
    const mw = { ...pronunciation, source: 'merriam-webster' as const, recordingUrl: 'https://media.merriam-webster.com/audio/prons/en/us/mp3/m/medita01.mp3' }
    fetcher.mockImplementation(async () => response(true))
    await provider.prepare(mw)
    expect(fetcher).not.toHaveBeenCalled()
    const pending = provider.play('meditate', 1, mw)
    await vi.waitFor(() => expect(cache.put).toHaveBeenCalled())
    Recording.instances[0]!.onended?.()
    expect((await pending).label).toBe('Merriam-Webster 美式真人录音 · 已自动保存')
    const audioRequests = fetcher.mock.calls.filter(([url]) => !String(url).includes('capabilities'))
    expect(audioRequests).toHaveLength(1)
    expect(new URL(String(audioRequests[0]![0]), 'http://localhost').searchParams.get('url')).toBe(mw.recordingUrl)
    expect(new URL(String(audioRequests[0]![0]), 'http://localhost').searchParams.get('playback')).toBe('1')
  })

  it.each([false, undefined])('replays MW from memory without persistence when permission is %s', async allowed => {
    const { fetcher, cache, speech } = setup()
    const mw = { ...pronunciation, source: 'merriam-webster' as const, recordingUrl: 'https://media.merriam-webster.com/audio/prons/en/us/mp3/m/medita01.mp3' }
    fetcher.mockImplementation(async () => response(allowed))
    await provider.prepare(mw)
    const pending = provider.play('meditate', 1, mw)
    await vi.waitFor(() => expect(Recording.instances[0]?.play).toHaveBeenCalledTimes(2))
    Recording.instances[0]!.onended?.()
    expect((await pending).label).toContain('已缓冲')
    vi.stubGlobal('Audio', class {
      src = ''; onended: (() => void) | null = null; onerror = null
      async play() { expect(this.src).toMatch(/^blob:/); queueMicrotask(() => this.onended?.()) }
      pause() {} removeAttribute() {} load() {}
    })
    expect((await provider.play('meditate', 1, mw)).label).toContain('已缓冲')
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(cache.put).not.toHaveBeenCalled()
    expect(speech.play).not.toHaveBeenCalled()
  })

  it('does not fall back to direct audio or speech after server authentication rejects playback', async () => {
    const { fetcher, cache, speech } = setup()
    fetcher.mockResolvedValue(Response.json({ code: 'auth-required', error: '登录已失效' }, { status: 401 }))
    const mw = { ...pronunciation, source: 'merriam-webster' as const, recordingUrl: 'https://media.merriam-webster.com/audio/prons/en/us/mp3/m/medita01.mp3' }
    await provider.prepare(mw)
    await expect(provider.play('meditate', 1, mw)).rejects.toThrow('登录已失效')
    expect(Recording.instances).toHaveLength(1)
    expect(Recording.instances[0]!.play).toHaveBeenCalledTimes(1)
    expect(cache.put).not.toHaveBeenCalled()
    expect(speech.play).not.toHaveBeenCalled()
  })

  it('limits a stalled direct recording load before falling back to speech', async () => {
    vi.useFakeTimers()
    try {
      const { speech } = setup()
      vi.stubGlobal('Audio', class {
        src = ''; onended = null; onerror = null
        play() { return new Promise<void>(() => {}) }
        pause() {} removeAttribute() {} load() {}
      })
      const pending = provider.play('meditate', 1, { ...pronunciation, recordingSourceUrl: undefined })
      await vi.advanceTimersByTimeAsync(8001)
      expect((await pending).source).toBe('tts')
      expect(speech.play).toHaveBeenCalledTimes(1)
    } finally { vi.useRealTimers() }
  })
})

vi.mock('../src/adapters/supabase', () => ({ getCloudClient: () => ({ auth: { getSession: async () => ({ data: { session: { access_token: 'test-user-token' } }, error: null }) } }) }))
