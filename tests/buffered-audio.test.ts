import { afterEach, expect, it, vi } from 'vitest'
import { PronunciationAudioProvider } from '../src/adapters/audio'
import { mp3, pronunciation } from './fixtures/audio'
import { mwPronunciation } from './fixtures/backup'

afterEach(() => vi.unstubAllGlobals())

it.each([pronunciation, mwPronunciation])('lets the browser handle repeated $source requests without account headers', async value => {
  const fetcher = vi.fn<typeof fetch>(async () => new Response(mp3))
  vi.stubGlobal('fetch', fetcher)
  const player = new PronunciationAudioProvider(undefined, {
    available: () => true,
    async play(load) { expect(new Uint8Array(await load())).toEqual(mp3) },
  })
  for (let n = 0; n < 2; n++) expect((await player.play('meditate', 1, value)).source).toBe('recording')
  expect(fetcher).toHaveBeenCalledTimes(2)
  for (const [url, init] of fetcher.mock.calls) {
    expect(url).toBe(value.recordingUrl)
    expect(init?.cache).toBeUndefined()
    expect(init?.headers).toBeUndefined()
    expect(init?.credentials).toBe('omit')
  }
})

it('cancels an in-flight request without starting speech or another recording', async () => {
  const speech = { available: () => true, play: vi.fn(), stop: vi.fn() }
  const player = new PronunciationAudioProvider(speech, {
    available: () => true,
    play: async (_load, _rate, signal) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason))
    }),
  })
  const pending = player.play('meditate', 1, pronunciation)
  player.stop()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  expect(speech.play).not.toHaveBeenCalled()
})
