import { afterEach, describe, expect, it, vi } from 'vitest'
import { handleLearningContent, type GeneratedSense } from '../server/learning-content'
import { generateLearningContent, generateMwPhonetic, mergeGenerated } from '../src/adapters/learning-content'
import { needsAiCompletion, sensesFor } from '../src/domain/senses'
import { LocalRepository } from '../src/adapters/database'
import { createBackup } from '../src/adapters/backup'
import type { WordSense } from '../src/domain/content'
vi.mock('../src/adapters/supabase', () => ({ getCloudClient: () => ({ auth: { getSession: async () => ({ data: { session: { access_token: 'test-user-token', user: { id: 'test-user' } } }, error: null }) } }) }))

// Provider/output tests isolate the access boundary. ai-access.test exercises
// the real handler + Supabase SDK and proves unauthorized requests never bill.
vi.mock('../server/ai-access', async importOriginal => ({ ...await importOriginal<typeof import('../server/ai-access')>(),
  requireAiUser: vi.fn(async () => ({ id: 'owner', email: 'owner@example.com' })) }))

const generated: GeneratedSense[] = [
  { id: 'devoted', partOfSpeech: 'adjective', definition: 'Working hard because you care about something.', meaningZh: '敬业的；专注的', exampleText: 'She is a dedicated game developer.', exampleTranslation: '她是一名敬业的游戏开发者。', priority: 'core' },
  { id: 'specific-purpose', partOfSpeech: 'adjective', definition: 'Used for one particular purpose.', meaningZh: '专用的', exampleText: 'A dedicated server runs one game.', exampleTranslation: '一台专用服务器运行一款游戏。', priority: 'core' },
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
      expect(payload.thinking).toEqual({ type: 'disabled' })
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
  it('accepts more than twelve supplied senses and more than six unseeded results', async () => {
    const output = Array.from({ length: 20 }, (_, index) => ({ ...generated[0]!, id: `unlimited-${index}` }))
    const fake = vi.fn<typeof fetch>(async () => completion(output))
    const env = { DEEPSEEK_API_KEY: 'key', DEEPSEEK_MODEL: 'unlimited-server' }
    for (const input of [output, []]) {
      const response = await handleLearningContent(request(input, 'flat'), env, fake)
      expect(response.status).toBe(200)
      expect((await response.json()).senses).toEqual(output)
    }
    expect(fake).toHaveBeenCalledTimes(2)
  })
  it('does not cache failures, truncated generations or wrong-sense outputs and allows retry', async () => {
    const input = seeds().map(sense => ({ ...sense, definition: sense.definition + ' Retry test.' }))
    const fake = vi.fn<typeof fetch>().mockResolvedValueOnce(completion(generated, 'length')).mockResolvedValueOnce(completion(generated, 'length')).mockResolvedValueOnce(completion([{ ...generated[0]!, id: 'wrong' }])).mockResolvedValueOnce(completion())
    const env = { DEEPSEEK_API_KEY: 'key' }
    expect((await handleLearningContent(request(input), env, fake)).status).toBe(502)
    expect((await handleLearningContent(request(input), env, fake)).status).toBe(502)
    expect((await handleLearningContent(request(input), env, fake)).status).toBe(200)
    expect(fake).toHaveBeenCalledTimes(4)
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
  it('completes every sense in batches without truncating the aggregate result', async () => {
    const input: WordSense[] = Array.from({ length: 25 }, (_, index) => ({ ...seeds()[0]!, id: `batch-${index}` }))
    const fake = vi.fn<typeof fetch>(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { senses: GeneratedSense[] }
      expect(new TextEncoder().encode(String(init?.body)).byteLength).toBeLessThanOrEqual(32000)
      return Response.json({ senses: body.senses.map(sense => ({ ...generated[0]!, id: sense.id })), model: 'batched', promptVersion: 'v1' })
    })
    vi.stubGlobal('fetch', fake)
    const config = { configured: true, model: 'batched', promptVersion: 'v1' }
    const result = await generateLearningContent('flat', input, config)
    expect(result.senses.map(sense => sense.id)).toEqual(input.map(sense => sense.id))
    expect(fake.mock.calls.length).toBeGreaterThan(1)
    await generateLearningContent('flat', input, config)
    expect(fake.mock.calls).toHaveLength(5)
  })
  it('splits large sense text by request bytes and stops subsequent batches on cancellation', async () => {
    const input: WordSense[] = Array.from({ length: 15 }, (_, index) => ({ ...seeds()[0]!, id: `large-${index}`,
      definition: '大'.repeat(1000), meaningZh: '中'.repeat(500), exampleText: '文'.repeat(2000), exampleTranslation: '译'.repeat(2000) }))
    const controller = new AbortController()
    const fake = vi.fn<typeof fetch>(async (_url, init) => {
      expect(new TextEncoder().encode(String(init?.body)).byteLength).toBeLessThanOrEqual(32000)
      const body = JSON.parse(String(init?.body)) as { senses: GeneratedSense[] }
      expect(body.senses).toHaveLength(1)
      controller.abort()
      return Response.json({ senses: body.senses, model: 'large-batched', promptVersion: 'v1' })
    })
    vi.stubGlobal('fetch', fake)
    await expect(generateLearningContent('flat', input, { configured: true, model: 'large-batched', promptVersion: 'v1' }, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(fake).toHaveBeenCalledTimes(1)
  })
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
  it('retranslates untouched legacy Chinese without sending old mistranslations, and caches the result', async () => {
    const legacy = { name: 'MyMemory 自动翻译', url: 'https://mymemory.translated.net/' }
    const input: WordSense[] = generated.map(sense => ({ ...sense, meaningZh: '旧的错误意思', exampleTranslation: '旧的错误译文',
      sources: { meaningZh: legacy, exampleTranslation: legacy, definition: { name: 'Merriam-Webster Learners Dictionary', url: 'https://dictionaryapi.com/', exportable: false } } }))
    const before = structuredClone(input)
    const config = { configured: true, model: 'translation-test-model', promptVersion: 'translation-test-v1' }
    const result = { senses: [...generated].reverse(), model: config.model, promptVersion: config.promptVersion }
    const fake = vi.fn<typeof fetch>(async () => Response.json(result))
    vi.stubGlobal('fetch', fake)
    expect(input.every(needsAiCompletion)).toBe(true)
    await generateLearningContent('dedicated', input, config)
    const sent = JSON.parse(String(fake.mock.calls[0]![1]!.body))
    expect(sent.senses.map((sense: GeneratedSense) => [sense.meaningZh, sense.exampleTranslation])).toEqual([['', ''], ['', '']])
    expect(sent.senses.map((sense: GeneratedSense) => sense.definition)).toEqual(generated.map(sense => sense.definition))
    expect(sent.lemma).toBe('dedicated')
    const merged = mergeGenerated(input, result, before)
    expect(merged.map(sense => sense.meaningZh)).toEqual(generated.map(sense => sense.meaningZh))
    expect(merged.map(sense => sense.exampleTranslation)).toEqual(generated.map(sense => sense.exampleTranslation))
    expect(merged[0]!.sources.meaningZh).toMatchObject({ name: 'DeepSeek AI 生成', exportable: false })
    expect(merged[1]!.sources.exampleTranslation).toMatchObject({ name: 'DeepSeek AI 生成', exportable: false })
    expect(merged.some(needsAiCompletion)).toBe(false)
    expect(input).toEqual(before)
    await generateLearningContent('dedicated', structuredClone(input), config)
    expect(fake).toHaveBeenCalledTimes(1)
  })
  it('preserves personal and dictionary translations, including legacy translations edited during a request', async () => {
    const legacy = { name: 'MyMemory 自动翻译', url: 'https://mymemory.translated.net/' }
    const input: WordSense[] = generated.map(sense => ({ ...sense, meaningZh: '自己的释义', exampleTranslation: '词典的译文',
      sources: { meaningZh: { ...legacy, modified: true }, exampleTranslation: { name: 'Wiktionary', url: 'https://en.wiktionary.org/' } } }))
    const fake = vi.fn<typeof fetch>(async () => Response.json({ senses: generated, model: 'protected-translations', promptVersion: 'v1' }))
    vi.stubGlobal('fetch', fake)
    await generateLearningContent('dedicated', input, { configured: true, model: 'protected-translations', promptVersion: 'v1' })
    expect(JSON.parse(String(fake.mock.calls[0]![1]!.body)).senses[0]).toMatchObject({ meaningZh: '自己的释义', exampleTranslation: '词典的译文' })
    expect(input.some(needsAiCompletion)).toBe(false)
    const result = { senses: generated, model: 'test', promptVersion: 'v1' }
    expect(mergeGenerated(input, result, structuredClone(input))).toMatchObject(input)
    const requested: WordSense[] = generated.map(sense => ({ ...sense, sources: { meaningZh: { ...legacy }, exampleTranslation: { ...legacy } } }))
    const current = structuredClone(requested)
    // Even typing then undoing to the same text establishes a personal edit.
    current[0]!.sources.meaningZh!.modified = true
    current[1]!.sources.exampleTranslation!.modified = true
    const merged = mergeGenerated(current, result, requested)
    expect(merged[0]!.sources.meaningZh).toEqual(current[0]!.sources.meaningZh)
    expect(merged[1]!.sources.exampleTranslation).toEqual(current[1]!.sources.exampleTranslation)
    expect(merged[0]!.sources.exampleTranslation?.name).toBe('DeepSeek AI 生成')
    expect(merged[1]!.sources.meaningZh?.name).toBe('DeepSeek AI 生成')
  })
  it('keeps old translations on generation failure and rejects a mismatched English source on replacement', async () => {
    const legacy = { name: 'MyMemory 自动翻译', url: 'https://mymemory.translated.net/' }
    const input: WordSense[] = [{ ...generated[0]!, meaningZh: '旧的错误意思', exampleTranslation: '旧的错误译文', sources: { meaningZh: legacy, exampleTranslation: legacy } }]
    const before = structuredClone(input)
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => Response.json({ error: 'DeepSeek 暂不可用' }, { status: 502 })))
    await expect(generateLearningContent('dedicated', input, { configured: true, model: 'failed-translation', promptVersion: 'v1' })).rejects.toThrow('DeepSeek 暂不可用')
    expect(input).toEqual(before)
    const result = { senses: [{ ...generated[0]!, definition: 'Used for one particular purpose.', exampleText: 'Another sentence.' }], model: 'test', promptVersion: 'v1' }
    expect(mergeGenerated(input, result, before)).toEqual(before)
    const changed = structuredClone(input)
    changed[0]!.definition = 'My revised definition.'
    expect(mergeGenerated(changed, { ...result, senses: generated }, before)).toEqual(changed)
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
  it('preserves every exported sense, including AI derived from MW and source metadata', async () => {
    const repo = new LocalRepository(`sense-export-${crypto.randomUUID()}`)
    try {
      const input = seeds()
      input[0]!.sources.definition = { name: 'Merriam-Webster', url: 'https://dictionaryapi.com/', exportable: false }
      const senses = mergeGenerated(input, { senses: generated, model: 'deepseek-chat', promptVersion: 'v1' })
      const word = await repo.saveWord({ lemma: 'dedicated', meaningZh: '敬业的', definition: 'Working hard.', exampleText: '', exampleTranslation: '', phonetic: '', tags: [], senses })
      const exported = createBackup({ words: [word], cards: [], events: [] }).words[0]!
      expect(exported.senses).toEqual(word.senses)
      expect(exported.senses![1]!.exampleText).toBe('A dedicated server runs one game.')
      expect(word.senses![0]!.exampleText).toBe('She is a dedicated game developer.')
    } finally { await repo.close() }
  })
})

describe('DeepSeek MW reference pronunciation', () => {
  const phonetic = { lemma: 'commuter', notation: 'mw', transcription: 'kə-ˈmyü-tər' }
  const phoneticRequest = () => new Request('https://wordforge.test/api/learning-content', { method: 'POST', body: JSON.stringify({ lemma: 'commuter', senses: [], task: 'mw-phonetic' }) })
  const response = (value: unknown) => Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }] })
  it('generates only a reference for the requested word, caches it and never returns invented audio or authority', async () => {
    const fake = vi.fn<typeof fetch>(async (_input, init) => {
      const body = JSON.parse(String(init?.body))
      expect(body.messages[0].content).toContain('not IPA and not NOAD')
      expect(JSON.parse(body.messages[1].content)).toEqual({ lemma: 'commuter' })
      return response({ ...phonetic, audio: 'https://invented.test/commuter.mp3', source: 'Merriam-Webster' })
    })
    const env = { DEEPSEEK_API_KEY: 'hidden-key', DEEPSEEK_MODEL: 'phonetic-cache-test' }
    const result = await (await handleLearningContent(phoneticRequest(), env, fake)).json()
    expect(result.phonetic).toEqual(phonetic)
    expect(result.senses).toEqual([])
    expect(JSON.stringify(result)).not.toMatch(/invented|hidden-key|Merriam-Webster/)
    await handleLearningContent(phoneticRequest(), env, fake)
    expect(fake).toHaveBeenCalledTimes(1)
  })
  it('rejects IPA, a different word and a suffix-only or empty response; failed results can be retried', async () => {
    const fake = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response({ ...phonetic, transcription: 'kəˈmjuːtɚ' }))
      .mockResolvedValueOnce(response({ ...phonetic, lemma: 'commute' }))
      .mockResolvedValueOnce(response({ ...phonetic, transcription: '-tər' }))
      .mockResolvedValueOnce(response({ ...phonetic, transcription: '' }))
      .mockResolvedValueOnce(response(phonetic))
    const env = { DEEPSEEK_API_KEY: 'key', DEEPSEEK_MODEL: 'phonetic-retry-test' }
    for (let i = 0; i < 4; i++) expect((await handleLearningContent(phoneticRequest(), env, fake)).status).toBe(502)
    expect((await handleLearningContent(phoneticRequest(), env, fake)).status).toBe(200)
    expect(fake).toHaveBeenCalledTimes(5)
  })
  it('persists validated references in the browser cache with separate model/task keys and explicit AI credits', async () => {
    const fake = vi.fn<typeof fetch>(async () => Response.json({ senses: [], phonetic, model: 'reference-client', promptVersion: 'mw-v1' }))
    vi.stubGlobal('fetch', fake)
    const config = { configured: true, model: 'reference-client', promptVersion: 'mw-v1' }
    const result = await generateMwPhonetic('commuter', config)
    expect(result).toMatchObject({ ...phonetic, credit: { name: 'DeepSeek AI 生成', note: expect.stringContaining('非 MW 官方内容') } })
    await generateMwPhonetic('commuter', config)
    expect(fake).toHaveBeenCalledTimes(1)
    expect(JSON.parse(String(fake.mock.calls[0]![1]!.body))).toEqual({ lemma: 'commuter', senses: [], task: 'mw-phonetic' })
    await generateMwPhonetic('commuter', { ...config, model: 'reference-client-next' })
    expect(fake).toHaveBeenCalledTimes(2)
  })
  it('retries a truncated phonetic response once with more room and caches only the complete result', async () => {
    const fake = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ choices: [{ finish_reason: 'length', message: { content: '{"lemma":"commuter"', reasoning_content: 'private reasoning' } }] }))
      .mockResolvedValueOnce(response(phonetic))
    const env = { DEEPSEEK_API_KEY: 'key', DEEPSEEK_MODEL: 'phonetic-length-test' }
    const result = await handleLearningContent(phoneticRequest(), env, fake)
    expect(result.status).toBe(200)
    expect((await result.json()).phonetic).toEqual(phonetic)
    const payloads = fake.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))
    expect(payloads).toHaveLength(2)
    expect(payloads[0].max_tokens).toBeGreaterThan(300)
    expect(payloads[1].max_tokens).toBeGreaterThan(payloads[0].max_tokens)
    expect(payloads.every(payload => payload.thinking.type === 'disabled')).toBe(true)
    expect(JSON.stringify(payloads)).not.toContain('private reasoning')
    await handleLearningContent(phoneticRequest(), env, fake)
    expect(fake).toHaveBeenCalledTimes(2)
  })
  it('retries blank JSON output but never accepts repeated truncation or provider filtering as a complete result', async () => {
    const blank = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ choices: [{ finish_reason: 'stop', message: { content: '   ' } }] })).mockResolvedValueOnce(response(phonetic))
    expect((await handleLearningContent(phoneticRequest(), { DEEPSEEK_API_KEY: 'key', DEEPSEEK_MODEL: 'phonetic-blank-test' }, blank)).status).toBe(200)
    expect(blank).toHaveBeenCalledTimes(2)
    const truncated = vi.fn<typeof fetch>(async () => Response.json({ choices: [{ finish_reason: 'length', message: { content: JSON.stringify(phonetic) } }] }))
    const result = await handleLearningContent(phoneticRequest(), { DEEPSEEK_API_KEY: 'key', DEEPSEEK_MODEL: 'phonetic-exhausted-test' }, truncated)
    expect(result.status).toBe(502)
    expect(await result.json()).toMatchObject({ code: 'ai-output-truncated', error: expect.stringContaining('输出长度上限') })
    expect(truncated).toHaveBeenCalledTimes(2)
    const filtered = vi.fn<typeof fetch>(async () => Response.json({ choices: [{ finish_reason: 'content_filter', message: { content: '' } }] }))
    const rejected = await handleLearningContent(phoneticRequest(), { DEEPSEEK_API_KEY: 'key', DEEPSEEK_MODEL: 'phonetic-filter-test' }, filtered)
    expect(await rejected.json()).toMatchObject({ code: 'ai-content-filtered' })
    expect(filtered).toHaveBeenCalledTimes(1)
  })
})
