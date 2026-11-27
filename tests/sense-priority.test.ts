import { afterEach, describe, expect, it, vi } from 'vitest'
import { handleLearningContent, type GeneratedSense } from '../server/learning-content'
import { mergeGenerated } from '../src/adapters/learning-content'
import { groupSenses, needsAiAssistance, primarySenseFor, sensePriorityFor, validateSenses, withPrimarySense } from '../src/domain/senses'
import type { WordSense } from '../src/domain/content'
import { LocalRepository } from '../src/adapters/database'
import { createBackup } from '../src/adapters/backup'
import { validateSnapshot } from '../src/domain/import-data'
import { fromCloudSnapshot, toCloudCard, toCloudEvent, toCloudWord } from '../src/adapters/cloud-repository'

vi.mock('../server/ai-access', async importOriginal => ({ ...await importOriginal<typeof import('../server/ai-access')>(),
  requireAiUser: vi.fn(async () => ({ id: 'owner', email: 'owner@example.com' })) }))
afterEach(() => { vi.restoreAllMocks() })

const generated: GeneratedSense[] = [
  { id: 'nursery', partOfSpeech: 'noun', definition: 'A shallow tray used for young plants.', meaningZh: '育苗浅盘', exampleText: 'Put the young plants in a flat.', exampleTranslation: '把幼苗放在育苗盘里。', priority: 'specialized' },
  { id: 'apartment', partOfSpeech: 'noun', definition: 'An apartment.', meaningZh: '公寓', exampleText: 'She rents a flat.', exampleTranslation: '她租了一套公寓。', priority: 'core' },
  { id: 'dull', partOfSpeech: 'adjective', definition: 'Lacking energy or interest.', meaningZh: '乏味的', exampleText: 'The ending felt flat.', exampleTranslation: '结尾显得乏味。', priority: 'useful' },
]
const seeds = (): WordSense[] => generated.map(sense => ({ ...sense, sources: {} }))
const result = { senses: generated, model: 'priority-test', promptVersion: 'priority-v1' }
const ranked = () => mergeGenerated(seeds(), result, seeds())

