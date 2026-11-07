import { describe, expect, it, vi } from 'vitest'
import { parseMwContent, mwPlainText } from '../server/providers/mw-content'
import { handleLookup } from '../server/lookup'
import { parseKaikki } from '../server/providers/kaikki'
import { createBackup } from '../src/adapters/backup'
import { rawMeditate, rawSentences, lookupFixture } from './fixtures/dictionary'
import type { Word } from '../src/domain/models'

const sample = [{ meta: { id: 'meditate' }, hwi: { hw: 'med*i*tate' }, fl: 'verb', def: [{ sseq: [
  [['sense', { sn: '1', dt: [['text', '{bc}to engage in {d_link|contemplation|contemplation} or reflection'], ['vis', [{ t: 'He {it}meditated{/it} long and hard before announcing his decision.' }]]] }]],
  [['sense', { sn: '2', dt: [['text', '{bc}to focus the mind quietly']] }]],
] }] }]
const request = () => new Request('http://localhost/api/dictionary?word=meditate')
const fakeLookup = (mw: unknown = sample, open: unknown = rawMeditate) => vi.fn<typeof fetch>(async input => {
  const url = new URL(String(input))
  if (url.hostname === 'www.dictionaryapi.com') return typeof mw === 'string' ? new Response(mw) : Response.json(mw)
  if (url.hostname === 'kaikki.org') return open === null ? new Response('unavailable', { status: 503 }) : Response.json(open)
  if (url.hostname === 'api.tatoeba.org') return Response.json(rawSentences)
  throw new Error(`Unexpected provider: ${url.hostname}`)
})

describe('dictionary English explanations and sense examples', () => {
  it('parses plain text and illustrations from exactly the same MW sense', () => {
    const result = parseMwContent(sample, 'meditate', 'collegiate')
    expect(result).toHaveLength(2)
    expect(result[0]).toMatchObject({ definition: 'to engage in contemplation or reflection', exampleText: 'He meditated long and hard before announcing his decision.' })
    expect(result[1]?.exampleText).toBe('')
    expect(result[0]?.enrichment.sources.definition).toMatchObject({ name: 'Merriam-Webster Collegiate Dictionary', exportable: false })
    expect(result[0]?.enrichment.sources.exampleText).toEqual(result[0]?.enrichment.sources.definition)
    expect(parseMwContent(['meditation'], 'meditate', 'learners')).toEqual([])
    expect(parseMwContent(sample, 'other', 'learners')).toEqual([])
  })
  it('supports nested senses, binding substitutes and divided senses without using unrelated usage notes', () => {
    const value = [{ meta: { id: 'meditate' }, def: [{ sseq: [[['pseq', [
      ['bs', { sense: { dt: [['text', '{bc}first meaning'], ['uns', [[['vis', [{ t: 'Unrelated example' }]]]]]], sdsense: { dt: [['text', 'divided meaning'], ['vis', [{ t: 'Divided example' }]]] } } }],
    ]]]] }] }]
    const result = parseMwContent(value, 'meditate', 'learners')
    expect(result[0]).toMatchObject({ definition: 'divided meaning', exampleText: 'Divided example' })
    expect(result[1]).toMatchObject({ definition: 'first meaning', exampleText: '' })
    expect(JSON.stringify(result)).not.toContain('Unrelated example')
  })
  it('cleans formatting/cross-reference tokens and uses shortdef only when sense text is unavailable', () => {
    expect(mwPlainText('{bc}{ldquo}a {it}word{/it}{rdquo} {sx|term||} {dx}see also {dxt|other||}{/dx}')).toBe('“a word” term')
    const result = parseMwContent([{ meta: { id: 'meditate' }, shortdef: ['a short explanation'] }], 'meditate', 'learners')
    expect(result[0]).toMatchObject({ definition: 'a short explanation', exampleText: '' })
  })
  it('uses Wiktionary usage examples from their own sense and skips independently copyrighted quotations', () => {
    const entry = { ...rawMeditate, senses: [
      { glosses: ['Unrelated first meaning.'], examples: [{ type: 'quotation', text: 'Quoted book text', ref: 'A book' }] },
      { glosses: ['Matching second meaning.'], examples: [{ type: 'example', text: 'I meditate quietly.' }] },
    ] }
    expect(parseKaikki(JSON.stringify(entry), 'meditate')[0]).toMatchObject({ definition: 'Matching second meaning.', exampleText: 'I meditate quietly.', enrichment: { sources: { exampleText: { licenseName: 'CC BY-SA 4.0' } } } })
    expect(parseKaikki(JSON.stringify({ ...entry, senses: [entry.senses[0]] }), 'meditate')[0]?.exampleText).toBe('')
  })
})

