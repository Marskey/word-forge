import { describe, expect, it, vi } from 'vitest'
import { parseMwContent, parseMwHeadwords, parseMwWordForms } from '../server/providers/mw-content'
import { handleLookup } from '../server/lookup'
import { validateWordForms } from '../src/domain/word-forms'
import { LocalRepository } from '../src/adapters/database'
import { createBackup } from '../src/adapters/backup'
import { lookupFixture, rawMeditate } from './fixtures/dictionary'
import { familyFormsFor } from '../src/domain/word-family'
import type { Word } from '../src/domain/models'

const family = [{ meta: { id: 'dedicate', stems: ['dedicate', 'dedicated', 'unrelated search term'] }, hwi: { hw: 'ded*i*cate' }, fl: 'verb',
  ins: [{ if: 'ded*i*cat*ed', il: 'past and past participle' }, { if: 'ded*i*cat*ing' }, { ifc: '-s' }, { if: 'ded*i*cat*ed' }],
  uros: [{ ure: 'ded*i*ca*tion', fl: 'noun', ins: [{ if: 'ded*i*ca*tions', il: 'plural' }] }],
  def: [{ sseq: [[['sense', { dt: [['text', '{bc}to give your time to something important'], ['vis', [{ t: 'I dedicate an hour to learning.' }]]] }]]] }],
}]
const forms = () => parseMwWordForms(family, 'dedicate', 'learners')

describe('MW inflections and related words', () => {
  it('reads full inflections and undefined run-ons, retains labels/POS, skips cutbacks and search stems', () => {
    const result = forms()
    expect(result.map(form => form.lemma)).toEqual(['dedicated', 'dedicating', 'dedication'])
    expect(result[0]).toMatchObject({ relation: 'inflection', label: 'past and past participle', partOfSpeech: 'verb', source: { name: 'Merriam-Webster Learners Dictionary', exportable: false } })
    expect(result[1]!.label).toBe('') // No guessed tense from position or suffix.
    expect(result[2]).toMatchObject({ relation: 'derived', partOfSpeech: 'noun' })
    expect(parseMwWordForms(['dedication'], 'dedicate', 'learners')).toEqual([])
    expect(parseMwWordForms(family, 'unrelated search term', 'learners')).toEqual([])
  })
  it('finds the base word for an exact inflected form without copying base definitions', () => {
    expect(parseMwWordForms(family, 'dedicated', 'learners')[0]).toMatchObject({ lemma: 'dedicate', relation: 'base' })
    expect(parseMwContent(family, 'dedicated', 'learners')).toEqual([])
    const derived = parseMwWordForms(family, 'dedication', 'learners')
    expect(derived.map(form => form.lemma)).toEqual(['dedicate', 'dedications'])
    expect(derived[1]).toMatchObject({ relation: 'inflection', partOfSpeech: 'noun', label: 'plural' })
  })
  it('keeps commuter as a derivative to collect, while commute stays a family reference', () => {
    const raw = [{ meta: { id: 'commute', stems: ['commute', 'commuter', 'commuted'] }, hwi: { hw: 'com*mute' }, fl: 'verb',
      shortdef: ['to travel regularly to and from work'], ins: [{ if: 'com*mut*ed', il: 'past and past participle' }], uros: [{ ure: 'com*mut*er', fl: 'noun' }] }]
    expect(parseMwWordForms(raw, 'commute', 'learners')).toEqual(expect.arrayContaining([
      expect.objectContaining({ lemma: 'commuter', relation: 'derived', partOfSpeech: 'noun' }),
      expect.objectContaining({ lemma: 'commuted', relation: 'inflection', partOfSpeech: 'verb' }),
    ]))
    expect(parseMwWordForms(raw, 'commuter', 'learners')).toEqual([expect.objectContaining({ lemma: 'commute', relation: 'base' })])
    expect(parseMwContent(raw, 'commuter', 'learners')).toEqual([])
    expect(parseMwHeadwords(raw, 'commuter', 'learners')).toEqual([])
    // Homograph entries may index the same derivative without repeating uros.
    expect(parseMwHeadwords([...raw, { meta: { id: 'commute:2', stems: ['commuter'] }, hwi: { hw: 'com*mute' }, fl: 'noun' }], 'commuter', 'learners')).toEqual([])
    expect(parseMwHeadwords(raw, 'commuted', 'learners')[0]?.lemma).toBe('commute')
  })
  it('limits untrusted relations and validates stored metadata', () => {
    const raw = [{ ...family[0], ins: Array.from({ length: 80 }, (_, i) => ({ if: 'form' + String.fromCharCode(97 + Math.floor(i / 26), 97 + i % 26) })), uros: [{ ure: 'https://evil.test', fl: 'noun' }] }]
    expect(parseMwWordForms(raw, 'dedicate', 'collegiate')).toHaveLength(40)
    expect(() => validateWordForms([...forms(), forms()[0]!])).toThrow('重复')
    expect(() => validateWordForms([{ ...forms()[0], lemma: '../bad' }])).toThrow('无效')
    expect(() => validateWordForms({})).toThrow('无效')
  })
})

