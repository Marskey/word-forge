import { describe, expect, it, vi } from 'vitest'
import { lookupFrequency } from '../server/word-frequency'
import { handleLookup } from '../server/lookup'
import { frequencyFor, frequencyLevel, validateWordFrequency } from '../src/domain/word-frequency'
import { LocalRepository } from '../src/adapters/database'
import { createBackup } from '../src/adapters/backup'
import { prepareImport } from '../src/adapters/data-transfer'
import { fromCloudSnapshot, toCloudWord, toCloudCard, toCloudEvent } from '../src/adapters/cloud-repository'
import { lookupFixture, rawMeditate } from './fixtures/dictionary'

describe('corpus word frequency', () => {
  it('reads pinned corpus values, including genuinely rare words and exact inflections', () => {
    expect(lookupFrequency(' THE ').zipf).toBe(7.73)
    expect(lookupFrequency('word').zipf).toBe(5.26)
    expect(lookupFrequency('frequency').zipf).toBe(4.36)
    expect(lookupFrequency('meditate').zipf).toBe(3.26)
    expect(lookupFrequency('idempotent').zipf).toBe(1.75)
    expect(lookupFrequency('running').zipf).toBe(5.23)
    expect(lookupFrequency('run').zipf).toBe(5.49)
  })
  it('does not invent a frequency for missing words or phrases from their individual tokens', () => {
    for (const word of ['nonexistentwordzzzz', 'race condition', 'hello world', '__proto__', 'constructorzzzz']) expect(lookupFrequency(word).zipf).toBeNull()
    expect(frequencyLevel(lookupFrequency('nonexistentwordzzzz').zipf).id).toBe('unknown')
  })
  it.each([[5, 'high'], [4.99, 'common'], [4, 'common'], [3.99, 'uncommon'], [3, 'uncommon'], [2.99, 'low'], [1, 'low'], [null, 'unknown']] as const)('classifies %s as %s at the documented boundaries', (zipf, id) => {
    expect(frequencyLevel(zipf).id).toBe(id)
  })
  it('returns frequency independently of dictionary coverage without another upstream request', async () => {
    const missing = vi.fn<typeof fetch>(async () => new Response(null, { status: 404 }))
    const response = await handleLookup(new Request('https://app.test/api/dictionary?word=idempotent'), missing)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ entries: [], frequency: { zipf: 1.75 } })
    expect(missing).toHaveBeenCalledTimes(2)
    const found = vi.fn<typeof fetch>(async input => String(input).includes('kaikki.org') ? Response.json(rawMeditate) : Response.json({ data: [] }))
    const result = await (await handleLookup(new Request('https://app.test/api/dictionary?word=meditate'), found)).json()
    expect(result.frequency).toEqual(lookupFrequency('meditate'))
    expect(result.entries[0].enrichment.frequency).toEqual(result.frequency)
  })
  it('validates metadata and hides frequency attached to a different spelling', () => {
    const frequency = lookupFrequency('meditate')
    expect(validateWordFrequency(frequency)).toEqual(frequency)
    for (const zipf of [undefined, -1, 0, 9, NaN, Infinity, '4.5']) expect(() => validateWordFrequency({ ...frequency, zipf })).toThrow('无效')
    expect(() => validateWordFrequency({ ...frequency, source: { ...frequency.source, url: 'javascript:alert(1)' } })).toThrow('来源')
    expect(() => validateWordFrequency({ ...frequency, dataset: 'ai-generated' })).toThrow('无效')
    expect(frequencyFor({ lemma: 'different', enrichment: { ...lookupFixture.entries[0]!.enrichment, frequency } })).toBeUndefined()
  })
  it('preserves frequency and tags through edits, reopen, cloud serialization and backup/restore without resetting review progress', async () => {
    const repo = new LocalRepository(`word-frequency-${crypto.randomUUID()}`)
    try {
      const word = await repo.saveWord({ ...lookupFixture.entries[0]!, senses: [], tags: ['daily'] })
      const card = (await repo.snapshot()).cards.find(card => card.cardType === 'spelling')!
      await repo.review({ id: crypto.randomUUID(), cardId: card.id, expectedVersion: card.version, reviewedAt: new Date().toISOString(), isCorrect: true, answerText: 'meditate', rating: 3, responseMs: 600 })
      const reviewed = await repo.snapshot()
      const frequency = lookupFrequency(word.lemma)
      await repo.saveWord({ ...word, tags: ['daily', 'work'], enrichment: { ...word.enrichment!, frequency } }, word.id, word.updatedAt)
      await repo.close()
      const saved = await repo.snapshot()
      expect(saved.words[0]!.enrichment!.frequency).toEqual(frequency)
      expect(saved.cards).toEqual(reviewed.cards)
      expect(saved.events).toEqual(reviewed.events)
      const cloud = fromCloudSnapshot({ words: saved.words.map(toCloudWord), cards: saved.cards.map(toCloudCard), events: saved.events.map(toCloudEvent) })
      expect(cloud).toEqual(saved)
      const restored = await prepareImport(JSON.stringify(createBackup(saved)), 'backup.json')
      expect(restored.snapshot).toEqual(saved)
      const bad = createBackup(saved)
      bad.words[0]!.enrichment!.frequency!.zipf = 42
      await expect(prepareImport(JSON.stringify(bad), 'bad.json')).rejects.toThrow('词频')
    } finally { await repo.close() }
  })
})
