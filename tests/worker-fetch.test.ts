import { describe, expect, it, vi } from 'vitest'
import { remoteText, UpstreamHttpError } from '../server/http'
import { handlePronunciation } from '../server/pronunciation'
import { handleAudioDownload } from '../server/audio-download'
import { handleLearningContent } from '../server/learning-content'
import { requireAiUser } from '../server/ai-access'
import { commonsMetadata, mp3, pronunciation } from './fixtures/audio'

// Workers rejects redirect:error before sending a request. Node's fetch and
// ordinary provider mocks accept it, which previously hid all deployed failures.
function workerFetch(reply: typeof fetch) {
  return vi.fn<typeof fetch>(async (input, init) => {
    if (init?.redirect === 'error') throw new TypeError('Unsupported redirect mode: error')
    expect(init?.redirect).toBe('manual')
    return reply(input, init)
  })
}
const env = { DEEPSEEK_API_KEY: 'provider-secret', DEEPSEEK_MODEL: 'worker-regression', SUPABASE_URL: 'https://worker-test.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test', AI_ALLOWED_EMAILS: 'owner@example.com' }
const user = { id: '00000000-0000-4000-8000-000000000001', email: 'owner@example.com', role: 'authenticated', email_confirmed_at: '2026-11-07T00:00:00Z', is_anonymous: false }
const request = () => new Request('https://site.test/api/learning-content', { method: 'POST', headers: { Authorization: 'Bearer header.payload.signature' }, body: JSON.stringify({ lemma: 'worker', senses: [] }) })
const redirect = () => new Response(null, { status: 302, headers: { Location: 'https://untrusted.example/' } })

describe('Cloudflare-compatible upstream requests', () => {
  it('retrieves MW pronunciation using a supported redirect mode', async () => {
    const fetcher = workerFetch(async () => Response.json([{ meta: { id: 'meditate' }, hwi: { prs: [{ mw: 'ˈme-də-ˌtāt', sound: { audio: 'medita01' } }] } }]))
    const response = await handlePronunciation(new Request('https://site.test/api/pronunciation?word=meditate&source=merriam-webster'), { MERRIAM_WEBSTER_API_KEY: 'mw-secret' }, fetcher)
    expect(response.status).toBe(200)
    expect((await response.json()).choices[0].pronunciation.recordingUrl).toContain('medita01.mp3')
  })
  it('verifies Commons attribution and downloads its exact audio without following redirects', async () => {
    const fetcher = workerFetch(async input => new URL(String(input)).hostname === 'commons.wikimedia.org'
      ? Response.json(commonsMetadata()) : new Response(mp3, { headers: { 'Content-Type': 'audio/mpeg' } }))
    const params = new URLSearchParams({ source: 'wiktionary', file: 'En-us-meditate.ogg', url: pronunciation.recordingUrl! })
    const response = await handleAudioDownload(new Request(`https://site.test/api/audio-download?${params}`), {}, fetcher)
    expect(response.status).toBe(200)
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(mp3)
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it('verifies Supabase identity and generates AI content with both credentials sent only to their intended host', async () => {
    const fetcher = workerFetch(async (input, init) => {
      const authorization = new Headers(init?.headers).get('Authorization')
      if (String(input) === `${env.SUPABASE_URL}/auth/v1/user`) {
        expect(authorization).toBe('Bearer header.payload.signature'); return Response.json(user)
      }
      expect(String(input)).toBe('https://api.deepseek.com/chat/completions')
      expect(authorization).toBe('Bearer provider-secret')
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ senses: [{ id: 'worker', partOfSpeech: 'noun', definition: 'A person who works.', meaningZh: '工作者', exampleText: 'The worker is here.', exampleTranslation: '工作者在这里。', priority: 'core' }] }) } }] })
    })
    expect((await handleLearningContent(request(), env, fetcher)).status).toBe(200)
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it.each([301, 302, 303, 307, 308])('rejects dictionary redirect %s without requesting its destination', async status => {
    const fetcher = workerFetch(async () => new Response(null, { status, headers: { Location: 'https://untrusted.example/' } }))
    await expect(remoteText(new URL('https://www.dictionaryapi.com/?key=private'), fetcher, new AbortController().signal)).rejects.toEqual(new UpstreamHttpError(status))
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('fails closed if Supabase redirects instead of verifying the user', async () => {
    const fetcher = workerFetch(async () => redirect())
    await expect(requireAiUser(request(), env, fetcher)).rejects.toMatchObject({ status: 503 })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('does not retry or follow a redirected AI request', async () => {
    const fetcher = workerFetch(async input => String(input).startsWith(env.SUPABASE_URL) ? Response.json(user) : redirect())
    const response = await handleLearningContent(new Request(request(), { body: JSON.stringify({ lemma: 'redirected', senses: [] }) }), env, fetcher)
    expect(response.status).toBe(502)
    expect(await response.text()).not.toMatch(/provider-secret|untrusted/)
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
})