describe('family references from existing words', () => {
  const source = { name: 'Merriam-Webster Learners Dictionary', url: 'https://dictionaryapi.com/', exportable: false }
  function word(lemma: string, wordForms: NonNullable<Word['enrichment']>['wordForms'] = []): Word {
    return { ...lookupFixture.entries[0]!, id: lemma, lemma, partOfSpeech: lemma === 'commute' ? 'verb' : 'noun', tags: [], contentSource: 'dictionary',
      createdAt: '2026-11-06T00:00:00Z', updatedAt: '2026-11-06T00:00:00Z', archivedAt: null,
      enrichment: { lemma, entryId: lemma, sources: {}, wordForms } }
  }
  it('recovers the base from a saved derivative link without creating words or changing data', () => {
    const base = word('commute', [{ lemma: 'commuter', relation: 'derived', partOfSpeech: 'noun', label: '', source }])
    const commuter = word('commuter')
    const words = [base, commuter, word('commutation')]
    const before = structuredClone(words)
    expect(familyFormsFor(commuter, words)).toEqual([{ lemma: 'commute', relation: 'base', partOfSpeech: 'verb', label: '', source }])
    expect(words).toEqual(before)
    expect(familyFormsFor(word('commuter'), [word('commute')])).toEqual([])
  })
  it('shows reverse base links as related without guessing a derivative or participle', () => {
    const commuter = word('commuter', [{ lemma: 'commute', relation: 'base', partOfSpeech: 'verb', label: '', source }])
    commuter.archivedAt = '2026-11-06T12:00:00Z'
    const base = word('commute')
    expect(familyFormsFor(base, [base, commuter])).toEqual([{ lemma: 'commuter', relation: 'related', partOfSpeech: 'noun', label: '', source }])
    base.enrichment!.wordForms = [{ lemma: 'commuter', relation: 'derived', partOfSpeech: 'noun', label: '', source }]
    expect(familyFormsFor(base, [base, commuter])).toEqual(base.enrichment!.wordForms)
  })
  it('ignores source metadata attached to a different spelling', () => {
    const stale = word('commute', [{ lemma: 'commuter', relation: 'derived', partOfSpeech: 'noun', label: '', source }])
    stale.enrichment!.lemma = 'dedicate'
    expect(familyFormsFor(stale, [stale])).toEqual([])
    expect(familyFormsFor(word('commuter'), [stale])).toEqual([])
  })
})

