import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { CloudRepository, cloudMessage, fromCloudSnapshot, toCloudCard, toCloudEvent, toCloudWord } from '../src/adapters/cloud-repository'
import { WordSyncConflictError } from '../src/adapters/word-conflict'
import { prepareImport } from '../src/adapters/data-transfer'
import { LocalRepository } from '../src/adapters/database'
import { cloudConfig } from '../src/domain/cloud-config'
import { schedulerVersion } from '../src/adapters/scheduler'
import type { ReviewInput, Snapshot } from '../src/domain/models'
import { authMessage } from '../src/adapters/supabase'
import { localLearningContent } from '../src/adapters/dictionary'
import { wordFromLookup } from '../src/domain/discovery-sentence'

const userId = '00000000-0000-4000-8000-000000000001'
function raw(snapshot: Snapshot) { return { words: snapshot.words.map(toCloudWord), cards: snapshot.cards.map(toCloudCard), events: snapshot.events.map(toCloudEvent) } }
function client(snapshot: Snapshot) {
  const state = { userId }
  const rpc = vi.fn(async (name: string, args?: unknown): Promise<{ data: unknown; error: null | { code: string; message?: string } }> => { void args; return { data: name === 'wordforge_snapshot' ? raw(snapshot) : null, error: null } })
  const auth = { getSession: vi.fn(async () => ({ data: { session: { access_token: `token-for-${state.userId}`, user: { id: state.userId } } }, error: null })) }
  const headers = vi.fn()
  const request = (name: string, args?: unknown) => ({ setHeader: (name_: string, value: string) => { headers(name_, value); return rpc(name, args) } })
  return { state, rpc, auth, headers, repo: new CloudRepository({ rpc: request, auth } as unknown as SupabaseClient, userId) }
}
async function fixture() { return (await prepareImport('meditate\t冥想', 'words.txt')).snapshot }
async function inputFor(snapshot: Snapshot): Promise<ReviewInput> {
  return { id: crypto.randomUUID(), cardId: snapshot.cards.find(c => c.cardType === 'spelling')!.id, expectedVersion: 0,
    reviewedAt: new Date(Date.now() + 100).toISOString(), rating: 3, isCorrect: true, answerText: 'meditate', responseMs: 120.5 }
}

describe('public cloud configuration', () => {
  it('allows an unconfigured local build and public keys', () => {
    expect(cloudConfig()).toBeNull()
    expect(cloudConfig('https://example.supabase.co/', 'sb_publishable_test')).toEqual({ url: 'https://example.supabase.co', key: 'sb_publishable_test' })
    const anon = `header.${btoa(JSON.stringify({ role: 'anon' }))}.signature`
    expect(cloudConfig('http://127.0.0.1:54321', anon)).not.toBeNull()
  })
  it.each([
    ['https://example.supabase.co', 'sb_secret_private'],
    ['https://example.supabase.co', `header.${btoa(JSON.stringify({ role: 'service_role' }))}.signature`],
    ['https://example.supabase.co', ''], ['http://example.com', 'sb_publishable_test'],
    ['https://example.com/path', 'sb_publishable_test'], ['https://name:password@example.com', 'sb_publishable_test'],
  ])('rejects incomplete or privileged configuration without printing its value', (url, key) => {
    expect(() => cloudConfig(url, key)).toThrow()
    try { cloudConfig(url, key) } catch (e) { expect(String(e)).not.toContain(key || 'never-present') }
  })
})

