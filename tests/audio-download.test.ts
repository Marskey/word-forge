import { describe, expect, it, vi } from 'vitest'
import { handleAudioDownload } from '../server/audio-download'
import { fetchRecording } from '../src/adapters/audio-cache'
import { maxAudioBytes } from '../src/domain/audio-cache'
import { audioCredit, commonsInfo, commonsMetadata, mp3, pronunciation } from './fixtures/audio'
vi.mock('../src/adapters/supabase', () => ({ getCloudClient: () => ({ auth: { getSession: async () => ({ data: { session: { access_token: 'test-user-token' } }, error: null }) } }) }))

const request = (params: Record<string, string> = {}) => new Request(`http://localhost/api/audio-download?${new URLSearchParams({ source: 'wiktionary', file: 'En-us-meditate.ogg', url: pronunciation.recordingUrl!, ...params })}`)
const fake = (info: unknown = commonsInfo, audio = () => new Response(mp3, { headers: { 'Content-Type': 'audio/mpeg' } })) => vi.fn<typeof fetch>(async input => new URL(String(input)).hostname === 'commons.wikimedia.org' ? Response.json(commonsMetadata(info)) : audio())

describe('licensed audio download proxy', () => {
  it('verifies file-specific license and exact MP3 derivative, preserves bytes and plain-text attribution', async () => {
    const fetcher = fake()
    const response = await handleAudioDownload(request(), {}, fetcher)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(mp3)
    expect(JSON.parse(decodeURIComponent(response.headers.get('x-wordforge-audio-credit')!))).toMatchObject(audioCredit)
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(fetcher.mock.calls[1]?.[1]).toMatchObject({ redirect: 'manual', credentials: 'omit' })
  })
  it('accepts MediaWiki canonical filename normalization from the exact requested title', async () => {
    const metadata = commonsMetadata()
    const fetcher = vi.fn<typeof fetch>(async input => new URL(String(input)).hostname === 'commons.wikimedia.org'
      ? Response.json({ query: { ...metadata.query, normalized: [{ from: 'File:en-us-meditate.ogg', to: 'File:En-us-meditate.ogg' }] } })
      : new Response(mp3, { headers: { 'Content-Type': 'audio/mpeg' } }))
    expect((await handleAudioDownload(request({ file: 'en-us-meditate.ogg' }), {}, fetcher)).status).toBe(200)
  })
  it('does not download when permission, attribution or the exact derivative cannot be verified', async () => {
    for (const info of [
      { ...commonsInfo, extmetadata: {} },
      { ...commonsInfo, extmetadata: { ...commonsInfo.extmetadata, Artist: { value: '' } } },
      { ...commonsInfo, extmetadata: { ...commonsInfo.extmetadata, LicenseUrl: { value: 'https://evil.example/license' } } },
      { ...commonsInfo, extmetadata: { ...commonsInfo.extmetadata, Restrictions: { value: 'restricted' } } },
      { ...commonsInfo, derivatives: [] },
    ]) {
      const fetcher = fake(info)
      expect((await handleAudioDownload(request(), {}, fetcher)).ok).toBe(false)
      expect(fetcher).toHaveBeenCalledTimes(1)
    }
  })
  it('rejects untrusted hosts, credentials, ports, redirects and mismatched file URLs', async () => {
    for (const url of ['https://evil.example/audio.mp3', 'http://upload.wikimedia.org/audio.mp3', 'https://user:secret@upload.wikimedia.org/audio.mp3', 'https://upload.wikimedia.org:444/audio.mp3', `${pronunciation.recordingUrl}?redirect=evil`]) {
      const fetcher = fake()
      expect((await handleAudioDownload(request({ url }), {}, fetcher)).status).toBe(400)
      expect(fetcher).not.toHaveBeenCalled()
    }
    const fetcher = fake(commonsInfo, () => new Response(null, { status: 302, headers: { Location: 'https://evil.example' } }))
    expect((await handleAudioDownload(request(), {}, fetcher)).status).toBe(502)
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it('bounds both declared and streamed size, and rejects HTML/empty responses', async () => {
    const audioResponses = [
      () => new Response(mp3, { headers: { 'Content-Type': 'audio/mpeg', 'Content-Length': String(maxAudioBytes + 1) } }),
      () => new Response(new Uint8Array(maxAudioBytes + 1), { headers: { 'Content-Type': 'audio/mpeg' } }),
      () => new Response('<html>not audio</html>', { headers: { 'Content-Type': 'text/html' } }),
      () => new Response(new Uint8Array(), { headers: { 'Content-Type': 'audio/mpeg' } }),
    ]
    for (const audio of audioResponses) expect((await handleAudioDownload(request(), {}, fake(commonsInfo, audio))).ok).toBe(false)
  })
  it('keeps MW downloads disabled until the server explicitly enables its offline license', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response(mp3, { headers: { 'Content-Type': 'audio/mpeg' } }))
    const mw = request({ source: 'merriam-webster', url: 'https://media.merriam-webster.com/audio/prons/en/us/mp3/m/medita01.mp3' })
    expect((await handleAudioDownload(mw, {}, fetcher)).status).toBe(403)
    expect(fetcher).not.toHaveBeenCalled()
    expect((await handleAudioDownload(mw, { MERRIAM_WEBSTER_AUDIO_CACHE_LICENSED: 'true' }, fetcher)).status).toBe(200)
    const capabilities = await handleAudioDownload(new Request('http://localhost/api/audio-download?capabilities=1'))
    expect(await capabilities.json()).toEqual({ merriamWebster: false })
  })
  it('reports upstream errors/cancellation without leaking private upstream details', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => { throw new Error('sensitive detail') })
    const response = await handleAudioDownload(request(), {}, fetcher)
    expect(response.status).toBe(502)
    expect(await response.text()).not.toContain('sensitive detail')
    const controller = new AbortController()
    controller.abort()
    const cancelled = vi.fn<typeof fetch>(async (_input, init) => { expect(init?.signal?.aborted).toBe(true); throw new DOMException('Aborted', 'AbortError') })
    expect((await handleAudioDownload(new Request(request(), { signal: controller.signal }), {}, cancelled)).status).toBe(502)
    expect((await handleAudioDownload(new Request(request(), { method: 'POST' }), {}, fetcher)).status).toBe(405)
  })
})

