import { afterEach, describe, expect, it, vi } from 'vitest'
import { preferredAudioInfo, PronunciationAudioProvider } from '../src/adapters/audio'
import { lookupFixture } from './fixtures/dictionary'
import { preferences } from '../src/stores/preferences'
import { audioCredit, mp3 } from './fixtures/audio'

class Recording {
  static instances: Recording[] = []
  static fail = false
  src = ''
  preload = ''
  playbackRate = 1
  onended: (() => void) | null = null
  onerror: (() => void) | null = null
  pause = vi.fn()
  load = vi.fn()
  removeAttribute = vi.fn()
  constructor() { Recording.instances.push(this) }
  play = vi.fn(async () => { if (Recording.fail) throw new Error('network unavailable') })
}

function directProvider(...args: [ConstructorParameters<typeof PronunciationAudioProvider>[0], ConstructorParameters<typeof PronunciationAudioProvider>[1]?]) {
  return new PronunciationAudioProvider(args[0], args[1], { available: () => false, play: vi.fn() })
}

afterEach(() => { vi.unstubAllGlobals(); Recording.instances = []; Recording.fail = false; preferences.value.audioMode = 'prefer-recording' })

function setup() {
  vi.stubGlobal('Audio', Recording)
  const speech = { available: vi.fn(() => true), stop: vi.fn(), play: vi.fn(async () => undefined) }
  const provider = directProvider(speech)
  const pronunciation = lookupFixture.entries[0]!.enrichment.pronunciation!
  return { provider, speech, pronunciation }
}