describe('cloud repository', () => {
  it('upgrades verified legacy local senses on sync using the prior revision and no new cards', async () => {
    const source = await fixture()
    const c = client(source)
    const legacy = raw(source)
    const lookup = localLearningContent('meditate', [{ id: 1, headword: 'meditate', thesaurus: [],
      collegiate: [['pos', 'verb'], ['dt', 'think quietly', '静思']] }])!
    const word = wordFromLookup('meditate', lookup)!
    const row = legacy.words[0]!
    Object.assign(row, { meaning_zh: word.meaningZh, definition: word.definition, part_of_speech: word.partOfSpeech,
      enrichment: word.enrichment, senses: word.senses, content_source: 'dictionary' })
    c.rpc.mockImplementation(async (name, args) => {
      if (name === 'wordforge_snapshot') return { data: legacy, error: null }
      const { p_word } = args as { p_word: Record<string, unknown> }
      expect(args).toMatchObject({ p_expected_updated_at: row.updated_at, p_cards: [],
        p_word: { id: row.id, senses: [], definition: '', meaning_zh: '' } })
      return { data: { ...p_word, updated_at: '2026-12-25T10:00:00.000Z' }, error: null }
    })
    const result = await c.repo.snapshot(true)
    expect(c.rpc.mock.calls.map(call => call[0])).toEqual(['wordforge_snapshot', 'wordforge_save_word'])
    expect(result.words[0]).toMatchObject({ definition: 'think quietly', meaningZh: '静思', updatedAt: '2026-12-25T10:00:00.000Z' })
    expect(result.cards).toEqual(source.cards)
  })
  it('round trips words, schedules, source metadata and history, preserving a precise edit timestamp', async () => {
    const local = new LocalRepository(`cloud-fixture-${crypto.randomUUID()}`)
    try {
      await local.importSnapshot(await fixture())
      const source = await local.snapshot()
      await local.review(await inputFor(source))
      const snapshot = await local.snapshot()
      const wire = raw(snapshot)
      wire.words[0]!.updated_at = '2026-11-07T01:02:03.123456+00:00'
      for (const card of wire.cards) if (card.last_review_at) card.last_review_at = String(card.last_review_at).replace('Z', '+00:00')
      const restored = fromCloudSnapshot(wire)
      expect(restored.words[0]?.updatedAt).toBe('2026-11-07T01:02:03.123456+00:00')
      expect(restored.events).toEqual(snapshot.events)
      expect(restored.cards).toEqual(snapshot.cards)
    } finally { await local.close() }
  })
  it('validates remote relationships before accepting a cloud snapshot', async () => {
    const value = raw(await fixture())
    value.cards.pop()
    expect(() => fromCloudSnapshot(value)).toThrow()
  })
  it('creates one word and all three independent schedules through one RPC', async () => {
    const source = await fixture(), c = client(source)
    c.rpc.mockImplementation(async (name, args) => ({ data: name === 'wordforge_save_word' ? (args as { p_word: unknown }).p_word : raw(source), error: null }))
    const saved = await c.repo.saveWord(source.words[0]!)
    expect(saved.lemma).toBe('meditate')
    const [name, args] = c.rpc.mock.calls[0]!
    expect(name).toBe('wordforge_save_word')
    const payload = args as { p_cards: Record<string, unknown>[]; p_word: Record<string, unknown>; p_expected_updated_at: unknown }
    expect(payload.p_cards).toHaveLength(3)
    expect(new Set(payload.p_cards.map(card => card.id)).size).toBe(3)
    expect(payload.p_word).not.toHaveProperty('user_id')
    expect(payload.p_expected_updated_at).toBeNull()
  })
  it('passes the exact prior word version and does not recreate cards on edits', async () => {
    const source = await fixture(), c = client(source)
    c.rpc.mockImplementation(async (_name, args) => ({ data: (args as { p_word: unknown }).p_word, error: null }))
    await c.repo.saveWord(source.words[0]!, source.words[0]!.id, '2026-11-07T01:02:03.123456+00:00')
    expect(c.rpc).toHaveBeenCalledWith('wordforge_save_word', expect.objectContaining({ p_cards: [], p_expected_updated_at: '2026-11-07T01:02:03.123456+00:00' }))
  })
  it('submits an event and versioned schedule together without mutating the local snapshot', async () => {
    const source = await fixture(), before = structuredClone(source), c = client(source), input = await inputFor(source)
    c.rpc.mockImplementation(async (name, args) => ({ data: name === 'submit_review' ? (args as { p_event: unknown }).p_event : raw(source), error: null }))
    expect(await c.repo.review(input)).toMatchObject({ id: input.id, rating: 3, schedulerVersion })
    expect(c.rpc).toHaveBeenLastCalledWith('submit_review', expect.objectContaining({ p_expected_version: 0, p_stage: 'review', p_fsrs_state: expect.objectContaining({ reps: 1, cardId: input.cardId }) }))
    expect(source).toEqual(before)
  })
  it('recognizes a review committed before a lost response and does not submit it twice', async () => {
    const local = new LocalRepository(`cloud-retry-${crypto.randomUUID()}`)
    try {
      await local.importSnapshot(await fixture())
      const input = await inputFor(await local.snapshot())
      const event = await local.review(input)
      const c = client(await local.snapshot())
      expect(await c.repo.review(input)).toEqual(event)
      expect(c.rpc.mock.calls.map(([name]) => name)).toEqual(['wordforge_snapshot'])
      await expect(c.repo.review({ ...input, rating: 4 })).rejects.toThrow('内容不同')
    } finally { await local.close() }
  })
  it('submits a forgotten answer as a failed learning step without changing the event schema', async () => {
    const source = await fixture(), c = client(source)
    const input = { ...await inputFor(source), answerText: '', isCorrect: false, rating: 1 as const }
    c.rpc.mockImplementation(async (name, args) => ({ data: name === 'submit_review' ? (args as { p_event: unknown }).p_event : raw(source), error: null }))
    expect(await c.repo.review(input)).toMatchObject({ answerText: '', isCorrect: false, rating: 1 })
    expect(c.rpc).toHaveBeenLastCalledWith('submit_review', expect.objectContaining({
      p_expected_version: 0, p_stage: 'learning',
      p_event: expect.objectContaining({ answer_text: '', is_correct: false, rating: 1 }),
    }))
  })
  it('rejects stale reviews and incorrect objective ratings before any writes', async () => {
    const source = await fixture(), c = client(source), input = await inputFor(source)
    await expect(c.repo.review({ ...input, expectedVersion: 1 })).rejects.toThrow('另一设备')
    await expect(c.repo.review({ ...input, answerText: 'wrong' })).rejects.toThrow('不一致')
    expect(c.rpc.mock.calls.every(([name]) => name === 'wordforge_snapshot')).toBe(true)
  })
  it('reports a word conflict and can explicitly overwrite the current cloud version with local content', async () => {
    const local = new LocalRepository(`cloud-conflict-${crypto.randomUUID()}`, true)
    try {
      const source = await fixture()
      const base = await local.saveWord(source.words[0]!)
      const before = await local.snapshot()
      const queued = await local.pendingChanges()
      await local.acknowledge(queued[0]!.key)
      await local.saveWord({ ...base, meaningZh: '本机修改' }, base.id, base.updatedAt)
      const change = (await local.pendingChanges()).find(item => item.type === 'word')!
      const remote = { ...base, meaningZh: '云端修改', updatedAt: '2026-12-26T01:02:03.000Z' }
      const c = client({ ...before, words: [remote] })
      await expect(c.repo.replay(change, { ...before, words: [remote] })).rejects.toBeInstanceOf(WordSyncConflictError)
      c.rpc.mockImplementation(async (name, args) => ({ data: name === 'wordforge_save_word' ? { ...(args as { p_word: Record<string, unknown> }).p_word, updated_at: remote.updatedAt } : raw(before), error: null }))
      const saved = await c.repo.resolveWordConflict(change, remote)
      expect(saved.meaningZh).toBe('本机修改')
      expect(c.rpc).toHaveBeenCalledWith('wordforge_save_word', expect.objectContaining({ p_expected_updated_at: remote.updatedAt, p_cards: [] }))
    } finally { await local.close() }
  })
  it('protects against an account change before or during a request', async () => {
    const c = client(await fixture())
    c.state.userId = 'different'
    await expect(c.repo.snapshot()).rejects.toThrow('账号已切换')
    expect(c.rpc).not.toHaveBeenCalled()
    c.state.userId = userId
    c.rpc.mockImplementation(async () => { c.state.userId = 'different'; return { data: {}, error: null } })
    await expect(c.repo.snapshot()).rejects.toThrow('账号已切换')
    expect(c.headers).toHaveBeenCalledWith('Authorization', `Bearer token-for-${userId}`)
  })
  it('sends the same 14-day due date in the new Easy card and its FSRS state', async () => {
    const source = await fixture(), c = client(source)
    const input = { ...await inputFor(source), rating: 4 as const }
    c.rpc.mockImplementationOnce(async (_name, args) => {
      const { p_event, p_due_at, p_fsrs_state, p_stage } = args as Record<string, unknown>
      expect(p_due_at).toBe(new Date(Date.parse(input.reviewedAt) + 14 * 86400000).toISOString())
      expect(p_fsrs_state).toMatchObject({ scheduledDays: 14, dueAt: p_due_at })
      expect(p_stage).toBe('review')
      return { data: p_event, error: null }
    })
    const card = source.cards.find(c => c.id === input.cardId)!
    const event = await c.repo.review(input, { card, word: source.words[0]! })
    expect(event.schedulerVersion).toBe(schedulerVersion)
  })
  it('imports complete schedules using the existing cloud state format', async () => {
    const source = await fixture(), c = client(source)
    c.rpc.mockResolvedValue({ data: { added: 1, skipped: 0, events: 0 }, error: null })
    expect(await c.repo.importSnapshot(source)).toEqual({ added: 1, skipped: 0, events: 0 })
    expect(c.rpc).toHaveBeenCalledWith('wordforge_import', { p_snapshot: raw(source), p_scheduler_version: 'ts-fsrs@6.0.0/FSRS-7/retention-0.9/steps-1m-10m/v1' })
  })
  it('replaces only the account cache atomically and removes deleted cloud records', async () => {
    const local = new LocalRepository(`cloud-cache-${crypto.randomUUID()}`)
    try {
      await local.replaceSnapshot(await fixture())
      expect((await local.snapshot()).words).toHaveLength(1)
      const invalid = await fixture(); invalid.cards.pop()
      await expect(local.replaceSnapshot(invalid)).rejects.toThrow()
      expect((await local.snapshot()).words).toHaveLength(1)
      await local.replaceSnapshot({ words: [], cards: [], events: [] })
      expect((await local.snapshot()).cards).toHaveLength(0)
    } finally { await local.close() }
  })
  it.each([['40001', '另一设备'], ['42501', '重新登录'], ['PGRST202', '数据库尚未升级'], ['network', '网络']])('exposes actionable cloud errors: %s', async (code, message) => {
    const c = client(await fixture())
    c.rpc.mockResolvedValue({ data: null, error: { code } })
    await expect(c.repo.snapshot()).rejects.toThrow(message)
  })
  it.each([false, true])('explains rejected word senses and retains the database error when editing=%s', async editing => {
    const source = await fixture(), c = client(source), word = source.words[0]!
    const error = { code: '23514', message: 'new row for relation "words" violates check constraint "words_senses_shape"' }
    c.rpc.mockResolvedValue({ data: null, error })
    await expect(c.repo.saveWord(word, editing ? word.id : undefined, editing ? word.updatedAt : undefined)).rejects.toMatchObject({
      message: expect.stringContaining('词义数据未通过云端校验'), cause: error,
    })
    expect(cloudMessage(error)).toContain('数据库')
    expect(cloudMessage(error)).not.toContain('网络')
  })
})

