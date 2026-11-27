import { describe, expect, it, vi } from 'vitest'
import { handleLookup } from '../server/lookup'
import { rawMeditate, rawSentences } from './fixtures/dictionary'

const mwEntry = {
  meta: { id: 'meditate' }, fl: 'verb', shortdef: ['to think quietly'],
  hwi: { hw: 'med*i*tate', prs: [{ mw: 'ˈme-də-ˌtāt', ipa: 'ˈmɛdəˌteɪt', sound: { audio: 'medita01' } }] },
}
const request = (source: string) => new Request(`https://app.test/api/dictionary?word=meditate&pronunciationSource=${source}`)
const upstream = (mw: unknown = [mwEntry]) => vi.fn<typeof fetch>(async input => {
  const url = new URL(String(input))
  if (url.hostname === 'www.dictionaryapi.com') return Response.json(mw)
  if (url.hostname === 'kaikki.org') return Response.json(rawMeditate)
  if (url.hostname === 'api.tatoeba.org') return Response.json(rawSentences)
  throw new Error('Unexpected upstream')
})

describe('preferred pronunciation in the initial lookup', () => {
  it('reuses one MW response for meanings and pronunciation without fetching Wiki or audio', async () => {
    const fetcher = upstream()
    const result = await (await handleLookup(request('merriam-webster'), fetcher, { MERRIAM_WEBSTER_API_KEY: 'test-key' })).json()
    expect(result.entries[0].enrichment.pronunciation).toMatchObject({ source: 'merriam-webster', transcription: 'ˈme-də-ˌtāt' })
    expect(result.pronunciation).toMatchObject({ source: 'merriam-webster', choices: [{ pronunciation: { source: 'merriam-webster' } }] })
    expect(fetcher.mock.calls.map(([input]) => new URL(String(input)).hostname).sort()).toEqual(['api.tatoeba.org', 'www.dictionaryapi.com'])
  })

  it('leaves MW pronunciation empty when only Wiki has a recording, including definition fallback', async () => {
    for (const mw of [[{ ...mwEntry, hwi: { hw: 'med*i*tate', prs: [] } }], []]) {
      const fetcher = upstream(mw)
      const result = await (await handleLookup(request('merriam-webster'), fetcher, { MERRIAM_WEBSTER_API_KEY: 'test-key' })).json()
      expect(result.entries[0].phonetic).toBe('')
      expect(result.entries[0].enrichment.pronunciation).toBeUndefined()
      expect(result.entries[0].enrichment.sources.phonetic).toBeUndefined()
      expect(result.pronunciation).toMatchObject({ source: 'merriam-webster', choices: [] })
      expect(fetcher.mock.calls.filter(([input]) => new URL(String(input)).hostname === 'www.dictionaryapi.com')).toHaveLength(1)
    }
  })

  it('keeps the preferred source when MW is unconfigured or unavailable', async () => {
    const unconfigured = await (await handleLookup(request('merriam-webster'), upstream())).json()
    expect(unconfigured.entries[0].phonetic).toBe('')
    expect(unconfigured.pronunciation).toMatchObject({ source: 'merriam-webster', choices: [] })
    const delegate = upstream()
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      if (new URL(String(input)).hostname === 'www.dictionaryapi.com') throw new Error(`secret ${String(input)}`)
      return delegate(input, init)
    })
    const response = await handleLookup(request('merriam-webster'), fetcher, { MERRIAM_WEBSTER_API_KEY: 'test-key' })
    const result = await response.json()
    expect(result.entries[0].enrichment.pronunciation).toBeUndefined()
    expect(result.pronunciation.choices).toEqual([])
    expect(JSON.stringify(result)).not.toContain('test-key')
    expect(fetcher.mock.calls.filter(([input]) => new URL(String(input)).hostname === 'www.dictionaryapi.com')).toHaveLength(1)
  })

  it('uses Wiki pronunciation when preferred while keeping MW meanings', async () => {
    const result = await (await handleLookup(request('wiktionary'), upstream(), { MERRIAM_WEBSTER_API_KEY: 'test-key' })).json()
    expect(result.entries[0].definition).toBe('to think quietly')
    expect(result.entries[0].enrichment.pronunciation.source).toBe('wiktionary')
    expect(result.pronunciation).toMatchObject({ source: 'wiktionary', choices: [{ pronunciation: { source: 'wiktionary' } }] })
  })

  it('preserves the configured pronunciation product when Learners supplies the meanings', async () => {
    const fetcher = upstream()
    const result = await (await handleLookup(request('merriam-webster'), fetcher, {
      MERRIAM_WEBSTER_API_KEY: 'collegiate-key', MERRIAM_WEBSTER_LEARNERS_API_KEY: 'learners-key',
    })).json()
    expect(result.entries[0].enrichment.sources.definition.name).toContain('Learners')
    expect(result.entries[0].enrichment.pronunciation).toMatchObject({ source: 'merriam-webster', product: 'collegiate' })
    expect(fetcher.mock.calls.map(([input]) => new URL(String(input)).pathname).filter(path => path.includes('/references/')).sort()).toEqual([
      '/api/v3/references/collegiate/json/meditate', '/api/v3/references/learners/json/meditate',
    ])
  })

  it('rejects unsupported sources before contacting providers', async () => {
    const fetcher = upstream()
    expect((await handleLookup(request('other'), fetcher)).status).toBe(400)
    expect(fetcher).not.toHaveBeenCalled()
  })
})
