import { describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { handleLookup } from '../server/lookup'
import { parseKaikki, selectPronunciation } from '../server/providers/kaikki'
import { selectExample } from '../server/providers/tatoeba'
import { pronunciationFor } from '../src/domain/content'
import { LocalRepository } from '../src/adapters/database'
import { rawMeditate, rawSentences, lookupFixture } from './fixtures/dictionary'

const request = (word = 'meditate') => new Request(`http://localhost/api/dictionary?word=${encodeURIComponent(word)}`)
const fetcher = (sentenceBody = JSON.stringify(rawSentences), dictionaryBody = JSON.stringify(rawMeditate)) => vi.fn<typeof fetch>(async input => {
  const url = new URL(String(input))
  if (url.hostname === 'kaikki.org') return new Response(dictionaryBody)
  if (url.hostname === 'api.tatoeba.org') return new Response(sentenceBody)
  throw new Error(`Unexpected provider: ${url.hostname}`)
})

describe('automatic dictionary lookup', () => {
  it('fills Mandarin, transcription and a real example with its translation, keeping attribution', async () => {
    const fake = fetcher()
    const response = await handleLookup(request(' MEDITATE '), fake)
    const result = await response.json()
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(result.entries[0]).toMatchObject({ lemma: 'meditate', meaningZh: '冥想；沉思', phonetic: '/ˈmɛ.dɪˌteɪt/', exampleText: 'I meditate every morning.', exampleTranslation: '我每天早晨冥想。' })
    expect(result.entries[0].enrichment.sources.exampleText).toMatchObject({ author: 'Example author', licenseName: 'CC BY 2.0 FR' })
    expect(fake).toHaveBeenCalledTimes(2)
  })
  it('does not let a malformed optional sentence service discard usable dictionary data', async () => {
    const response = await handleLookup(request(), fetcher('not json'))
    expect(response.status).toBe(200)
    const result = await response.json()
    expect(result.entries[0].meaningZh).toBe('冥想；沉思')
    expect(result.entries[0].exampleText).toBe('')
    expect(result.warnings.length).toBeGreaterThan(0)
  })
  it('retains usable dictionary content if the example service fails', async () => {
    const fake = vi.fn<typeof fetch>(async input => new URL(String(input)).hostname === 'kaikki.org' ? new Response(JSON.stringify(rawMeditate)) : new Response('unavailable', { status: 503 }))
    const response = await handleLookup(request(), fake)
    expect(response.status).toBe(200)
    expect((await response.json()).entries[0].phonetic).toBeTruthy()
  })
  it('leaves missing Chinese for DeepSeek without contacting MyMemory or another translator', async () => {
    const fake = fetcher(JSON.stringify(rawSentences), JSON.stringify({ ...rawMeditate, translations: [] }))
    const result = await (await handleLookup(request(), fake)).json()
    expect(result.entries[0]).toMatchObject({ meaningZh: '', definition: 'To think quietly and deeply.', exampleTranslation: '我每天早晨冥想。' })
    expect(result.entries[0].enrichment.sources.meaningZh).toBeUndefined()
    expect(fake.mock.calls.map(([input]) => new URL(String(input)).hostname).sort()).toEqual(['api.tatoeba.org', 'kaikki.org'])
  })
  it('leaves both translations empty when neither dictionary nor corpus supplies Chinese', async () => {
    const sentences = { data: rawSentences.data.map(sentence => ({ ...sentence, translations: [] })) }
    const fake = fetcher(JSON.stringify(sentences), JSON.stringify({ ...rawMeditate, translations: [] }))
    const response = await handleLookup(request(), fake)
    expect(response.status).toBe(200)
    const result = await response.json()
    expect(result.entries[0].meaningZh).toBe('')
    expect(result.entries[0].exampleTranslation).toBe('')
    expect(result.entries[0].exampleText).toBe('I meditate every morning.')
    expect(fake).toHaveBeenCalledTimes(2)
  })
  it('reports no result separately from upstream failure', async () => {
    const notFound = vi.fn<typeof fetch>(async () => new Response(null, { status: 404 }))
    const response = await handleLookup(request('notaword'), notFound)
    expect(response.status).toBe(200)
    expect((await response.json()).entries).toEqual([])
    expect((await handleLookup(request(), vi.fn<typeof fetch>(async () => { throw new TypeError('network') }))).status).toBe(502)
  })
  it('rejects invalid inputs and methods before any network request', async () => {
    const fake = fetcher()
    for (const word of ['', '../secrets', 'https://internal/', 'a'.repeat(101), '单词']) expect((await handleLookup(request(word), fake)).status).toBe(400)
    expect((await handleLookup(new Request('http://localhost/api/dictionary', { method: 'POST' }), fake)).status).toBe(405)
    expect(fake).not.toHaveBeenCalled()
  })
  it('propagates cancellation to upstream requests', async () => {
    const controller = new AbortController()
    controller.abort()
    const fake = vi.fn<typeof fetch>(async (_input, init) => { expect(init?.signal?.aborted).toBe(true); throw new DOMException('aborted', 'AbortError') })
    expect((await handleLookup(new Request(request(), { signal: controller.signal }), fake)).status).toBe(502)
  })
})

describe('source-consistent pronunciations and examples', () => {
  it('pairs one shared IPA with one US recording from the same entry', () => {
    expect(selectPronunciation(rawMeditate.sounds, 'entry')).toMatchObject({ dialect: 'en-US', transcription: '/ˈmɛ.dɪˌteɪt/', source: 'wiktionary', entryId: 'entry', recordingUrl: expect.stringContaining('En-us-meditate') })
  })
  it('never pairs UK transcription with a different US recording', () => {
    const result = selectPronunciation([{ ipa: '/british/', tags: ['UK'] }, rawMeditate.sounds[1]], 'entry')
    expect(result?.transcription).toBe('')
    expect(result?.recordingUrl).toBeTruthy()
  })
  it('does not guess among multiple ambiguous variants or play untrusted URLs', () => {
    const ambiguous = selectPronunciation([{ ipa: '/one/' }, { ipa: '/two/' }, rawMeditate.sounds[1]], 'entry')
    expect(ambiguous?.recordingUrl).toBeUndefined()
    const untrusted = selectPronunciation([{ ipa: '/one/', tags: ['US'], mp3_url: 'https://evil.example/voice.mp3' }], 'entry')
    expect(untrusted?.recordingUrl).toBeUndefined()
  })
  it('keeps collegiate IPA variants unpaired when the US audio cannot be assigned to one variant', () => {
    const result = selectPronunciation([
      { ipa: '/kəˈliːd͡ʒi.ət/' }, { ipa: '/kəˈliːd͡ʒət/' },
      { tags: ['Australia'], mp3_url: 'https://upload.wikimedia.org/wikipedia/commons/En-au-collegiate.mp3' },
      { tags: ['General-American'], audio: 'LL-Q1860 (eng)-Yangolin-collegian.wav', mp3_url: 'https://upload.wikimedia.org/wikipedia/commons/collegian.mp3' },
    ], 'collegiate')
    expect(result).toMatchObject({ transcription: '/kəˈliːd͡ʒi.ət/', dialect: 'unspecified' })
    expect(result?.recordingUrl).toBeUndefined()
  })
  it('rejects old recordings after spelling or transcription is edited', () => {
    const entry = lookupFixture.entries[0]!
    expect(pronunciationFor(entry)).toBeDefined()
    expect(pronunciationFor({ ...entry, phonetic: '/different/' })).toBeUndefined()
    expect(pronunciationFor({ ...entry, lemma: 'different' })).toBeUndefined()
  })
  it('does not confuse related forms with the requested spelling or accept unattributed examples', () => {
    expect(selectExample(rawSentences, 'meditate')?.text).toBe('I meditate every morning.')
    expect(selectExample({ data: [{ ...rawSentences.data[1], license: 'all rights reserved' }] }, 'meditate')).toBeUndefined()
    expect(parseKaikki(JSON.stringify({ ...rawMeditate, lang_code: 'it' }), 'meditate')).toEqual([])
  })
  it('stores reactive enrichment as plain IndexedDB data and preserves its source after reopening', async () => {
    const name = `lookup-${crypto.randomUUID()}`
    const repo = new LocalRepository(name)
    try {
      const entry = lookupFixture.entries[0]!
      await repo.saveWord({ ...entry, tags: [], enrichment: reactive(entry.enrichment) })
      await repo.close()
      const restored = await repo.snapshot()
      expect(restored.words[0]?.enrichment).toEqual(entry.enrichment)
      expect(restored.words[0]?.contentSource).toBe('dictionary')
    } finally { await repo.close() }
  })
})