describe('AI sense learning priorities', () => {
  it('assesses complete text in the same request and validates the returned levels', async () => {
    const fake = vi.fn<typeof fetch>(async (_url, init) => {
      const body = JSON.parse(String(init?.body))
      expect(body.messages[0].content).toContain('including senses whose text is already complete')
      expect(body.messages[0].content).toContain('Do not impose a quota')
      expect(body.messages[0].content).toContain('flat meaning apartment is core')
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ senses: generated }) } }] })
    })
    const response = await handleLearningContent(new Request('https://app.test/api/learning-content', { method: 'POST', body: JSON.stringify({ lemma: 'flat', senses: seeds() }) }),
      { DEEPSEEK_API_KEY: 'test-secret', DEEPSEEK_MODEL: 'priority-server' }, fake)
    expect(response.status).toBe(200)
    expect((await response.json()).senses).toEqual(generated)
    expect(fake).toHaveBeenCalledTimes(1)
  })

  it.each([undefined, 'frequent', 1, null])('rejects an absent or invalid AI priority: %s', async priority => {
    const fake = vi.fn<typeof fetch>(async () => Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ senses: [{ ...generated[0], priority }] }) } }] }))
    const response = await handleLearningContent(new Request('https://app.test/api/learning-content', { method: 'POST', body: JSON.stringify({ lemma: 'flat', senses: [] }) }),
      { DEEPSEEK_API_KEY: 'test-secret', DEEPSEEK_MODEL: `priority-invalid-${String(priority)}` }, fake)
    expect(response.status).toBe(502)
    expect((await response.json()).error).toContain('学习优先级')
  })

  it('merges recommendations by sense ID while preserving dictionary and personal text', () => {
    const input = seeds()
    const before = structuredClone(input)
    const senses = mergeGenerated(input, { ...result, senses: [...generated].reverse() }, structuredClone(input))
    expect(senses).toMatchObject(input)
    expect(senses.map(sense => sense.learningPriority?.level)).toEqual(['specialized', 'core', 'useful'])
    expect(senses[1]?.learningPriority?.source).toMatchObject({ name: 'DeepSeek AI 生成', note: expect.stringContaining('非使用频率统计') })
    expect(input).toEqual(before)
    expect(input.every(needsAiAssistance)).toBe(true)
    expect(senses.some(needsAiAssistance)).toBe(false)
  })

  it('shows core and unassessed senses, keeping every other sense available in priority order', () => {
    const senses = [...ranked(), { ...seeds()[0]!, id: 'legacy' }]
    const grouped = groupSenses(senses)
    expect(grouped.visible.map(item => item.sense.id)).toEqual(['apartment', 'legacy'])
    expect(grouped.other.map(item => item.sense.id)).toEqual(['dull', 'nursery'])
    expect([...grouped.visible, ...grouped.other]).toHaveLength(senses.length)
    expect(grouped.visible[0]?.index).toBe(1)
    const allSpecialized = groupSenses([ranked()[0]!])
    expect(allSpecialized.visible).toHaveLength(1)
    expect(allSpecialized.other).toHaveLength(0)
  })

  it('does not reuse a recommendation for an edited definition or part of speech', () => {
    const sense = ranked()[0]!
    for (const changed of [{ ...sense, definition: 'A completely new meaning.' }, { ...sense, partOfSpeech: 'verb' }]) {
      expect(sensePriorityFor(changed)).toBeUndefined()
      expect(needsAiAssistance(changed)).toBe(true)
      expect(groupSenses([changed]).visible).toHaveLength(1)
    }
    const input = seeds()
    const changed = structuredClone(input)
    changed[0]!.definition = 'A personal meaning.'
    expect(mergeGenerated(changed, result, input)[0]?.learningPriority).toBeUndefined()
    expect(mergeGenerated(input, { ...result, senses: [{ ...generated[0]!, definition: 'A rewritten meaning.' }] }, input)[0]?.learningPriority).toBeUndefined()
  })

  it('aligns the primary fields and provenance without losing senses or changing the selected pronunciation', () => {
    const senses = ranked()
    const oldCredit = { name: 'Old sense', url: 'https://example.test/old' }
    const mainCredit = { name: 'Main sense', url: 'https://example.test/main' }
    senses[1]!.sources.definition = mainCredit
    const draft = { ...senses[0]!, lemma: 'flat', phonetic: 'flat', tags: ['personal'], senses,
      enrichment: { lemma: 'flat', entryId: 'nursery', sources: { definition: oldCredit, exampleTranslation: oldCredit,
        phonetic: { name: 'Personal phonetic', url: 'https://example.test/pronunciation' } } } }
    const before = structuredClone(draft)
    expect(primarySenseFor(draft).id).toBe('apartment')
    const normalized = withPrimarySense(draft)
    expect(normalized).toMatchObject({ partOfSpeech: 'noun', definition: senses[1]!.definition, meaningZh: '公寓',
      exampleText: senses[1]!.exampleText, exampleTranslation: senses[1]!.exampleTranslation, phonetic: draft.phonetic, tags: draft.tags })
    expect(normalized.senses.map(sense => sense.id)).toEqual(['apartment', 'nursery', 'dull'])
    expect(normalized.enrichment.sources).toEqual({ definition: mainCredit, phonetic: draft.enrichment.sources.phonetic })
    expect(normalized.senses.find(sense => sense.id === 'nursery')).toEqual(senses[0])
    expect(draft).toEqual(before)
    expect(withPrimarySense(normalized)).toEqual(normalized)
  })

  it('keeps unassessed dictionary order and uses the visible fallback when no sense is core', () => {
    const senses = seeds()
    const draft = { ...senses[0]!, lemma: 'flat', phonetic: '', tags: [], senses }
    expect(withPrimarySense(draft).senses).toEqual(senses)
    const assessed = ranked().filter(sense => sensePriorityFor(sense) !== 'core')
    expect(primarySenseFor({ ...draft, senses: assessed }).id).toBe('dull')
    const legacy = { ...draft, senses: undefined }
    expect(withPrimarySense(legacy)).toBe(legacy)
    expect(primarySenseFor(legacy).meaningZh).toBe(legacy.meaningZh)
  })

  it('keeps the manually chosen specialist sense first through AI assessment and summary normalization', () => {
    const senses = ranked().map(sense => ({ ...sense, isPrimary: sense.id === 'nursery' }))
    const grouped = groupSenses(senses)
    expect(grouped.visible.map(item => item.sense.id)).toEqual(['nursery', 'apartment'])
    expect(grouped.other.map(item => item.sense.id)).toEqual(['dull'])
    const assessed = mergeGenerated(senses, result, senses)
    const draft = { ...senses[1]!, lemma: 'flat', phonetic: '', tags: [], senses: assessed }
    expect(primarySenseFor(draft).id).toBe('nursery')
    expect(withPrimarySense(draft).meaningZh).toBe('育苗浅盘')
    expect(withPrimarySense(draft).senses[0]?.isPrimary).toBe(true)
    expect(sensePriorityFor(assessed[0]!)).toBe('specialized')
  })

  it('preserves recommendation metadata through save, reopen, export and import validation', async () => {
    const repository = new LocalRepository(`priority-${crypto.randomUUID()}`)
    try {
      const senses = ranked()
      const first = senses[0]!
      const word = await repository.saveWord({ ...first, lemma: 'flat', phonetic: '', tags: [], senses })
      await repository.close()
      const snapshot = await repository.snapshot()
      expect(snapshot.words.find(item => item.id === word.id)?.senses).toEqual(senses)
      expect(validateSnapshot(createBackup(snapshot)).words[0]?.senses).toEqual(senses)
      const invalid = structuredClone(senses)
      Reflect.set(invalid[0]!.learningPriority!, 'level', 'made-up-frequency')
      expect(() => validateSenses(invalid)).toThrow('优先级')
    } finally { await repository.close() }
  })

  it('persists the manual choice through reopening, cloud serialization and backup without resetting reviews', async () => {
    const repository = new LocalRepository(`manual-primary-${crypto.randomUUID()}`)
    try {
      const senses = ranked()
      const word = await repository.saveWord(withPrimarySense({ ...senses[0]!, lemma: 'flat', phonetic: '', tags: [], senses }))
      const snapshot = await repository.snapshot()
      const card = snapshot.cards.find(card => card.cardType === 'spelling')!
      await repository.review({ id: crypto.randomUUID(), cardId: card.id, expectedVersion: 0, rating: 3, isCorrect: true,
        answerText: 'flat', responseMs: 100, reviewedAt: new Date().toISOString() })
      const before = await repository.snapshot()
      const selected = withPrimarySense({ ...word, senses: senses.map(sense => ({ ...sense, isPrimary: sense.id === 'nursery' })) })
      await repository.saveWord(selected, word.id, word.updatedAt)
      await repository.close()
      const after = await repository.snapshot()
      expect(after.cards).toEqual(before.cards)
      expect(after.events).toEqual(before.events)
      const backup = validateSnapshot(createBackup(after))
      const cloud = fromCloudSnapshot({ words: after.words.map(toCloudWord), cards: after.cards.map(toCloudCard), events: after.events.map(toCloudEvent) })
      for (const data of [after, backup, cloud]) {
        expect(data.words[0]?.senses?.[0]?.isPrimary).toBe(true)
        expect(primarySenseFor(data.words[0]!).id).toBe('nursery')
        expect(data.words[0]?.meaningZh).toBe('育苗浅盘')
      }
    } finally { await repository.close() }
  })

  it('rejects malformed or multiple primary selections', () => {
    expect(() => validateSenses(seeds().map(sense => ({ ...sense, isPrimary: true })))).toThrow('只能选择一个')
    expect(() => validateSenses([{ ...seeds()[0], isPrimary: 'true' }])).toThrow('标记无效')
  })
})
