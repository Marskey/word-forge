import { describe, expect, it } from 'vitest'
import { discoverySentence, sentenceParts, wordFromLookup } from '../src/domain/discovery-sentence'
import { lookupFixture } from './fixtures/dictionary'

describe('discovery sentence words', () => {
  it('preserves the sentence verbatim and marks whole target words without matching substrings or compounds', () => {
    const text = '“Work,” she said.\nWork works; homework and work-related tasks can wait.'
    const parts = sentenceParts(text, 'work')
    expect(parts.map(part => part.text).join('')).toBe(text)
    expect(parts.filter(part => part.target).map(part => part.text)).toEqual(['Work', 'Work'])
    expect(parts.find(part => part.text === 'work-related')).toEqual({ text: 'work-related', lookup: 'work-related', target: false })
  })

  it('keeps contractions, abbreviations and hyphenated words together and normalizes curly apostrophes for lookup', () => {
    const parts = sentenceParts('I can’t use Wi-Fi in the U.S. today.', "can't")
    expect(parts.filter(part => part.lookup).map(part => part.lookup)).toEqual(['i', "can't", 'use', 'wi-fi', 'in', 'the', 'u.s.', 'today'])
    expect(parts.find(part => part.target)?.text).toBe('can’t')
  })

  it('marks every word of a multiword target and uses explicit inflections', () => {
    const parts = sentenceParts('They LOOK\nAFTER children and looked after us.', 'look after', ['looked after'])
    expect(parts.filter(part => part.target).map(part => [part.text, part.lookup])).toEqual([
      ['LOOK', 'look after'], ['AFTER', 'look after'], ['looked', 'look after'], ['after', 'look after'],
    ])
    expect(sentenceParts('They ran home.', 'run').some(part => part.target)).toBe(false)
    expect(sentenceParts('They ran home.', 'run', ['ran']).find(part => part.target)?.text).toBe('ran')
  })

  it('preserves Unicode word boundaries and retries overlapping phrase candidates', () => {
    const parts = sentenceParts("éwork work\u0301 𝟙work work𝟙 _work work_ 'work' work-related (WORK).", 'work')
    expect(parts.filter(part => part.target).map(part => part.text)).toEqual(['WORK'])
    const phrase = sentenceParts('every very very day', 'very very')
    expect(phrase.filter(part => part.target).map(part => part.text)).toEqual(['very', 'very'])
    expect(sentenceParts('a a a', 'a a').filter(part => part.target)).toHaveLength(2)
  })
})

describe('discovery example selection', () => {
  it('skips examples without the target and retains the chosen sense source', () => {
    const word = wordFromLookup('meditate', structuredClone(lookupFixture))!
    const original = structuredClone(word.senses![0]!)
    word.senses = [{ ...original, id: 'unrelated', exampleText: 'Meditation helps.' }, original]
    const sentence = discoverySentence(word)!
    expect(sentence.text).toBe('I meditate every morning.')
    expect(sentence.source).toEqual(original.sources.exampleText)
    expect(sentence.translation).toBe(original.exampleTranslation)
    word.senses = [word.senses[0]!]
    expect(discoverySentence(word)).toBeUndefined()
  })

  it('recognizes dictionary inflections while excluding derived words', () => {
    const word = wordFromLookup('meditate', structuredClone(lookupFixture))!
    word.senses![0]!.exampleText = 'She meditated yesterday.'
    const source = { name: 'Dictionary', url: 'https://example.com/' }
    word.enrichment!.wordForms = [{ lemma: 'meditated', relation: 'derived', label: '', partOfSpeech: 'verb', source }]
    expect(discoverySentence(word)).toBeUndefined()
    word.enrichment!.wordForms[0]!.relation = 'inflection'
    expect(discoverySentence(word)?.parts.find(part => part.target)?.lookup).toBe('meditate')
  })

  it('never presents another headword as the requested word', () => {
    expect(wordFromLookup('unmatched', lookupFixture)).toBeUndefined()
    const result = structuredClone(lookupFixture)
    result.entries.push({ ...result.entries[0]!, id: 'other', lemma: 'meditation' })
    result.wordForms = [{ lemma: 'meditated', relation: 'inflection', label: '', partOfSpeech: 'verb', source: { name: 'Dictionary', url: 'https://example.com/' } }]
    const word = wordFromLookup(' MEDITATE ', result)!
    expect(word.lemma).toBe('meditate')
    expect(word.senses).toHaveLength(1)
    expect(word.enrichment?.wordForms).toEqual(result.wordForms)
    expect(result.entries).toHaveLength(2)
  })
})
