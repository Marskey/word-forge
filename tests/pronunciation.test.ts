import { describe, expect, it, vi } from 'vitest'
import { parseMerriamWebster, mwRecordingUrl } from '../server/providers/merriam-webster'
import { handlePronunciation } from '../server/pronunciation'
import { createBackup } from '../src/adapters/backup'
import { lookupFixture } from './fixtures/dictionary'
import type { Word } from '../src/domain/models'
import { notationLabel, phoneticLabel, pronunciationFor } from '../src/domain/content'

const sample = [{ meta: { id: 'meditate' }, hwi: { hw: 'med*i*tate', prs: [
  { mw: 'ˈme-də-ˌtāt', sound: { audio: 'medita01' } },
  { mw: 'alternate', sound: { audio: 'medita02' } },
  { mw: 'no recording' },
  { mw: 'British variant', l: 'chiefly British', sound: { audio: 'british' } },
] }, fl: 'verb', shortdef: ['Do not return or store this full dictionary definition.'] }]
const request = (source = 'merriam-webster', word = 'meditate') => new Request(`http://localhost/api/pronunciation?${new URLSearchParams({ word, source })}`)

describe('Merriam-Webster pronunciation adapter', () => {
  it('reads Learners IPA and keeps its source distinct from Wiktionary and MW respelling', () => {
    const value = [{ meta: { id: 'meditate' }, hwi: { hw: 'med*i*tate', prs: [{ ipa: 'ˈmɛdəˌteɪt', sound: { audio: 'medita01' } }] }, fl: 'verb' }]
    const choice = parseMerriamWebster(value, 'meditate', 'learners')[0]!
    expect(choice.pronunciation).toMatchObject({ product: 'learners', notation: 'ipa', transcription: 'ˈmɛdəˌteɪt', recordingUrl: expect.stringContaining('medita01') })
    expect(notationLabel(choice.pronunciation)).toBe('IPA · Merriam-Webster Learners Dictionary')
  })
  it('reads Intermediate MW respelling and preserves the product identity', () => {
    const choice = parseMerriamWebster(sample, 'meditate', 'sd3')[0]!
    expect(choice.pronunciation).toMatchObject({ product: 'sd3', notation: 'mw' })
    expect(notationLabel(choice.pronunciation)).toBe('MW 标注 · Merriam-Webster Intermediate Dictionary')
  })
  it('keeps each MW transcription paired with its own recording and excludes UK variants', () => {
    const choices = parseMerriamWebster(sample, 'meditate')
    expect(choices).toHaveLength(3)
    expect(choices[0]?.pronunciation).toMatchObject({ transcription: 'ˈme-də-ˌtāt', recordingUrl: 'https://media.merriam-webster.com/audio/prons/en/us/mp3/m/medita01.mp3', notation: 'mw' })
    expect(choices[1]?.pronunciation.recordingUrl).toContain('medita02')
    expect(choices[2]?.pronunciation.recordingUrl).toBeUndefined()
    expect(JSON.stringify(choices)).not.toContain('shortdef')
  })
  it('reads the exact derived run-on with its own audio, never the base word or a shortened suffix', () => {
    const raw = [{ meta: { id: 'commute' }, hwi: { hw: 'com*mute', prs: [{ mw: 'kə-ˈmyüt', sound: { audio: 'commut01' } }] },
      uros: [
        { ure: 'com*mut*er', fl: 'noun', prs: [{ mw: 'kə-ˈmyü-tər', sound: { audio: 'commut02' } }, { mw: 'kə-ˈmyü-tə', l: 'British', sound: { audio: 'commut03' } }] },
        { ure: '-er', prs: [{ mw: 'wrong', sound: { audio: 'wrong' } }] },
        { ure: 'commutable', prs: [{ mw: 'other', sound: { audio: 'other' } }] },
      ] }]
    const result = parseMerriamWebster(raw, 'commuter')
    expect(result).toHaveLength(1)
    expect(result[0]!.pronunciation).toMatchObject({ transcription: 'kə-ˈmyü-tər', recordingUrl: expect.stringContaining('commut02.mp3'), entryId: 'commute:uro:0:commuter' })
    expect(JSON.stringify(result)).not.toMatch(/commut01|commut03|wrong|other/)
    expect(parseMerriamWebster(raw, 'commute')[0]!.pronunciation.recordingUrl).toContain('commut01.mp3')
  })
  it('keeps a run-on recording when MW only provides an abbreviated transcription', () => {
    const result = parseMerriamWebster([{ meta: { id: 'commute' }, uros: [
      { ure: 'commuter', prs: [{ mw: '-tər', sound: { audio: 'commut02' } }, { mw: '-tər' }] },
    ] }], 'commuter')
    expect(result).toHaveLength(1)
    expect(result[0]!.pronunciation).toMatchObject({ transcription: '', recordingUrl: expect.stringContaining('commut02.mp3') })
  })
  it('labels an AI reference separately while retaining only an exact word audio-only recording', () => {
    const word = { lemma: 'commuter', phonetic: 'kə-ˈmyü-tər', enrichment: {
      lemma: 'commuter', entryId: 'commuter', sources: { phonetic: { name: 'DeepSeek AI 生成', url: 'https://www.deepseek.com/' } },
      pronunciation: { ...parseMerriamWebster(sample, 'meditate')[0]!.pronunciation, entryId: 'commuter', transcription: '' },
    } }
    expect(phoneticLabel(word)).toContain('AI 参考')
    expect(pronunciationFor(word)).toBe(word.enrichment.pronunciation)
    const saved: Word = { ...lookupFixture.entries[0]!, ...word, id: 'commuter', tags: [], contentSource: 'ai', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), archivedAt: null }
    const exported = createBackup({ words: [saved], cards: [], events: [] }).words[0]!
    expect(exported.phonetic).toBe(word.phonetic)
    expect(exported.enrichment?.sources.phonetic?.name).toBe('DeepSeek AI 生成')
    expect(exported.enrichment?.pronunciation).toEqual(word.enrichment.pronunciation)
    word.enrichment.pronunciation.transcription = 'different official notation'
    expect(pronunciationFor(word)).toBeUndefined()
    word.enrichment.pronunciation.transcription = ''
    word.enrichment.lemma = 'commute'
    expect(pronunciationFor(word)).toBeUndefined()
  })
  it('handles official audio subfolders and rejects unsafe filenames', () => {
    for (const [file, folder] of [['bixby', 'bix'], ['ggtest', 'gg'], ['3d0001', 'number'], ['_test', 'number'], ['medita01', 'm']]) expect(mwRecordingUrl(file!)).toContain(`/mp3/${folder}/${file}.mp3`)
    expect(mwRecordingUrl('../secret')).toBeUndefined()
    expect(mwRecordingUrl('')).toBeUndefined()
  })
  it('does not use suggestions, other headwords or inflection pronunciations', () => {
    expect(parseMerriamWebster(['meditation'], 'meditate')).toEqual([])
    expect(parseMerriamWebster(sample, 'other')).toEqual([])
    expect(parseMerriamWebster([{ meta: { id: 'meditate' }, ins: [{ prs: [{ mw: 'other-form' }] }] }], 'meditate')).toEqual([])
  })
  it('preserves MW transcription, recording links and the local word in backups', () => {
    const choice = parseMerriamWebster(sample, 'meditate')[0]!
    const entry = lookupFixture.entries[0]!
    const word: Word = { ...entry, id: 'local-word', tags: [], contentSource: 'dictionary', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), archivedAt: null, phonetic: choice.pronunciation.transcription, enrichment: { ...entry.enrichment, pronunciation: choice.pronunciation, sources: { ...entry.enrichment.sources, phonetic: choice.credit } } }
    const backup = createBackup({ words: [word], cards: [], events: [] })
    expect(backup.words[0]?.phonetic).toBe(word.phonetic)
    expect(backup.words[0]?.enrichment?.pronunciation).toEqual(choice.pronunciation)
    expect(backup.words[0]?.meaningZh).toBe(entry.meaningZh)
    expect(word.phonetic).toBe('ˈme-də-ˌtāt')
    expect(word.enrichment?.pronunciation?.recordingUrl).toContain('medita01')
  })
})

