import { describe, expect, it, vi } from 'vitest'
import { handleLookup } from '../server/lookup'
import { handlePronunciation } from '../server/pronunciation'
import { rawMwCeremony as ceremony } from './fixtures/mw-headwords'

const contentRequest = (word: string) => new Request(`https://app.test/api/dictionary?word=${word}`)
const pronunciationRequest = (word: string) => new Request(`https://app.test/api/pronunciation?word=${word}&source=merriam-webster`)
const fakeLookup = (raw: unknown) => vi.fn<typeof fetch>(async input => new URL(String(input)).hostname === 'www.dictionaryapi.com' ? Response.json(raw) : new Response(null, { status: 404 }))

describe('MW alternate headwords without mislabeling the queried spelling', () => {
  it('keeps ceremony as an actionable candidate for ceremonies, without borrowing its definition or audio', async () => {
    const content = await (await handleLookup(contentRequest('ceremonies'), fakeLookup(ceremony), { MERRIAM_WEBSTER_LEARNERS_API_KEY: 'learner-key' })).json()
    expect(content.entries).toEqual([])
    expect(content.headwords).toEqual([{ lemma: 'ceremony', source: expect.objectContaining({ name: 'Merriam-Webster Learners Dictionary', exportable: false }) }])
    const pronunciation = await (await handlePronunciation(pronunciationRequest('ceremonies'), { MERRIAM_WEBSTER_API_KEY: 'primary-key' }, fakeLookup(ceremony))).json()
    expect(pronunciation.choices).toEqual([])
    expect(pronunciation.headwords[0].lemma).toBe('ceremony')
    expect(JSON.stringify([content, pronunciation])).not.toMatch(/learner-key|primary-key|ceremo01/)
  })
  it('returns the correct paired audio only after the user queries the headword itself', async () => {
    const result = await (await handlePronunciation(pronunciationRequest('ceremony'), { MERRIAM_WEBSTER_API_KEY: 'primary-key' }, fakeLookup(ceremony))).json()
    expect(result.headwords ?? []).toEqual([])
    expect(result.choices[0].pronunciation).toMatchObject({ entryId: 'ceremony:1', transcription: 'ˈser-ə-ˌmō-nē', recordingUrl: expect.stringContaining('/c/ceremo01.mp3') })
  })
  it('exposes safe MW spelling suggestions without treating them as confirmed base forms', async () => {
    const raw = ['ceremony', 'ceremonial', 'ceremony', '../bad', 'https://evil.test', '-nies']
    const result = await (await handleLookup(contentRequest('ceremonies'), fakeLookup(raw), { MERRIAM_WEBSTER_LEARNERS_API_KEY: 'learner-key' })).json()
    expect(result.headwords.map((item: { lemma: string }) => item.lemma)).toEqual(['ceremony', 'ceremonial'])
    expect(result.entries).toEqual([])
    expect(result.wordForms).toEqual([])
  })
  it('does not return unrelated entry heads unless MW indexed the exact query or supplied a full form', async () => {
    const result = await (await handleLookup(contentRequest('other'), fakeLookup(ceremony), { MERRIAM_WEBSTER_LEARNERS_API_KEY: 'learner-key' })).json()
    expect(result.headwords ?? []).toEqual([])
  })
  it('retains an actionable candidate when the open dictionary fails, and caps ambiguous suggestions', async () => {
    const fake = vi.fn<typeof fetch>(async input => new URL(String(input)).hostname === 'www.dictionaryapi.com' ? Response.json(ceremony) : new Response('Unavailable', { status: 503 }))
    const response = await handleLookup(contentRequest('ceremonies'), fake, { MERRIAM_WEBSTER_LEARNERS_API_KEY: 'learner-key' })
    expect(response.status).toBe(200)
    expect((await response.json()).headwords[0].lemma).toBe('ceremony')
    const result = await (await handleLookup(contentRequest('ceremonies'), fakeLookup(['ceremony', 'ceremonial', 'ceremonious', 'ceremonially', 'ceremonies', 'ceremoniously', 'ceremonialism', 'ceremonialist']), { MERRIAM_WEBSTER_LEARNERS_API_KEY: 'learner-key' })).json()
    expect(result.headwords).toHaveLength(6)
    expect(result.headwords.some((head: { lemma: string }) => head.lemma === 'ceremonies')).toBe(false)
  })
})
