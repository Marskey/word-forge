import { afterEach, describe, expect, it, vi } from 'vitest'
import { translateDiscoverySentence } from '../src/adapters/discovery-translation'
import { sentenceTranslationVersion } from '../src/domain/sentence-translation'
import { handleLearningContent } from '../server/learning-content'

const state = vi.hoisted(() => ({ id: 'owner', token: 'owner-token' }))
vi.mock('../src/adapters/supabase', () => ({ getCloudClient: () => ({ auth: { getSession: async () => ({
  data: { session: state.id ? { access_token: state.token, user: { id: state.id } } : null }, error: null,
}) } }) }))
vi.mock('../server/ai-access', async importOriginal => ({ ...await importOriginal<typeof import('../server/ai-access')>(),
  requireAiUser: vi.fn(async () => ({ id: 'owner', email: 'owner@example.com' })) }))

const env = { DEEPSEEK_API_KEY: 'private-key', DEEPSEEK_MODEL: 'translation-test' }
const result = (text: string) => ({ text, translation: '我每天早晨冥想。', model: env.DEEPSEEK_MODEL, promptVersion: sentenceTranslationVersion })
const request = (text: unknown) => new Request('https://wordforge.test/api/learning-content', {
  method: 'POST', body: JSON.stringify({ task: 'sentence-translation', text }),
})
const completion = (value: object, reason = 'stop') => Response.json({ choices: [{ finish_reason: reason, message: { content: JSON.stringify(value) } }] })
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); state.id = 'owner'; state.token = 'owner-token' })

describe('discovery translation server', () => {
  it('translates only the supplied sentence and leaves caching to the browser', async () => {
    const sentence = '  I meditate every morning.\n'
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      const payload = JSON.parse(String(init?.body))
      expect(payload.messages[0].content).toContain('Simplified Chinese')
      expect(JSON.parse(payload.messages[1].content)).toEqual({ text: sentence })
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer private-key')
      return completion(result(sentence))
    })
    for (let i = 0; i < 2; i++) {
      const response = await handleLearningContent(request(sentence), env, fetcher)
      expect(response.status).toBe(200)
      expect(response.headers.get('Cache-Control')).toBe('no-store')
      expect(await response.json()).toEqual(result(sentence))
    }
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it.each([null, '', '  ', 123, 'x'.repeat(2001)])('rejects invalid sentence input: %s', async text => {
    const fetcher = vi.fn<typeof fetch>()
    expect((await handleLearningContent(request(text), env, fetcher)).status).toBe(400)
    expect(fetcher).not.toHaveBeenCalled()
  })
  it.each([
    { text: 'Rewritten sentence.', translation: '我每天早晨冥想。' },
    { text: 'I meditate.', translation: 'English only.' },
    { text: 'I meditate.', translation: '中'.repeat(4001) },
  ])('rejects mismatched or invalid provider output', async value => {
    const fetcher = vi.fn<typeof fetch>(async () => completion(value))
    expect((await handleLearningContent(request('I meditate.'), env, fetcher)).status).toBe(502)
  })
  it('retries truncated output and hides private provider errors', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(completion({}, 'length'))
      .mockResolvedValueOnce(completion(result('I meditate.')))
      .mockRejectedValueOnce(new Error('private-key'))
    expect((await handleLearningContent(request('I meditate.'), env, fetcher)).status).toBe(200)
    const failed = await handleLearningContent(request('I meditate.'), env, fetcher)
    expect(failed.status).toBe(502)
    expect(await failed.text()).not.toContain('private-key')
  })
})

describe('discovery translation browser cache', () => {
  it('keys cached results by the exact sentence and current account', async () => {
    const sentence = 'I meditate every morning.'
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => Response.json(result(JSON.parse(String(init?.body)).text)))
    vi.stubGlobal('fetch', fetcher)
    await translateDiscoverySentence(sentence)
    expect(new Headers(fetcher.mock.calls[0]![1]?.headers).get('Authorization')).toBe('Bearer owner-token')
    expect(JSON.parse(String(fetcher.mock.calls[0]![1]?.body))).toEqual({ task: 'sentence-translation', text: sentence })
    await translateDiscoverySentence(sentence)
    expect(fetcher).toHaveBeenCalledTimes(1)
    await translateDiscoverySentence('I meditate every evening.')
    expect(fetcher).toHaveBeenCalledTimes(2)
    state.id = 'other'; state.token = 'other-token'
    await translateDiscoverySentence(sentence)
    expect(fetcher).toHaveBeenCalledTimes(3)
    state.id = 'owner'
    await translateDiscoverySentence(sentence)
    expect(fetcher).toHaveBeenCalledTimes(3)
  })
  it('does not cache denied or mismatched results and allows retry', async () => {
    const sentence = 'We retry the translation.'
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ error: '当前账号没有 AI 使用权限。' }, { status: 403 }))
      .mockResolvedValueOnce(Response.json(result('Wrong sentence.')))
      .mockResolvedValueOnce(Response.json(result(sentence)))
    vi.stubGlobal('fetch', fetcher)
    await expect(translateDiscoverySentence(sentence)).rejects.toThrow('没有 AI 使用权限')
    await expect(translateDiscoverySentence(sentence)).rejects.toThrow('译文无效')
    await expect(translateDiscoverySentence(sentence)).resolves.toEqual(result(sentence))
    await translateDiscoverySentence(sentence)
    expect(fetcher).toHaveBeenCalledTimes(3)
  })
  it('discards in-flight results after an account switch or cancellation', async () => {
    const sentence = 'We change accounts.'
    const fetcher = vi.fn<typeof fetch>(async () => { state.id = 'other'; return Response.json(result(sentence)) })
    vi.stubGlobal('fetch', fetcher)
    await expect(translateDiscoverySentence(sentence)).rejects.toThrow('账号已切换')
    state.id = 'owner'
    const controller = new AbortController()
    fetcher.mockImplementationOnce(async () => { controller.abort(); return Response.json(result(sentence)) })
    await expect(translateDiscoverySentence(sentence, controller.signal)).rejects.toThrow()
    fetcher.mockImplementation(async () => Response.json(result(sentence)))
    await translateDiscoverySentence(sentence)
    expect(fetcher).toHaveBeenCalledTimes(3)
  })
  it('still returns valid text when browser storage is unavailable', async () => {
    const sentence = 'Storage is unavailable.'
    vi.stubGlobal('indexedDB', { open: () => { throw new Error('Storage blocked') } })
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(result(sentence))))
    await expect(translateDiscoverySentence(sentence)).resolves.toEqual(result(sentence))
  })
  it('refuses unauthenticated and already-aborted requests before fetching', async () => {
    const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher)
    state.id = ''
    await expect(translateDiscoverySentence('No session.')).rejects.toThrow('请先登录')
    state.id = 'owner'
    await expect(translateDiscoverySentence('Canceled.', AbortSignal.abort())).rejects.toThrow()
    expect(fetcher).not.toHaveBeenCalled()
  })
})
