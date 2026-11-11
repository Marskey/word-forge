import { afterEach, describe, expect, it, vi } from 'vitest'
import { handleApi } from '../server/api'
import { onRequest as dictionary } from '../functions/api/dictionary'
import { onRequest as pronunciation } from '../functions/api/pronunciation'
import { onRequest as audio } from '../functions/api/audio-download'
import { onRequest as ai } from '../functions/api/learning-content'
import { accountFetch } from '../src/adapters/api'

const state = vi.hoisted(() => ({ token: 'header.payload.signature', expired: false }))
vi.mock('../src/adapters/supabase', () => ({ getCloudClient: () => ({ auth: { getSession: async () => ({ data: { session: state.token ? { access_token: state.token } : null }, error: state.expired ? new Error('expired') : null }) } }) }))
afterEach(() => { vi.unstubAllGlobals(); state.token = 'header.payload.signature'; state.expired = false })
const env = { SUPABASE_URL: 'https://api-access.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test', AI_ALLOWED_EMAILS: 'owner@example.com', DEEPSEEK_API_KEY: 'private-provider-key', MERRIAM_WEBSTER_API_KEY: 'private-mw-key' }
const user = { id: '00000000-0000-4000-8000-000000000001', role: 'authenticated', email: 'owner@example.com', email_confirmed_at: '2026-11-07T00:00:00Z' }
const paths = [
  ['/api/dictionary?word=meditate', dictionary], ['/api/pronunciation?word=meditate&source=merriam-webster', pronunciation],
  ['/api/audio-download?capabilities=1', audio], ['/api/learning-content?capabilities=1', ai],
] as const
const request = (path: string, token?: string) => new Request(`https://site.test${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })

describe('authenticated API entry points', () => {
  it.each(paths)('blocks direct logged-out requests to %s before any upstream call', async (path, entry) => {
    const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher)
    const response = await entry({ request: request(path), env })
    expect(response.status).toBe(401)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(fetcher).not.toHaveBeenCalled()
  })
  it.each(paths)('rejects revoked credentials at %s without invoking a provider', async (path, entry) => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ message: 'invalid token' }, { status: 401 })); vi.stubGlobal('fetch', fetcher)
    expect((await entry({ request: request(path, state.token), env })).status).toBe(401)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(String(fetcher.mock.calls[0]?.[0])).toBe(`${env.SUPABASE_URL}/auth/v1/user`)
  })
  it.each([{ ...user, email_confirmed_at: null }, { ...user, is_anonymous: true }])('rejects unverified or anonymous sessions', async value => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json(value))
    expect((await handleApi(request('/api/audio-download?capabilities=1', state.token), env, fetcher)).status).toBe(403)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('lets verified accounts view ordinary capabilities without granting AI generation permission', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ ...user, email: 'other@example.com' }))
    const response = await handleApi(request('/api/learning-content?capabilities=1', state.token), env, fetcher)
    expect(response.status).toBe(200)
    expect(await response.text()).not.toMatch(/private-|owner@example.com/)
    const generation = await handleApi(new Request('https://site.test/api/learning-content', { method: 'POST', headers: { Authorization: `Bearer ${state.token}` }, body: '{}' }), env, fetcher)
    expect(generation.status).toBe(403)
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it('requires login even when the AI provider has not been configured', async () => {
    const fetcher = vi.fn()
    expect((await handleApi(new Request('https://site.test/api/learning-content', { method: 'POST', body: '{}' }), {}, fetcher)).status).toBe(401)
    expect(fetcher).not.toHaveBeenCalled()
  })
})
describe('browser API authorization', () => {
  it('refuses logged-out and expired sessions without sending a request', async () => {
    const fetcher = vi.fn(); state.token = ''
    await expect(accountFetch('/api/dictionary', {}, fetcher)).rejects.toThrow('请先登录')
    state.token = 'header.payload.signature'; state.expired = true
    await expect(accountFetch('/api/pronunciation', {}, fetcher)).rejects.toThrow('请先登录')
    expect(fetcher).not.toHaveBeenCalled()
  })
  it('attaches the current account token while preserving headers and cancellation', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({})), controller = new AbortController()
    await accountFetch('/api/audio-download', { headers: { Accept: 'audio/mpeg' }, signal: controller.signal }, fetcher)
    const init = fetcher.mock.calls[0]![1]!
    expect(new Headers(init.headers).get('Authorization')).toBe(`Bearer ${state.token}`)
    expect(new Headers(init.headers).get('Accept')).toBe('audio/mpeg')
    expect(init.signal).toBe(controller.signal)
  })
})
