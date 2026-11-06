import { afterEach, describe, expect, it, vi } from 'vitest'
import { handleLearningContent, type GeneratedSense } from '../server/learning-content'
import { generateLearningContent, mergeGenerated } from '../src/adapters/learning-content'
import { sensesFor } from '../src/domain/senses'
import { LocalRepository } from '../src/adapters/database'
import { createBackup } from '../src/adapters/backup'
import type { WordSense } from '../src/domain/content'

const generated: GeneratedSense[] = [
  { id: 'devoted', partOfSpeech: 'adjective', definition: 'Working hard because you care about something.', meaningZh: '敬业的；专注的', exampleText: 'She is a dedicated game developer.', exampleTranslation: '她是一名敬业的游戏开发者。' },
  { id: 'specific-purpose', partOfSpeech: 'adjective', definition: 'Used for one particular purpose.', meaningZh: '专用的', exampleText: 'A dedicated server runs one game.', exampleTranslation: '一台专用服务器运行一款游戏。' },
]
const seeds = (): WordSense[] => generated.map(sense => ({ ...sense, exampleText: '', exampleTranslation: '', sources: {} }))
const request = (senses: unknown[] = seeds(), lemma = 'dedicated') => new Request('https://wordforge.test/api/learning-content', { method: 'POST', body: JSON.stringify({ lemma, senses }) })
const completion = (senses = generated, reason = 'stop') => Response.json({ choices: [{ finish_reason: reason, message: { content: JSON.stringify({ senses }) } }] })
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('DeepSeek server boundary', () => {
  it('keeps the key server-side, uses JSON output, validates distinct sense IDs and coalesces retries', async () => {
    const fake = vi.fn<typeof fetch>(async (input, init) => {
      expect(String(input)).toBe('https://api.deepseek.com/chat/completions')
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer private-test-key')
      const payload = JSON.parse(String(init?.body))
      expect(payload.response_format).toEqual({ type: 'json_object' })
      expect(payload.model).toBe('test-model')
      expect(String(init?.body)).not.toContain('private-test-key')
      return completion()
    })
    const env = { DEEPSEEK_API_KEY: 'private-test-key', DEEPSEEK_MODEL: 'test-model' }
    const responses = await Promise.all([handleLearningContent(request(), env, fake), handleLearningContent(request(), env, fake)])
    expect(fake).toHaveBeenCalledTimes(1)
    const body = await responses[0]!.json()
    expect(body.senses.map((sense: GeneratedSense) => sense.meaningZh)).toEqual(['敬业的；专注的', '专用的'])
    expect(body.model).toBe('test-model')
    expect(JSON.stringify(body)).not.toContain('private-test-key')
    await handleLearningContent(request(), env, fake)
    expect(fake).toHaveBeenCalledTimes(1)
  })
  it('reports unconfigured AI and invalid input without calling a provider', async () => {
    const fake = vi.fn<typeof fetch>()
    expect((await handleLearningContent(request(), {}, fake)).status).toBe(503)
    expect((await handleLearningContent(request([], '../bad'), { DEEPSEEK_API_KEY: 'key' }, fake)).status).toBe(400)
    expect((await handleLearningContent(request([seeds()[0]!, seeds()[0]!]), { DEEPSEEK_API_KEY: 'key' }, fake)).status).toBe(400)
    const capabilities = await handleLearningContent(new Request('https://wordforge.test/api/learning-content?capabilities=1'), { DEEPSEEK_API_KEY: 'never-publish-me' }, fake)
    expect(await capabilities.text()).not.toContain('never-publish-me')
    expect(fake).not.toHaveBeenCalled()
  })
  it('rejects oversized request bodies before contacting DeepSeek', async () => {
    const fake = vi.fn<typeof fetch>()
    const response = await handleLearningContent(request([], 'x'.repeat(33000)), { DEEPSEEK_API_KEY: 'key' }, fake)
    expect(response.status).toBe(413)
    expect(fake).not.toHaveBeenCalled()
  })
  it('does not cache failures, truncated generations or wrong-sense outputs and allows retry', async () => {
    const input = seeds().map(sense => ({ ...sense, definition: sense.definition + ' Retry test.' }))
    const fake = vi.fn<typeof fetch>().mockResolvedValueOnce(completion(generated, 'length')).mockResolvedValueOnce(completion([{ ...generated[0]!, id: 'wrong' }])).mockResolvedValueOnce(completion())
    const env = { DEEPSEEK_API_KEY: 'key' }
    expect((await handleLearningContent(request(input), env, fake)).status).toBe(502)
    expect((await handleLearningContent(request(input), env, fake)).status).toBe(502)
    expect((await handleLearningContent(request(input), env, fake)).status).toBe(200)
    expect(fake).toHaveBeenCalledTimes(3)
  })
  it('does not echo network exceptions, credentials or provider error bodies', async () => {
    const fake = vi.fn<typeof fetch>(async () => { throw new Error('DeepSeek secret-key-in-error') })
    const response = await handleLearningContent(request([], 'dedicate'), { DEEPSEEK_API_KEY: 'secret-key-in-error' }, fake)
    expect(response.status).toBe(502)
    expect(await response.text()).not.toContain('secret-key-in-error')
    fake.mockResolvedValueOnce(Response.json({ error: 'raw provider secret' }, { status: 401 }))
    const rejected = await handleLearningContent(request([], 'dedication'), { DEEPSEEK_API_KEY: 'secret-key-in-error' }, fake)
    expect(await rejected.text()).not.toContain('raw provider secret')
  })
})

