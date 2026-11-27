import { describe, expect, it, vi } from 'vitest'
import { handleLearningContent } from '../server/learning-content'

const env = { DEEPSEEK_API_KEY: 'private-provider-key', DEEPSEEK_MODEL: 'access-tests',
  SUPABASE_URL: 'https://project.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test', AI_ALLOWED_EMAILS: 'Owner@Example.com, friend@example.com' }
const user = { id: '00000000-0000-4000-8000-000000000001', email: 'owner@example.com', role: 'authenticated', email_confirmed_at: '2026-11-07T00:00:00Z', is_anonymous: false }
const token = 'header.payload.signature'
function request(authorization: string | null = `Bearer ${token}`, task?: string) {
  return new Request('https://wordforge.test/api/learning-content', { method: 'POST', headers: authorization ? { Authorization: authorization } : {},
    body: JSON.stringify({ lemma: 'guarded', senses: [], ...(task ? { task } : {}) }) })
}
function boundary(value: unknown = user, status = 200) {
  const provider = vi.fn(async () => Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ senses: [{ id: 'one', partOfSpeech: 'adjective', definition: 'Kept safe.', meaningZh: '受保护的', exampleText: 'The door is guarded.', exampleTranslation: '门有人守卫。', priority: 'core' }] }) } }] }))
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    if (String(input) === `${env.SUPABASE_URL}/auth/v1/user`) {
      expect(new Headers(init?.headers).get('Authorization')).toBe(`Bearer ${token}`)
      expect(new Headers(init?.headers).get('apikey')).toBe(env.SUPABASE_PUBLISHABLE_KEY)
      expect(new Headers(init?.headers).get('Authorization')).not.toContain(env.DEEPSEEK_API_KEY)
      return Response.json(value, { status })
    }
    expect(String(input)).toBe('https://api.deepseek.com/chat/completions')
    expect(new Headers(init?.headers).get('Authorization')).toBe(`Bearer ${env.DEEPSEEK_API_KEY}`)
    return provider()
  })
  return { fetcher, provider }
}

describe('AI access enforcement at the provider boundary', () => {
  it.each([null, '', 'Basic abc', 'Bearer', 'Bearer not-a-jwt'])('rejects missing or malformed credentials before any network call: %s', async authorization => {
    const { fetcher } = boundary()
    expect((await handleLearningContent(request(authorization), env, fetcher)).status).toBe(401)
    expect(fetcher).not.toHaveBeenCalled()
  })
  it.each([['AI_ALLOWED_EMAILS', ''], ['AI_ALLOWED_EMAILS', '*'], ['SUPABASE_URL', ''], ['SUPABASE_PUBLISHABLE_KEY', ''], ['SUPABASE_PUBLISHABLE_KEY', 'sb_secret_forbidden']])('fails closed for incomplete or invalid %s', async (name, value) => {
    const { fetcher } = boundary()
    const response = await handleLearningContent(request(), { ...env, [name]: value }, fetcher)
    expect(response.status).toBe(503)
    expect(fetcher).not.toHaveBeenCalled()
    expect(await response.text()).not.toContain('private-provider-key')
  })
  it.each([401, 403])('rejects tokens refused by Supabase (%s), never trusting their decoded claims', async status => {
    const { fetcher, provider } = boundary({ message: 'invalid token: private backend details' }, status)
    const response = await handleLearningContent(request(), env, fetcher)
    expect(response.status).toBe(401)
    expect(provider).not.toHaveBeenCalled()
    expect(await response.text()).not.toContain('private backend details')
  })
  it.each([
    { ...user, email: 'stranger@example.com' }, { ...user, email: 'owner@example.com.attacker.test' },
    { ...user, email_confirmed_at: null }, { ...user, is_anonymous: true }, { ...user, role: 'service_role' },
  ])('refuses an unapproved or unverified user', async value => {
    const { fetcher, provider } = boundary(value)
    expect((await handleLearningContent(request(), env, fetcher)).status).toBe(403)
    expect(provider).not.toHaveBeenCalled()
  })
  it('authorizes an exact verified email before generating and rechecks authorization before returning server-cached data', async () => {
    const { fetcher, provider } = boundary()
    const first = await handleLearningContent(request(), env, fetcher)
    expect(first.status).toBe(200)
    expect(provider).toHaveBeenCalledTimes(1)
    expect((await handleLearningContent(request(), env, fetcher)).status).toBe(200)
    expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith('/auth/v1/user'))).toHaveLength(2)
    expect(provider).toHaveBeenCalledTimes(1)
    const rejected = boundary({ ...user, email: 'stranger@example.com' })
    expect((await handleLearningContent(request(), env, rejected.fetcher)).status).toBe(403)
    expect(rejected.provider).not.toHaveBeenCalled()
    expect((await handleLearningContent(request(), { ...env, AI_ALLOWED_EMAILS: 'friend@example.com' }, fetcher)).status).toBe(403)
    expect(provider).toHaveBeenCalledTimes(1)
  })
  it.each(['mw-phonetic', 'sentence-translation'])('protects %s generation too', async task => {
    const { fetcher, provider } = boundary({ ...user, email: 'stranger@example.com' })
    expect((await handleLearningContent(request(null, task), env, fetcher)).status).toBe(401)
    expect((await handleLearningContent(request(undefined, task), env, fetcher)).status).toBe(403)
    expect(provider).not.toHaveBeenCalled()
  })
  it('fails closed when authentication is unavailable without leaking errors', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => { throw new Error('private-auth-details') })
    const response = await handleLearningContent(request(), env, fetcher)
    expect(response.status).toBe(503)
    expect(await response.text()).not.toContain('private-auth-details')
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('keeps capabilities public while withholding the allowlist, keys and user identity', async () => {
    const { fetcher } = boundary()
    const response = await handleLearningContent(new Request('https://wordforge.test/api/learning-content?capabilities=1'), env, fetcher)
    expect(await response.json()).toMatchObject({ configured: true, requiresAuth: true })
    expect(fetcher).not.toHaveBeenCalled()
  })
})