describe('pronunciation API', () => {
  it('uses the configured product path and labels product-specific authentication errors', async () => {
    const fake = vi.fn<typeof fetch>(async input => {
      expect(new URL(String(input)).pathname).toContain('/references/learners/json/')
      return new Response('Invalid API key. Not subscribed for this reference.')
    })
    const response = await handlePronunciation(request(), { MERRIAM_WEBSTER_API_KEY: 'test-secret', MERRIAM_WEBSTER_DICTIONARY: 'learners' }, fake)
    expect(await response.json()).toMatchObject({ code: 'mw-auth-failed', error: expect.stringContaining('Learners Dictionary') })
  })
  it('rejects unsupported dictionary products before sending a key', async () => {
    const fake = vi.fn<typeof fetch>()
    const response = await handlePronunciation(request(), { MERRIAM_WEBSTER_API_KEY: 'test-secret', MERRIAM_WEBSTER_DICTIONARY: '../other' }, fake)
    expect(response.status).toBe(503)
    expect(fake).not.toHaveBeenCalled()
  })
  it('identifies MW rejecting a key with HTTP 200 plain text instead of reporting a generic network error', async () => {
    const fake = vi.fn<typeof fetch>(async () => new Response('Invalid API key. Not subscribed for this reference.', { status: 200 }))
    const response = await handlePronunciation(request(), { MERRIAM_WEBSTER_API_KEY: 'test-secret' }, fake)
    expect(response.status).toBe(502)
    expect(await response.json()).toMatchObject({ code: 'mw-auth-failed', error: expect.stringContaining('Collegiate Dictionary') })
  })
  it('distinguishes DNS failure and upstream quota limits without returning secrets', async () => {
    const dns = vi.fn<typeof fetch>(async () => { throw new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } }) })
    expect(await (await handlePronunciation(request(), { MERRIAM_WEBSTER_API_KEY: 'test-secret' }, dns)).json()).toMatchObject({ code: 'upstream-dns' })
    const limited = vi.fn<typeof fetch>(async () => new Response('limit', { status: 429 }))
    expect(await (await handlePronunciation(request(), { MERRIAM_WEBSTER_API_KEY: 'test-secret' }, limited)).json()).toMatchObject({ code: 'upstream-rate-limit' })
  })
  it('reports missing server credentials without calling the vendor', async () => {
    const fake = vi.fn<typeof fetch>()
    const response = await handlePronunciation(request(), {}, fake)
    expect(response.status).toBe(503)
    expect((await response.json()).error).toContain('MERRIAM_WEBSTER_API_KEY')
    expect(fake).not.toHaveBeenCalled()
  })
  it('only sends a secret to the server-side official MW endpoint and returns minimal pronunciation data', async () => {
    const fake = vi.fn<typeof fetch>(async input => {
      const url = new URL(String(input))
      expect(url.hostname).toBe('www.dictionaryapi.com')
      expect(url.searchParams.get('key')).toBe('test-secret')
      return Response.json(sample)
    })
    const response = await handlePronunciation(request(), { MERRIAM_WEBSTER_API_KEY: 'test-secret' }, fake)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    const body = await response.text()
    expect(JSON.parse(body).choices).toHaveLength(3)
    expect(body).not.toContain('test-secret')
    expect(body).not.toContain('Do not return')
  })
  it('never leaks the credential via an upstream error', async () => {
    const fake = vi.fn<typeof fetch>(async input => { throw new Error(String(input)) })
    const response = await handlePronunciation(request(), { MERRIAM_WEBSTER_API_KEY: 'test-secret' }, fake)
    expect(response.status).toBe(502)
    expect(await response.text()).not.toContain('test-secret')
  })
  it('distinguishes no result from invalid sources and invalid input', async () => {
    const fake = vi.fn<typeof fetch>(async () => new Response(null, { status: 404 }))
    expect((await (await handlePronunciation(request('wiktionary'), {}, fake)).json()).choices).toEqual([])
    fake.mockClear()
    expect((await handlePronunciation(request('evil'), {}, fake)).status).toBe(400)
    expect((await handlePronunciation(request('wiktionary', '../secret'), {}, fake)).status).toBe(400)
    expect((await handlePronunciation(new Request(request(), { method: 'POST' }), {}, fake)).status).toBe(405)
    expect(fake).not.toHaveBeenCalled()
  })
})
