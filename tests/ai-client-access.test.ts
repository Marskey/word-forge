import { afterEach, describe, expect, it, vi } from 'vitest'
import { generateLearningContent } from '../src/adapters/learning-content'

const state = vi.hoisted(() => ({ id: 'owner', token: 'owner-token', error: false }))
vi.mock('../src/adapters/supabase', () => ({ getCloudClient: () => ({ auth: { getSession: async () => ({
  data: { session: state.id ? { access_token: state.token, user: { id: state.id } } : null }, error: state.error ? new Error('expired') : null,
}) } }) }))
const config = { configured: true, model: 'client-access-tests', promptVersion: 'auth-v1', requiresAuth: true, accessConfigured: true }
const result = { senses: [{ id: 'one', partOfSpeech: 'noun', definition: 'A guarded place.', meaningZh: '守卫处', exampleText: 'The guard is here.', exampleTranslation: '守卫在这里。' }], model: config.model, promptVersion: config.promptVersion }
afterEach(() => { vi.unstubAllGlobals(); state.id = 'owner'; state.token = 'owner-token'; state.error = false })

describe('AI client credentials and account-scoped cache', () => {
  it('asks a guest to log in without starting generation', async () => {
    state.id = ''; const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher)
    await expect(generateLearningContent('guard', [], config)).rejects.toThrow('请先登录')
    expect(fetcher).not.toHaveBeenCalled()
  })
  it('attaches the current token, reuses only that account cache, and never caches a permission denial', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json(result)); vi.stubGlobal('fetch', fetcher)
    const unique = { ...config, promptVersion: crypto.randomUUID() }
    await generateLearningContent('guard', [], unique)
    expect(new Headers(fetcher.mock.calls[0]![1]?.headers).get('Authorization')).toBe('Bearer owner-token')
    await generateLearningContent('guard', [], unique); expect(fetcher).toHaveBeenCalledTimes(1)
    state.id = 'other'; state.token = 'other-token'
    fetcher.mockResolvedValueOnce(Response.json({ error: '当前账号没有 AI 使用权限。' }, { status: 403 }))
    await expect(generateLearningContent('guard', [], unique)).rejects.toThrow('没有 AI 使用权限')
    expect(new Headers(fetcher.mock.calls[1]![1]?.headers).get('Authorization')).toBe('Bearer other-token')
    await generateLearningContent('guard', [], unique); expect(fetcher).toHaveBeenCalledTimes(3)
    state.id = 'owner'; state.token = 'new-owner-token'
    await generateLearningContent('guard', [], unique); expect(fetcher).toHaveBeenCalledTimes(3)
  })
  it('discards a response when the account changes during generation', async () => {
    const unique = { ...config, promptVersion: crypto.randomUUID() }
    const fetcher = vi.fn<typeof fetch>(async () => { state.id = 'other'; return Response.json(result) }); vi.stubGlobal('fetch', fetcher)
    await expect(generateLearningContent('guard', [], unique)).rejects.toThrow('账号已切换')
    state.id = 'owner'; fetcher.mockImplementation(async () => Response.json(result))
    await generateLearningContent('guard', [], unique); expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it('refuses expired sessions and unconfigured access before generating', async () => {
    const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher)
    state.error = true
    await expect(generateLearningContent('guard', [], config)).rejects.toThrow('登录已失效')
    state.error = false
    await expect(generateLearningContent('guard', [], { ...config, accessConfigured: false })).rejects.toThrow('访问权限尚未配置')
    expect(fetcher).not.toHaveBeenCalled()
  })
})