describe('learning content API source selection', () => {
  it('uses the existing configured MW product for content and retains paired Wiktionary pronunciation', async () => {
    const fake = fakeLookup()
    const response = await handleLookup(request(), fake, { MERRIAM_WEBSTER_API_KEY: 'primary-secret' })
    const result = await response.json()
    expect(result.entries[0]).toMatchObject({ definition: 'to engage in contemplation or reflection', exampleText: 'He meditated long and hard before announcing his decision.', meaningZh: '', exampleTranslation: '', phonetic: rawMeditate.sounds[0]!.ipa })
    expect(result.entries[0].enrichment.pronunciation.source).toBe('wiktionary')
    expect(result.entries[0].enrichment.sources.meaningZh).toBeUndefined()
    expect(fake.mock.calls.map(([input]) => new URL(String(input)).hostname).sort()).toEqual(['api.tatoeba.org', 'kaikki.org', 'www.dictionaryapi.com'])
    expect(result.entries[1].exampleText).toBe('')
    expect(result.entries[1].enrichment.sources.exampleText).toBeUndefined() // Never reuse a corpus example across unrelated meanings.
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(JSON.stringify(result)).not.toContain('primary-secret')
  })
  it('prefers the dedicated Learners key without sending the Collegiate key to Learners', async () => {
    const fake = fakeLookup()
    const response = await handleLookup(request(), fake, { MERRIAM_WEBSTER_API_KEY: 'primary-secret', MERRIAM_WEBSTER_LEARNERS_API_KEY: 'learner-secret' })
    const mwCalls = fake.mock.calls.filter(([input]) => new URL(String(input)).hostname === 'www.dictionaryapi.com')
    expect(mwCalls).toHaveLength(1)
    const url = new URL(String(mwCalls[0]![0]))
    expect(url.pathname).toContain('/references/learners/json/')
    expect(url.searchParams.get('key')).toBe('learner-secret')
    expect((await response.json()).entries[0].enrichment.sources.definition.name).toBe('Merriam-Webster Learners Dictionary')
  })
  it('returns MW content even when Kaikki is unavailable', async () => {
    const response = await handleLookup(request(), fakeLookup(sample, null), { MERRIAM_WEBSTER_API_KEY: 'test-secret' })
    expect(response.status).toBe(200)
    expect((await response.json()).entries[0].exampleText).toContain('He meditated')
  })
  it('falls back to the open dictionary on MW key rejection, malformed data, no results, or network failure', async () => {
    for (const mw of ['Invalid API key. Not subscribed for this reference.', 'not json', []]) {
      const response = await handleLookup(request(), fakeLookup(mw), { MERRIAM_WEBSTER_API_KEY: 'test-secret' })
      expect(response.status).toBe(200)
      expect((await response.json()).entries[0].definition).toBe('To think quietly and deeply.')
    }
    const delegate = fakeLookup()
    const fake = vi.fn<typeof fetch>(async (input, init) => {
      if (new URL(String(input)).hostname === 'www.dictionaryapi.com') throw new Error(String(input))
      return delegate(input, init)
    })
    const body = await (await handleLookup(request(), fake, { MERRIAM_WEBSTER_API_KEY: 'test-secret' })).text()
    expect(body).not.toContain('test-secret')
    expect(JSON.parse(body).warnings.join('')).toContain('已尝试免费词典')
  })
  it('does not replace a matched dictionary example with an unrelated Tatoeba sentence/translation', async () => {
    const open = { ...rawMeditate, senses: [{ glosses: ['To think deeply.'], examples: [{ type: 'example', text: 'I meditate quietly.' }] }] }
    const result = await (await handleLookup(request(), fakeLookup([], open))).json()
    expect(result.entries[0]).toMatchObject({ exampleText: 'I meditate quietly.', exampleTranslation: '', enrichment: { sources: { exampleText: { name: 'Wiktionary（经 Kaikki）' } } } })
    expect(result.entries[0].enrichment.sources.exampleTranslation).toBeUndefined()
  })
  it('omits proprietary excerpts and their translated/edited derivatives from backups without mutating local data', () => {
    const entry = parseMwContent(sample, 'meditate', 'collegiate')[0]!
    const word: Word = { ...entry, id: 'local-word', tags: [], contentSource: 'dictionary', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), archivedAt: null,
      meaningZh: '沉思', enrichment: { ...entry.enrichment, pronunciation: lookupFixture.entries[0]!.enrichment.pronunciation, sources: { ...entry.enrichment.sources, definition: { ...entry.enrichment.sources.definition!, modified: true }, meaningZh: { name: 'MyMemory 自动翻译', url: 'https://mymemory.translated.net/', exportable: false } } } }
    const before = JSON.stringify(word)
    const backup = createBackup({ words: [word], cards: [], events: [] })
    expect(backup.words[0]).toMatchObject({ definition: '', exampleText: '', meaningZh: '' })
    expect(backup.words[0]?.enrichment?.pronunciation?.source).toBe('wiktionary')
    expect(JSON.stringify(word)).toBe(before)
  })
})