describe('dictionary recording before TTS', () => {
  it('explains unpaired dictionary pronunciations and an explicit system-speech preference before playback', () => {
    const { pronunciation } = setup()
    expect(preferredAudioInfo({ ...pronunciation, dialect: 'unspecified', recordingUrl: undefined })).toMatchObject({ source: 'tts', warning: expect.stringContaining('没有可确认的配套美式录音') })
    preferences.value.audioMode = 'tts'
    expect(preferredAudioInfo(pronunciation)).toMatchObject({ source: 'tts', warning: expect.stringContaining('仅系统合成语音') })
  })
  it('prepares saved bytes before the click, plays a Blob URL offline and retains its paired source', async () => {
    const { speech, pronunciation } = setup()
    const cache = { get: vi.fn(async () => ({ url: pronunciation.recordingUrl!, source: 'wiktionary' as const, credit: audioCredit, bytes: mp3.byteLength, data: mp3.slice().buffer, savedAt: new Date().toISOString() })) }
    const provider = directProvider(speech, cache)
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    await provider.prepare(pronunciation)
    const pending = provider.play('meditate', 0.7, pronunciation)
    expect(Recording.instances[0]?.src).toMatch(/^blob:/)
    expect(Recording.instances[0]?.playbackRate).toBe(0.7)
    Recording.instances[0]?.onended?.()
    expect((await pending).label).toBe('Wiktionary 美式真人录音 · 本地离线')
    expect(speech.play).not.toHaveBeenCalled()
    provider.clearPrepared()
    expect(revoke).toHaveBeenCalledTimes(1)
    revoke.mockRestore()
  })
  it('does not use an old cached variant for a different recording URL', async () => {
    const { speech, pronunciation } = setup()
    const cache = { get: vi.fn(async () => ({ url: pronunciation.recordingUrl!, source: 'wiktionary' as const, credit: audioCredit, bytes: mp3.byteLength, data: mp3.slice().buffer, savedAt: new Date().toISOString() })) }
    const provider = directProvider(speech, cache)
    await provider.prepare(pronunciation)
    const next = { ...pronunciation, recordingUrl: 'https://upload.wikimedia.org/wikipedia/commons/other.mp3' }
    const pending = provider.play('meditate', 1, next)
    expect(Recording.instances[0]?.src).toBe(next.recordingUrl)
    Recording.instances[0]?.onended?.()
    await pending
    provider.clearPrepared()
  })
  it('ignores a late cache read after clearing and keeps online playback usable on a storage failure', async () => {
    const { speech, pronunciation } = setup()
    let release = () => {}
    const gate = new Promise<void>(resolve => { release = resolve })
    const cache = { get: vi.fn(async () => { await gate; return { url: pronunciation.recordingUrl!, source: 'wiktionary' as const, credit: audioCredit, bytes: mp3.byteLength, data: mp3.slice().buffer, savedAt: new Date().toISOString() } }) }
    const provider = directProvider(speech, cache)
    const preparation = provider.prepare(pronunciation)
    provider.clearPrepared()
    release()
    await preparation
    const pending = provider.play('meditate', 1, pronunciation)
    expect(Recording.instances[0]?.src).toBe(pronunciation.recordingUrl)
    Recording.instances[0]?.onended?.()
    await pending
    cache.get.mockRejectedValueOnce(new Error('storage unavailable'))
    await expect(provider.prepare(pronunciation)).resolves.toBeUndefined()
  })
  it('honors recording-only mode on a failed or absent recording', async () => {
    const { provider, speech, pronunciation } = setup()
    preferences.value.audioMode = 'recording-only'
    Recording.fail = true
    await expect(provider.play('meditate', 1, pronunciation)).rejects.toThrow('关闭合成语音')
    await expect(provider.play('meditate')).rejects.toThrow('没有可用')
    expect(provider.available()).toBe(false)
    expect(speech.play).not.toHaveBeenCalled()
  })
  it('honors explicit system speech mode without loading dictionary audio', async () => {
    const { provider, speech, pronunciation } = setup()
    preferences.value.audioMode = 'tts'
    expect((await provider.play('meditate', 1, pronunciation)).source).toBe('tts')
    expect(Recording.instances).toHaveLength(0)
    expect(speech.play).toHaveBeenCalledWith('meditate', 1)
  })
  it('uses the paired US recording, honors speed and never synthesizes when recording succeeds', async () => {
    const { provider, speech, pronunciation } = setup()
    const changed = vi.fn()
    const result = provider.play('meditate', 0.7, pronunciation, changed)
    const recording = Recording.instances[0]!
    expect(recording.src).toBe(pronunciation.recordingUrl)
    expect(recording.playbackRate).toBe(0.7)
    expect(changed).toHaveBeenCalledWith({ source: 'recording', label: 'Wiktionary 美式真人录音' })
    recording.onended?.()
    expect((await result).source).toBe('recording')
    expect(speech.play).not.toHaveBeenCalled()
  })
  it('announces fallback immediately and identifies TTS as a different source', async () => {
    const { provider, speech, pronunciation } = setup()
    Recording.fail = true
    const changed = vi.fn()
    const result = await provider.play('meditate', 1, pronunciation, changed)
    expect(result).toMatchObject({ source: 'tts', warning: expect.stringContaining('不是此合成语音的配套标注') })
    expect(changed.mock.calls.map(call => call[0].source)).toEqual(['recording', 'tts'])
    expect(speech.play).toHaveBeenCalledWith('meditate', 1)
  })
  it('stops recording without accidentally starting fallback TTS', async () => {
    const { provider, speech, pronunciation } = setup()
    const pending = provider.play('meditate', 1, pronunciation)
    const rejected = expect(pending).rejects.toThrow('停止')
    const recording = Recording.instances[0]!
    provider.stop()
    await rejected
    expect(recording.pause).toHaveBeenCalled()
    expect(speech.play).not.toHaveBeenCalled()
  })
  it('does not play an untrusted URL, and preserves normal TTS for existing manual words', async () => {
    const { provider, speech, pronunciation } = setup()
    const result = await provider.play('meditate', 1, { ...pronunciation, recordingUrl: 'https://evil.example/voice.mp3' })
    expect(result.source).toBe('tts')
    expect(Recording.instances).toHaveLength(0)
    expect(speech.play).toHaveBeenCalledWith('meditate', 1)
  })
  it('reports failure if neither recording nor speech can play', async () => {
    const { provider, speech, pronunciation } = setup()
    Recording.fail = true
    speech.available.mockReturnValue(false)
    await expect(provider.play('meditate', 1, pronunciation)).rejects.toThrow('系统语音也不可用')
  })
})
