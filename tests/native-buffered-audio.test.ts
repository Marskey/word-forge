import { afterEach, expect, it, vi } from 'vitest'
import { BufferedAudioPlayer } from '../src/adapters/buffered-audio'
import { prepareRecordingPlayback } from '../src/adapters/recording-playback'
import { mp3 } from './fixtures/audio'

class NativeAudio {
  static instances: NativeAudio[] = []
  src = ''; preload = ''; playbackRate = 1
  onended: (() => void) | null = null
  onerror: (() => void) | null = null
  pause = vi.fn()
  removeAttribute = vi.fn()
  load = vi.fn()
  play = vi.fn<() => Promise<void>>(async () => undefined)
  constructor() { NativeAudio.instances.push(this) }
}
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); NativeAudio.instances = [] })

it('unlocks native audio in the click, switches the same element to the fetched MP3, and waits for its end', async () => {
  vi.stubGlobal('Audio', NativeAudio)
  const webAudio = vi.fn(function() { throw new Error('Web Audio is silent on the affected Safari') })
  vi.stubGlobal('AudioContext', webAudio)
  let release = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  const load = vi.fn(async () => { await gate; return mp3.slice().buffer })
  const started = vi.fn()
  const player = new BufferedAudioPlayer()
  const pending = player.play(load, 0.7, new AbortController().signal, started)
  void pending.catch(() => undefined)
  const element = NativeAudio.instances[0]
  expect(element).toBeDefined()
  expect(element!.src).toMatch(/^data:audio\/wav/)
  expect(element!.play).toHaveBeenCalledTimes(1)
  expect(element!.play.mock.invocationCallOrder[0]).toBeLessThan(load.mock.invocationCallOrder[0]!)
  expect(webAudio).not.toHaveBeenCalled()
  element!.onended?.() // The activation clip must not finish the recording.
  expect(started).not.toHaveBeenCalled()
  release()
  await vi.waitFor(() => expect(started).toHaveBeenCalledTimes(1))
  expect(NativeAudio.instances).toHaveLength(1)
  expect(element!.src).toMatch(/^blob:/)
  expect(element!.playbackRate).toBe(0.7)
  expect(new Uint8Array(await (await fetch(element!.src)).arrayBuffer())).toEqual(mp3)
  element!.onended?.()
  await pending
  expect(element!.pause).toHaveBeenCalled()
})

it('cancels a delayed response without starting it or leaving the activation clip playing', async () => {
  vi.stubGlobal('Audio', NativeAudio)
  let release = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  const controller = new AbortController()
  const started = vi.fn()
  const pending = new BufferedAudioPlayer().play(async () => { await gate; return mp3.slice().buffer }, 1, controller.signal, started)
  const stopped = expect(pending).rejects.toThrow('停止')
  controller.abort()
  await stopped
  release()
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(started).not.toHaveBeenCalled()
  expect(NativeAudio.instances[0]!.pause).toHaveBeenCalled()
  expect(NativeAudio.instances[0]!.play).toHaveBeenCalledTimes(1)
})

