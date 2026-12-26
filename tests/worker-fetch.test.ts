import { describe, expect, it, vi } from 'vitest'
import { remoteText, UpstreamHttpError } from '../server/http'
import { handlePronunciation } from '../server/pronunciation'
import { requireAccount } from '../server/account-access'

// Workers rejects redirect:error before sending a request. Node's fetch and
// ordinary provider mocks accept it, which previously hid all deployed failures.
function workerFetch(reply: typeof fetch) {
  return vi.fn<typeof fetch>(async (input, init) => {
    if (init?.redirect === 'error') throw new TypeError('Unsupported redirect mode: error')
    expect(init?.redirect).toBe('manual')
    return reply(input, init)
  })
}
const env = { SUPABASE_URL: 'https://worker-test.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test' }
const request = () => new Request('https://site.test/api/dictionary', { headers: { Authorization: 'Bearer header.payload.signature' } })
const redirect = () => new Response(null, { status: 302, headers: { Location: 'https://untrusted.example/' } })

describe('Cloudflare-compatible upstream requests', () => {
  it('retrieves MW pronunciation using a supported redirect mode', async () => {
    const fetcher = workerFetch(async () => Response.json([{ meta: { id: 'meditate' }, hwi: { prs: [{ mw: 'ˈme-də-ˌtāt', sound: { audio: 'medita01' } }] } }]))
    const response = await handlePronunciation(new Request('https://site.test/api/pronunciation?word=meditate&source=merriam-webster'), { MERRIAM_WEBSTER_API_KEY: 'mw-secret' }, fetcher)
    expect(response.status).toBe(200)
    expect((await response.json()).choices[0].pronunciation.recordingUrl).toContain('medita01.mp3')
  })
  it.each([301, 302, 303, 307, 308])('rejects dictionary redirect %s without requesting its destination', async status => {
    const fetcher = workerFetch(async () => new Response(null, { status, headers: { Location: 'https://untrusted.example/' } }))
    await expect(remoteText(new URL('https://www.dictionaryapi.com/?key=private'), fetcher, new AbortController().signal)).rejects.toEqual(new UpstreamHttpError(status))
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('fails closed if Supabase redirects instead of verifying the user', async () => {
    const fetcher = workerFetch(async () => redirect())
    await expect(requireAccount(request(), env, fetcher)).rejects.toMatchObject({ status: 503 })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
})
