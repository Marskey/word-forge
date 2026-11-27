import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { shuffleOxford, validateOxfordDataset } from '../src/domain/oxford'

const snapshot = () => JSON.parse(readFileSync(new URL('../public/data/oxford-5000.json', import.meta.url), 'utf8'))

describe('Oxford 5000 pool', () => {
  it('preserves the complete downloaded official list with grouped spellings, levels and source links', () => {
    const data = validateOxfordDataset(snapshot())
    expect(data.words).toHaveLength(4957)
    expect(data.entryCount).toBe(5975)
    expect(new Set(data.words.flatMap(word => word.entries.map(entry => entry.level)))).toEqual(new Set(['A1', 'A2', 'B1', 'B2', 'C1']))
    expect(data.words.find(word => word.lemma === 'ability')?.entries.some(entry => entry.oxford3000)).toBe(true)
    expect(data.words.find(word => word.lemma === 'abolish')?.entries.every(entry => !entry.oxford3000)).toBe(true)
    expect(data.words.every(word => /^[a-z][a-z '\-’.]*$/.test(word.lemma))).toBe(true)
    expect(data.words.some(word => word.lemma === 'wi-fi')).toBe(true)
  })
  it('rejects invalid levels, duplicate spellings and incomplete entry counts', () => {
    for (const corrupt of [
      (data: ReturnType<typeof snapshot>) => { data.words[0].entries[0].level = 'C9' },
      (data: ReturnType<typeof snapshot>) => { data.words.push(data.words[0]) },
      (data: ReturnType<typeof snapshot>) => { data.entryCount-- },
    ]) {
      const data = snapshot()
      corrupt(data)
      expect(() => validateOxfordDataset(data)).toThrow('Oxford 5000')
    }
  })
  it('draws each matching word once without mutating the source or including excluded words', () => {
    const data = validateOxfordDataset(snapshot()), before = JSON.stringify(data)
    const excluded = new Set(['ability'])
    const result = shuffleOxford(data.words, 'A2', excluded, () => 0.5)
    expect(result.length).toBeGreaterThan(500)
    expect(result.every(word => word.entries.some(entry => entry.level === 'A2') && !excluded.has(word.lemma))).toBe(true)
    expect(new Set(result.map(word => word.lemma)).size).toBe(result.length)
    expect(JSON.stringify(data)).toBe(before)
    expect(shuffleOxford(data.words, 'all', new Set(data.words.map(word => word.lemma)))).toEqual([])
  })
})
