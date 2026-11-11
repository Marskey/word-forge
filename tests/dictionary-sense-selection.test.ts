import { describe, expect, it, vi } from 'vitest'
import { handleLookup } from '../server/lookup'
import { parseKaikki } from '../server/providers/kaikki'
import { parseMwContent } from '../server/providers/mw-content'
import type { LookupEntry } from '../src/domain/content'
import { LocalRepository } from '../src/adapters/database'
import { createBackup } from '../src/adapters/backup'
import { validateSnapshot } from '../src/domain/import-data'
import { senseFromEntry } from '../src/domain/senses'

const adjectiveSenses = Array.from({ length: 10 }, (_, index) => ({
  definition: `Adjective meaning ${index + 1}.`,
  example: `Adjective example ${index + 1}.`,
}))
const groups = [
  { pos: 'adjective', senses: adjectiveSenses },
  { pos: 'adverb', senses: [{ definition: 'Exactly.', example: 'The journey took two hours flat.' }] },
  { pos: 'noun', senses: [{ definition: 'An apartment.', example: 'They live in a flat.' }] },
  { pos: 'verb', senses: [{ definition: 'To make flat.', example: 'Flat the surface.' }] },
]
const mw = groups.map((group, index) => ({
  meta: { id: `flat:${index + 1}` }, hwi: { hw: 'flat' }, fl: group.pos,
  def: [{ sseq: group.senses.map(sense => [['sense', {
    dt: [['text', `{bc}${sense.definition}`], ['vis', [{ t: sense.example }]]],
  }]]) }],
}))
const open = groups.map(group => JSON.stringify({
  word: 'flat', lang_code: 'en', pos: group.pos === 'adjective' ? 'adj' : group.pos === 'adverb' ? 'adv' : group.pos,
  senses: group.senses.map(sense => ({ glosses: [sense.definition], examples: [{ type: 'example', text: sense.example }] })),
})).join('\n')

function expectNoun(entries: LookupEntry[]) {
  expect(entries.find(entry => entry.partOfSpeech === 'noun')).toMatchObject({
    definition: 'An apartment.', exampleText: 'They live in a flat.',
  })
}

describe('dictionary part-of-speech coverage', () => {
  it.each(['learners', 'collegiate', 'sd3'] as const)('returns all MW %s senses in dictionary order, including later parts of speech', product => {
    const entries = parseMwContent(mw, 'flat', product)
    expect(entries).toHaveLength(13)
    expect(new Set(entries.map(entry => entry.partOfSpeech))).toEqual(new Set(['adjective', 'adverb', 'noun', 'verb']))
    expect(entries.map(entry => entry.definition)).toEqual(groups.flatMap(group => group.senses.map(sense => sense.definition)))
    expectNoun(entries)
  })

  it('returns all Wiktionary senses in dictionary order, including later parts of speech', () => {
    const entries = parseKaikki(open, 'flat')
    expect(entries).toHaveLength(13)
    expect(new Set(entries.map(entry => entry.partOfSpeech))).toEqual(new Set(['adj', 'adv', 'noun', 'verb']))
    expectNoun(entries)
  })

  it.each([true, false])('returns noun content through the lookup API with MW configured=%s', async configured => {
    const fetcher = vi.fn<typeof fetch>(async input => {
      const hostname = new URL(String(input)).hostname
      if (hostname === 'www.dictionaryapi.com') return Response.json(mw)
      if (hostname === 'kaikki.org') return new Response(open)
      return new Response(null, { status: 404 })
    })
    const response = await handleLookup(new Request('https://app.test/api/dictionary?word=flat'), fetcher,
      configured ? { MERRIAM_WEBSTER_LEARNERS_API_KEY: 'test-secret' } : {})
    expect(response.status).toBe(200)
    const result = await response.json()
    expectNoun(result.entries)
    expect(result.entries).toHaveLength(13)
  })

  it('preserves every sense through saving, reopening and backup validation', async () => {
    const name = `all-senses-${crypto.randomUUID()}`
    const repository = new LocalRepository(name)
    const entries = parseMwContent(mw, 'flat', 'learners')
    const senses = entries.map(senseFromEntry)
    try {
      const word = await repository.saveWord({ ...entries[0]!, meaningZh: '平坦的', tags: [], senses })
      const reopened = new LocalRepository(name)
      try {
        const snapshot = await reopened.snapshot()
        expect(snapshot.words.find(value => value.id === word.id)?.senses).toEqual(senses)
        const backup = createBackup(snapshot)
        expect(validateSnapshot(backup).words[0]?.senses).toEqual(senses)
      } finally { await reopened.close() }
    } finally { await repository.close() }
  })
})
