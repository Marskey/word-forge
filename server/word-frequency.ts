import bins from './data/wordfreq-en.json' with { type: 'json' }
import { frequencyDataset, frequencySource, type WordFrequency } from '../src/domain/word-frequency.ts'

let frequencies: Map<string, number> | undefined

export function lookupFrequency(word: string): WordFrequency {
  if (!frequencies) {
    frequencies = new Map()
    for (const [index, words] of bins.entries()) {
      if (words) for (const spelling of words.split(' ')) frequencies.set(spelling, (900 - index) / 100)
    }
  }
  const spelling = word.trim().toLowerCase().replace(/’/g, "'").replace(/\s+/g, ' ')
  return { zipf: frequencies.get(spelling) ?? null, dataset: frequencyDataset, source: { ...frequencySource } }
}