describe('Learners first and related-word persistence', () => {
  it('uses the Learners key for meanings and forms and never sends the Collegiate key there', async () => {
    const fake = vi.fn<typeof fetch>(async input => {
      const url = new URL(String(input))
      if (url.hostname === 'www.dictionaryapi.com') {
        expect(url.pathname).toContain('/references/learners/json/dedicate')
        expect(url.searchParams.get('key')).toBe('learner-key')
        return Response.json(family)
      }
      if (url.hostname === 'kaikki.org') return new Response(null, { status: 404 })
      if (url.hostname === 'api.tatoeba.org') return Response.json({ data: [] })
      return Response.json({ responseStatus: 200, responseData: { translatedText: '投入时间' } })
    })
    const response = await handleLookup(new Request('https://app.test/api/dictionary?word=dedicate'), fake, { MERRIAM_WEBSTER_API_KEY: 'collegiate-key', MERRIAM_WEBSTER_LEARNERS_API_KEY: 'learner-key' })
    const body = await response.json()
    expect(body.entries[0].enrichment.wordForms).toEqual(forms())
    expect(body.entries[0].enrichment.sources.definition.name).toContain('Learners')
    expect(body.wordForms).toEqual(forms())
    expect(JSON.stringify(body)).not.toMatch(/learner-key|collegiate-key/)
  })
  it('retains known relationships when an inflected spelling has no own definition', async () => {
    const fake = vi.fn<typeof fetch>(async input => new URL(String(input)).hostname === 'www.dictionaryapi.com' ? Response.json(family) : new Response(null, { status: 404 }))
    const response = await handleLookup(new Request('https://app.test/api/dictionary?word=dedicated'), fake, { MERRIAM_WEBSTER_LEARNERS_API_KEY: 'learner-key' })
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(body.entries).toEqual([])
    expect(body.wordForms[0]).toMatchObject({ lemma: 'dedicate', relation: 'base' })
    expect(body.warnings.join('')).toContain('Learners 未找到')
  })
  it('on Learners rejection uses the open dictionary with an explicit warning, without silently using Collegiate', async () => {
    const fake = vi.fn<typeof fetch>(async input => {
      const url = new URL(String(input))
      if (url.hostname === 'www.dictionaryapi.com') return new Response('Invalid API key. Not subscribed for this reference.')
      if (url.hostname === 'kaikki.org') return Response.json(rawMeditate)
      return Response.json({ data: [] })
    })
    const body = await (await handleLookup(new Request('https://app.test/api/dictionary?word=meditate'), fake, { MERRIAM_WEBSTER_API_KEY: 'collegiate-key', MERRIAM_WEBSTER_LEARNERS_API_KEY: 'learner-key' })).json()
    expect(body.entries[0].definition).toBe('To think quietly and deeply.')
    expect(body.warnings.join('')).toContain('Learners 释义查询失败')
    expect(fake.mock.calls.filter(([input]) => String(input).includes('/references/'))).toHaveLength(1)
  })
  it('preserves word IDs, schedules and events across metadata updates/reopen; restricted forms stay out of export', async () => {
    const repo = new LocalRepository(`word-forms-${crypto.randomUUID()}`)
    try {
      const entry = lookupFixture.entries[0]!
      const word = await repo.saveWord({ ...entry, tags: [] })
      const before = await repo.snapshot()
      const card = before.cards.find(card => card.cardType === 'spelling')!
      await repo.review({ id: crypto.randomUUID(), cardId: card.id, expectedVersion: card.version, reviewedAt: new Date().toISOString(), isCorrect: true, answerText: 'meditate', rating: 3, responseMs: 600 })
      const reviewed = await repo.snapshot()
      await repo.saveWord({ ...word, enrichment: { ...word.enrichment!, wordForms: forms() } }, word.id, word.updatedAt)
      await repo.close()
      const after = await repo.snapshot()
      expect(after.words[0]!.enrichment!.wordForms).toEqual(forms())
      expect(after.words[0]!.id).toBe(word.id)
      expect(after.cards).toEqual(reviewed.cards)
      expect(after.events).toEqual(reviewed.events)
      expect(createBackup(after).words[0]!.enrichment!.wordForms).toEqual([])
      expect(after.words[0]!.enrichment!.wordForms).toHaveLength(3)
    } finally { await repo.close() }
  })
})