it('protects the first phoneme with silence in the same native clip and retains every decoded sample', async () => {
  vi.stubGlobal('Audio', NativeAudio)
  const channels = [new Float32Array([0.75, -0.5, 0.25]), new Float32Array([-0.25, 0.5, -0.75])]
  const original = mp3.slice().buffer
  const decode = vi.fn(async (data: ArrayBuffer) => {
    // Browser decoders can detach the input. Playback must not detach the MP3
    // that will be saved or exported.
    structuredClone(data, { transfer: [data] })
    return { sampleRate: 44100, length: 3, numberOfChannels: 2, getChannelData: (channel: number) => channels[channel]! }
  })
  vi.stubGlobal('OfflineAudioContext', class { decodeAudioData = decode })
  const started = vi.fn()
  const pending = new BufferedAudioPlayer().play(async () => original, 1, new AbortController().signal, started)
  await vi.waitFor(() => expect(started).toHaveBeenCalledTimes(1))
  const element = NativeAudio.instances[0]!
  try {
    const response = await fetch(element.src)
    expect(response.headers.get('content-type')).toBe('audio/wav')
    const data = await response.arrayBuffer()
    const wav = new DataView(data)
    expect(wav.getUint16(22, true)).toBe(2)
    expect(wav.getUint32(24, true)).toBe(44100)
    const leadFrames = Math.round(0.3 * 44100)
    expect(wav.getUint32(40, true)).toBe((leadFrames + 3) * 4)
    expect(new Uint8Array(data, 44, leadFrames * 4).every(value => value === 0)).toBe(true)
    for (let frame = 0; frame < 3; frame++) for (let channel = 0; channel < 2; channel++) {
      expect(wav.getInt16(44 + ((leadFrames + frame) * 2 + channel) * 2, true) / 32768).toBeCloseTo(channels[channel]![frame]!, 4)
    }
    expect(new Uint8Array(original)).toEqual(mp3)
  } finally { element.onended?.(); await pending }
})

it('keeps native MP3 playback available if offline decoding fails', async () => {
  vi.stubGlobal('OfflineAudioContext', class { async decodeAudioData() { throw new Error('Unsupported decoder') } })
  const playback = await prepareRecordingPlayback(mp3.slice().buffer)
  expect(playback.type).toBe('audio/mpeg')
  expect(new Uint8Array(await playback.arrayBuffer())).toEqual(mp3)
})

it.each([0, 650, 1000])('uses the selected %i ms buffer without dropping the initial sample', async leadInMs => {
  vi.stubGlobal('OfflineAudioContext', class {
    async decodeAudioData() {
      return { sampleRate: 44100, length: 1, numberOfChannels: 1, getChannelData: () => new Float32Array([0.5]) }
    }
  })
  const playback = await prepareRecordingPlayback(mp3.slice().buffer, leadInMs)
  const wav = new DataView(await playback.arrayBuffer())
  const leadingFrames = Math.round(leadInMs * 44100 / 1000)
  expect(wav.getUint32(40, true)).toBe((leadingFrames + 1) * 2)
  expect(wav.getInt16(44 + leadingFrames * 2, true)).toBe(16384)
})

it('does not create a playback URL or start audio after cancellation during decoding', async () => {
  vi.stubGlobal('Audio', NativeAudio)
  let release = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  const decode = vi.fn(async () => { await gate; throw new Error('Decode canceled') })
  vi.stubGlobal('OfflineAudioContext', class { decodeAudioData = decode })
  const createUrl = vi.spyOn(URL, 'createObjectURL')
  const controller = new AbortController()
  const started = vi.fn()
  const pending = new BufferedAudioPlayer().play(async () => mp3.slice().buffer, 1, controller.signal, started)
  const stopped = expect(pending).rejects.toThrow('停止')
  await vi.waitFor(() => expect(decode).toHaveBeenCalledTimes(1))
  controller.abort()
  await stopped
  release()
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(createUrl).not.toHaveBeenCalled()
  expect(started).not.toHaveBeenCalled()
  expect(NativeAudio.instances[0]!.play).toHaveBeenCalledTimes(1)
})

it('bounds a stalled browser activation and releases the media element without reporting playback', async () => {
  vi.useFakeTimers()
  try {
    vi.stubGlobal('Audio', class extends NativeAudio {
      play = vi.fn(() => new Promise<void>(() => {}))
    })
    const started = vi.fn()
    const pending = new BufferedAudioPlayer().play(async () => mp3.slice().buffer, 1, new AbortController().signal, started)
    const failure = expect(pending).rejects.toThrow('浏览器未能启动音频')
    await vi.advanceTimersByTimeAsync(4001)
    await failure
    expect(started).not.toHaveBeenCalled()
    expect(NativeAudio.instances[0]!.pause).toHaveBeenCalledTimes(1)
    expect(NativeAudio.instances[0]!.removeAttribute).toHaveBeenCalledWith('src')
  } finally { vi.useRealTimers() }
})
