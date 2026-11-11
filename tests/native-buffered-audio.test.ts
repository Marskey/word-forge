import { afterEach, expect, it, vi } from 'vitest'
import { BufferedAudioPlayer } from '../src/adapters/buffered-audio'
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
