import { afterEach, describe, expect, it, vi } from 'vitest'
import { preferredAudioInfo, PronunciationAudioProvider } from '../src/adapters/audio'
import { lookupFixture } from './fixtures/dictionary'
import { preferences } from '../src/stores/preferences'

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

afterEach(() => { vi.unstubAllGlobals(); Recording.instances = []; Recording.fail = false; preferences.value.audioMode = 'prefer-recording' })

function setup() {
  vi.stubGlobal('Audio', Recording)
  const speech = { available: vi.fn(() => true), stop: vi.fn(), play: vi.fn(async () => undefined) }
  const provider = new PronunciationAudioProvider(speech, { available: () => false, play: vi.fn() })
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
