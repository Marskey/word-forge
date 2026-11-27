export const cefrLevels = ['A1', 'A2', 'B1', 'B2', 'C1'] as const
export type CefrLevel = typeof cefrLevels[number]
export interface OxfordWord {
  lemma: string
  entries: { partOfSpeech: string; level: CefrLevel; oxford3000: boolean; url: string }[]
}
export interface OxfordDataset {
  name: string
  edition: string
  source: string
  fetchedAt: string
  sourceSha256: string
  entryCount: number
  words: OxfordWord[]
}

export function validateOxfordDataset(value: unknown): OxfordDataset {
  const data = value as OxfordDataset | null
  if (!data || data.name !== 'Oxford 5000' || data.edition !== 'English'
    || data.source !== 'https://www.oxfordlearnersdictionaries.co.uk/wordlists/oxford3000-5000'
    || !Number.isFinite(Date.parse(data.fetchedAt)) || !/^[a-f0-9]{64}$/.test(data.sourceSha256)
    || !Array.isArray(data.words) || !data.words.length) throw new Error('Oxford 5000 词表无效。')
  const seen = new Set<string>()
  let entries = 0
  for (const word of data.words) {
    if (!word || typeof word.lemma !== 'string' || !word.lemma.trim() || word.lemma !== word.lemma.trim().toLowerCase()
      || seen.has(word.lemma) || !Array.isArray(word.entries) || !word.entries.length) throw new Error('Oxford 5000 词条无效。')
    seen.add(word.lemma)
    for (const entry of word.entries) {
      if (!entry || !cefrLevels.includes(entry.level) || typeof entry.partOfSpeech !== 'string' || !entry.partOfSpeech
        || typeof entry.oxford3000 !== 'boolean' || typeof entry.url !== 'string'
        || !entry.url.startsWith('https://www.oxfordlearnersdictionaries.co.uk/definition/english/')) throw new Error('Oxford 5000 词性或等级无效。')
      entries++
    }
  }
  if (entries !== data.entryCount) throw new Error('Oxford 5000 词表不完整。')
  return data
}

export function shuffleOxford(words: OxfordWord[], level: CefrLevel | 'all', excluded: Set<string> = new Set(), random = Math.random): OxfordWord[] {
  const result = words.filter(word => !excluded.has(word.lemma) && (level === 'all' || word.entries.some(entry => entry.level === level)))
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[result[i], result[j]] = [result[j]!, result[i]!]
  }
  return result
}
