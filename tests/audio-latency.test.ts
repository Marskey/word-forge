import { afterEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { PronunciationAudioProvider } from '../src/adapters/audio'
import { useAudioCache } from '../src/stores/audio-cache'
import { handleApi } from '../server/api'
import { mp3, pronunciation } from './fixtures/audio'
import { mwPronunciation } from './fixtures/backup'

vi.mock('../src/adapters/supabase', () => ({ getCloudClient: () => ({ auth: { getSession: async () => ({ data: { session: { access_token: 'header.payload.signature' } }, error: null }) } }) }))
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })
const env = { SUPABASE_URL: 'https://audio-latency.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test' }
const user = { id: 'audio-user', role: 'authenticated', email: 'owner@example.com', email_confirmed_at: '2026-11-08T00:00:00Z' }
const url = `https://site.test/api/audio-download?${new URLSearchParams({ source: 'merriam-webster', url: mwPronunciation.recordingUrl!, playback: '1' })}`

it('prepares MW audio entirely from local storage without a capability request', async () => {
  vi.stubGlobal('AudioContext', class {})
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ merriamWebster: false })); vi.stubGlobal('fetch', fetcher)
  const provider = new PronunciationAudioProvider({ available: () => true, stop() {}, play: async () => undefined }, { get: async () => undefined })
  try { await provider.prepare({ ...pronunciation, ...mwPronunciation }); expect(fetcher).not.toHaveBeenCalled() }
  finally { provider.clearPrepared() }
})

it.each([false, true])('serves authenticated MW playback with explicit persistence permission (%s)', async licensed => {
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    if (new URL(String(input)).hostname === 'audio-latency.supabase.co') {
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer header.payload.signature')
      return Response.json(user)
    }
    expect(String(input)).toBe(mwPronunciation.recordingUrl)
    expect(new Headers(init?.headers).get('Authorization')).toBeNull()
    expect(init?.redirect).toBe('manual')
    return new Response(mp3, { headers: { 'Content-Type': 'audio/mpeg' } })
  })
  const configured = { ...env, MERRIAM_WEBSTER_AUDIO_CACHE_LICENSED: String(licensed) }
  const request = new Request(url, { headers: { Authorization: 'Bearer header.payload.signature' } })
  const response = await handleApi(request, configured, fetcher)
  expect(response.status).toBe(200)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(response.headers.get('X-WordForge-Audio-Cache')).toBe(licensed ? '1' : '0')
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(mp3)
  expect(fetcher).toHaveBeenCalledTimes(2)
  const download = new URL(url); download.searchParams.delete('playback')
  expect((await handleApi(new Request(download, { headers: request.headers }), configured, fetcher)).status).toBe(licensed ? 200 : 403)
})

it.each([false, true])('rejects anonymous or revoked playback before requesting audio (revoked: %s)', async revoked => {
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ message: 'expired' }, { status: 401 }))
  const response = await handleApi(new Request(url, { headers: revoked ? { Authorization: 'Bearer header.payload.signature' } : {} }), env, fetcher)
  expect(response.status).toBe(401)
  expect(fetcher).toHaveBeenCalledTimes(revoked ? 1 : 0)
})

it('authenticates the separate offline-download capability check', async () => {
  setActivePinia(createPinia())
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ merriamWebster: true })); vi.stubGlobal('fetch', fetcher)
  const store = useAudioCache()
  await store.refreshPolicy()
  expect(store.merriamWebster).toBe(true)
  expect(new Headers(fetcher.mock.calls[0]![1]?.headers).get('Authorization')).toBe('Bearer header.payload.signature')
})

it('rejects unsafe MW playback destinations before making an audio request', async () => {
  for (const target of ['http://media.merriam-webster.com/audio.mp3', 'https://untrusted.example/audio.mp3', 'https://media.merriam-webster.com/private.mp3',
    'https://user:secret@media.merriam-webster.com/audio.mp3', 'https://media.merriam-webster.com:444/audio.mp3', `${mwPronunciation.recordingUrl}?redirect=elsewhere`]) {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json(user))
    const request = new URL(url); request.searchParams.set('url', target)
    expect((await handleApi(new Request(request, { headers: { Authorization: 'Bearer header.payload.signature' } }), env, fetcher)).status).toBe(400)
    expect(fetcher).toHaveBeenCalledTimes(1)
  }
})

it('rejects redirected MW playback without forwarding credentials or following the destination', async () => {
  const fetcher = vi.fn<typeof fetch>(async input => new URL(String(input)).hostname === 'audio-latency.supabase.co'
    ? Response.json(user) : new Response(null, { status: 302, headers: { Location: 'https://untrusted.example/audio.mp3' } }))
  const response = await handleApi(new Request(url, { headers: { Authorization: 'Bearer header.payload.signature' } }), env, fetcher)
  expect(response.status).toBe(502)
  expect(fetcher).toHaveBeenCalledTimes(2)
  expect(await response.text()).not.toContain('untrusted')
})