describe('cloud error feedback', () => {
  it.each(['23514', 'XX000'])('does not describe a database failure as a network failure: %s', code => {
    const message = cloudMessage({ code, message: 'private backend details' })
    expect(message).toContain(code)
    expect(message).not.toMatch(/网络|private backend details/)
  })
  it.each(['TypeError: Failed to fetch', 'TypeError: NetworkError when attempting to fetch resource.', 'TypeError: Load failed'])('identifies transport failures: %s', message => {
    expect(cloudMessage({ code: '', message })).toContain('无法连接云端服务')
  })
  it('distinguishes a timeout from a database rejection', () => {
    expect(cloudMessage({ code: '', message: 'TimeoutError: signal timed out' })).toContain('超时')
  })
  it('uses a neutral fallback when the failure is unknown', () => {
    expect(cloudMessage({ message: 'private backend details' })).not.toMatch(/网络|private backend details/)
  })
})

describe('authentication feedback', () => {
  it.each([
    ['invalid_credentials', '邮箱或密码'], ['email_not_confirmed', '确认邮箱'],
    ['email_address_not_authorized', '站点管理员'], ['weak_password', '密码强度'],
    ['over_email_send_rate_limit', '过于频繁'], ['flow_state_expired', '邮件链接已失效'],
    ['network', '检查网络'],
  ])('translates %s without exposing server details', (code, message) => {
    expect(authMessage({ code, message: 'private backend details' })).toContain(message)
    expect(authMessage({ code, message: 'private backend details' })).not.toContain('private')
  })
})