describe('audio download client', () => {
  it('uses the same-origin proxy, preserves binary data and required credit', async () => {
    const fetcher = vi.fn<typeof fetch>(async input => {
      expect(String(input)).toContain('/api/audio-download?')
      return new Response(mp3, { headers: { 'Content-Type': 'audio/mpeg', 'X-WordForge-Audio-Credit': encodeURIComponent(JSON.stringify(audioCredit)) } })
    })
    const result = await fetchRecording(pronunciation, undefined, fetcher)
    expect(result).toMatchObject({ url: pronunciation.recordingUrl, bytes: mp3.byteLength, credit: audioCredit })
    expect(new Uint8Array(result.data)).toEqual(mp3)
  })
  it('never persists missing-credit, invalid-audio, network-error or oversized responses', async () => {
    const headers = { 'Content-Type': 'audio/mpeg', 'X-WordForge-Audio-Credit': encodeURIComponent(JSON.stringify(audioCredit)) }
    for (const response of [
      () => new Response(mp3, { headers: { 'Content-Type': 'audio/mpeg' } }),
      () => new Response('not audio', { headers }),
      () => new Response(new Uint8Array(maxAudioBytes + 1), { headers }),
      () => Response.json({ error: '网络故障' }, { status: 502 }),
    ]) await expect(fetchRecording(pronunciation, undefined, vi.fn<typeof fetch>(async () => response()))).rejects.toThrow()
  })
})