describe('generated learning material and compatibility', () => {
  it('persists the AI result across requests but invalidates it when the model or seed changes', async () => {
    const input = seeds().map(sense => ({ ...sense, id: sense.id + crypto.randomUUID() }))
    const result = { senses: input.map((sense, index) => ({ ...generated[index]!, id: sense.id })), model: 'model-a', promptVersion: 'v1' }
    const fake = vi.fn<typeof fetch>(async () => Response.json(result))
    vi.stubGlobal('fetch', fake)
    const config = { configured: true, model: 'model-a', promptVersion: 'v1' }
    expect((await generateLearningContent('dedicated', input, config)).senses).toHaveLength(2)
    await generateLearningContent('dedicated', structuredClone(input), config)
    expect(fake).toHaveBeenCalledTimes(1)
    await generateLearningContent('dedicated', input, { ...config, model: 'model-b' })
    expect(fake).toHaveBeenCalledTimes(2)
  })
  it('merges only empty fields by ID and never overwrites user edits or merges meanings', () => {
    const original = seeds()
    original[0]!.exampleText = 'My own dedicated example.'
    const result = mergeGenerated(original, { senses: [...generated].reverse(), model: 'deepseek-chat', promptVersion: 'v1' })
    expect(result[0]!.exampleText).toBe('My own dedicated example.')
    expect(result[0]!.sources.exampleText).toBeUndefined()
    expect(result[1]!.exampleText).toBe('A dedicated server runs one game.')
    expect(result[1]!.sources.exampleText?.name).toBe('DeepSeek AI 生成')
    expect(result.map(sense => sense.id)).toEqual(['devoted', 'specific-purpose'])
    expect(original[1]!.exampleText).toBe('')
  })
  it('never attaches a generated translation to an example edited while generation was pending', () => {
    const requested = seeds()
    const latest = structuredClone(requested)
    latest[0]!.exampleText = 'I wrote a different example.'
    const result = mergeGenerated(latest, { senses: generated, model: 'test', promptVersion: 'v1' }, requested)
    expect(result[0]!.exampleText).toBe('I wrote a different example.')
    expect(result[0]!.exampleTranslation).toBe('')
    expect(result[1]!.exampleTranslation).toBe('一台专用服务器运行一款游戏。')
  })
  it('rejects a translation when AI rewrites an existing dictionary example', () => {
    const requested = seeds()
    requested[0]!.exampleText = 'A dedicated teacher helps her students.'
    const result = mergeGenerated(requested, { senses: generated, model: 'test', promptVersion: 'v1' }, structuredClone(requested))
    expect(result[0]!.exampleText).toBe(requested[0]!.exampleText)
    expect(result[0]!.exampleTranslation).toBe('')
    expect(result[1]!.exampleTranslation).toBe(generated[1]!.exampleTranslation)
  })
  it('keeps legacy word IDs, all three schedules and review history when adding senses, including after reopening', async () => {
    const name = `senses-${crypto.randomUUID()}`
    const repo = new LocalRepository(name)
    try {
      const word = await repo.saveWord({ lemma: 'dedicated', meaningZh: '敬业的', definition: 'Working hard.', exampleText: '', exampleTranslation: '', phonetic: '', tags: ['work'] })
      const before = await repo.snapshot()
      expect(sensesFor(word)[0]).toMatchObject({ id: 'legacy', definition: 'Working hard.' })
      const card = before.cards.find(card => card.cardType === 'spelling')!
      await repo.review({ id: crypto.randomUUID(), cardId: card.id, expectedVersion: 0, reviewedAt: new Date().toISOString(), rating: 3, isCorrect: true, answerText: 'dedicated', responseMs: 900 })
      const reviewed = await repo.snapshot()
      await repo.saveWord({ ...word, senses: seeds(), partOfSpeech: 'adjective' }, word.id, word.updatedAt)
      await repo.close()
      const after = await repo.snapshot()
      expect(after.words[0]!.id).toBe(word.id)
      expect(after.words[0]!.senses).toHaveLength(2)
      expect(after.cards).toEqual(reviewed.cards)
      expect(after.events).toEqual(reviewed.events)
      const backup = createBackup(after)
      expect(backup.schemaVersion).toBe(2)
      expect(backup.words[0]!.senses).toHaveLength(2)
    } finally { await repo.close() }
  })
  it('strips restricted material from every exported sense, including AI derived from MW, while preserving open material', async () => {
    const repo = new LocalRepository(`sense-export-${crypto.randomUUID()}`)
    try {
      const input = seeds()
      input[0]!.sources.definition = { name: 'Merriam-Webster', url: 'https://dictionaryapi.com/', exportable: false }
      const senses = mergeGenerated(input, { senses: generated, model: 'deepseek-chat', promptVersion: 'v1' })
      const word = await repo.saveWord({ lemma: 'dedicated', meaningZh: '敬业的', definition: 'Working hard.', exampleText: '', exampleTranslation: '', phonetic: '', tags: [], senses })
      const exported = createBackup({ words: [word], cards: [], events: [] }).words[0]!
      expect(exported.senses![0]!.definition).toBe('')
      expect(exported.senses![0]!.exampleText).toBe('')
      expect(exported.senses![1]!.exampleText).toBe('A dedicated server runs one game.')
      expect(word.senses![0]!.exampleText).toBe('She is a dedicated game developer.')
    } finally { await repo.close() }
  })
})
