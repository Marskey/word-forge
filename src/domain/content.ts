export type ContentField = 'meaningZh' | 'definition' | 'phonetic' | 'exampleText' | 'exampleTranslation'

export interface SourceCredit {
  name: string
  url: string
  author?: string
  licenseName?: string
  licenseUrl?: string
  modified?: boolean
  note?: string
  exportable?: boolean
}

export const mwProducts = {
  collegiate: { label: 'Collegiate Dictionary', notation: 'mw' },
  learners: { label: 'Learners Dictionary', notation: 'ipa' },
  sd3: { label: 'Intermediate Dictionary', notation: 'mw' },
} as const
export type MerriamWebsterProduct = keyof typeof mwProducts

export interface DictionaryPronunciation {
  source: 'wiktionary' | 'merriam-webster'
  product?: MerriamWebsterProduct
  entryId: string
  dialect: 'en-US' | 'unspecified'
  notation: 'ipa' | 'mw'
  transcription: string
  recordingUrl?: string
  recordingSourceUrl?: string
}

export interface WordEnrichment {
  lemma: string
  entryId: string
  sources: Partial<Record<ContentField, SourceCredit>>
  pronunciation?: DictionaryPronunciation
}

export interface LookupEntry {
  id: string
  lemma: string
  partOfSpeech: string
  meaningZh: string
  definition: string
  phonetic: string
  exampleText: string
  exampleTranslation: string
  enrichment: WordEnrichment
}

export interface LookupResult {
  entries: LookupEntry[]
  warnings: string[]
}

export interface PronunciationChoice {
  id: string
  label: string
  pronunciation: DictionaryPronunciation
  credit: SourceCredit
}
export interface PronunciationResult {
  choices: PronunciationChoice[]
  warnings: string[]
}

export function notationLabel(pronunciation?: DictionaryPronunciation): string {
  if (pronunciation?.source === 'merriam-webster' && pronunciation.product) return `${pronunciation.notation === 'ipa' ? 'IPA' : 'MW 标注'} · Merriam-Webster ${mwProducts[pronunciation.product].label}`
  return pronunciation?.notation === 'mw' ? 'Merriam-Webster 标注' : pronunciation?.notation === 'ipa' ? `IPA · Wiktionary${pronunciation.dialect === 'unspecified' ? ' · 美式变体未确认' : ''}` : '手动标注'
}

export function pronunciationFor(word: { lemma: string; phonetic: string; enrichment?: WordEnrichment }): DictionaryPronunciation | undefined {
  const pronunciation = word.enrichment?.pronunciation
  // A manually changed word/transcription cannot inherit an old recording.
  if (word.enrichment?.lemma !== word.lemma || pronunciation?.transcription !== word.phonetic) return undefined
  return pronunciation
}
