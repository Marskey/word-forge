import { afterEach, expect, it, vi } from 'vitest'
import { handleAiDraft } from '../server/ai-draft'
import { completeWordJson } from '../src/domain/word-json'
import { fullBackupDraft } from './fixtures/backup'

const env = { SUPABASE_URL: 'https://project.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test' }
const endpoint = 'https://site.test/api/ai-draft'
const auth = 'Bearer header.payload.signature'
const token = '5a2422e7-1147-4e13-bc13-b2e72a2779ae'
const link = endpoint + '?token=' + token
const owner = { id: 'one', email: 'owner@example.com', role: 'authenticated', email_confirmed_at: '2026-12-01' }
const post = (url: string, body: string, authorization = '') => new Request(url, {
  method: 'POST', headers: { authorization, 'Content-Type': 'application/json' }, body,
})
afterEach(() => vi.useRealTimers())

it('requires an authenticated owner to issue and read drafts, and expires local tokens', async () => {
  vi.useFakeTimers()
  const local = { ...env, localDrafts: new Map() }
  const handle = (request: Request) => handleAiDraft(request, local, async () => Response.json(owner))
  expect((await handle(post(endpoint, '{}'))).status).toBe(401)
  const issued = await (await handle(post(endpoint, '{"lemma":"Patch"}', auth))).json()
  const url = endpoint + '?token=' + issued.token
  const description = await handle(new Request(url))
  expect(description.headers.get('cache-control')).toContain('no-store')
  expect(await description.json()).toMatchObject({ lemma: 'patch' })
  expect((await handle(new Request(endpoint + '?id=' + issued.token))).status).toBe(401)
  vi.advanceTimersByTime(600001)
  expect((await handle(new Request(url))).status).toBe(410)
  expect((await handle(post(url, '{"lemma":"patch","definition":"update"}'))).status).toBe(410)
})

it.each([
  ['bad JSON', 400], ['[]', 400], ['{"lemma":"edit","id":"malformed"}', 400],
  ['{"lemma":"edit","senses":[{"sources":{}}]}', 400], ['x'.repeat(32769), 413],
])('rejects invalid submissions before touching storage (%#)', async (body, status) => {
  const fetcher = vi.fn()
  expect((await handleAiDraft(post(link, body, auth), env, fetcher)).status).toBe(status)
  expect(fetcher).not.toHaveBeenCalled()
})

it('uses the authenticated RPC for owners and never forwards login credentials from a public link', async () => {
  const fetcher = vi.fn<typeof fetch>(async url => String(url).endsWith('/user') ? Response.json(owner) : Response.json({ token }))
  const created = await handleAiDraft(post(endpoint, '{"lemma":"Patch"}', auth), env, fetcher)
  expect(await created.json()).toEqual({ token })
  const [url, init] = fetcher.mock.calls[1]!
  expect(String(url)).toBe(env.SUPABASE_URL + '/rest/v1/rpc/ai_word_draft')
  expect(new Headers(init?.headers).get('Authorization')).toBe(auth)
  expect(JSON.parse(String(init?.body))).toMatchObject({ p_action: 'create', p_lemma: 'patch' })
  fetcher.mockResolvedValueOnce(Response.json({ submitted: true }))
  await handleAiDraft(post(link, '{"lemma":"Patch","meaningZh":"补丁"}', auth), env, fetcher)
  const submitted = fetcher.mock.calls[2]![1]!
  expect(new Headers(submitted.headers).has('Authorization')).toBe(false)
  expect(JSON.parse(String(submitted.body))).toMatchObject({ p_token: token, p_action: 'submit', p_draft: { lemma: 'patch' } })
})

it('keeps existing fields, audio, tags and examples when applying an external draft', () => {
  const word = { ...fullBackupDraft, senses: fullBackupDraft.senses!.map(sense => ({ ...sense, exampleTranslation: '' })) }
  const result = completeWordJson(JSON.stringify({ lemma: 'meditate', meaningZh: '沉思', phonetic: 'test',
    exampleText: 'Another example.', exampleTranslation: '另一句。', tags: ['changed'] }), word)
  expect(result.senses).toEqual(word.senses)
  expect(result.tags).toEqual(word.tags)
  expect(result.phonetic).toBe(word.phonetic)
  expect(() => completeWordJson('{"lemma":"other"}', word)).toThrow('单词已更改')
})
