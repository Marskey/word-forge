import type { WordFrequency } from './word-frequency.ts'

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
  wordForms?: DictionaryWordForm[]
  frequency?: WordFrequency
}

export interface DictionaryWordForm {
  lemma: string
  relation: 'inflection' | 'derived' | 'base'
  label: string
  partOfSpeech: string
  source: SourceCredit
}

export interface PersonalExample {
  id: string
  text: string
  translation: string
}

export interface WordSense {
  id: string
  partOfSpeech: string
  definition: string
  meaningZh: string
  exampleText: string
  exampleTranslation: string
  personalExamples?: PersonalExample[]
  sources: Partial<Record<ContentField, SourceCredit>>
  pronunciation?: DictionaryPronunciation
  learningPriority?: SenseLearningPriority
  // A deliberate learner choice takes precedence over AI recommendations.
  isPrimary?: boolean
}

export const sensePriorityLevels = ['core', 'useful', 'specialized'] as const
export type SensePriorityLevel = typeof sensePriorityLevels[number]
export interface SenseLearningPriority {
  level: SensePriorityLevel
  definition: string
  partOfSpeech: string
  meaningZh?: string
  source: SourceCredit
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
  pronunciation?: PronunciationResult & { source: DictionaryPronunciation['source']; error?: string }
  frequency?: WordFrequency
  wordForms?: DictionaryWordForm[]
  headwords?: HeadwordSuggestion[]
}

// A completed, user-initiated lookup can seed a new unsaved editor without
// repeating its requests or treating the preview as an existing library word.
export interface LookupSnapshot {
  lemma: string
  pronunciationSource: DictionaryPronunciation['source']
  result?: LookupResult
  error?: string
}

// Search candidates are not confirmed inflection/family relationships.
export interface HeadwordSuggestion {
  lemma: string
  source: SourceCredit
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
  headwords?: HeadwordSuggestion[]
}

export function notationLabel(pronunciation?: DictionaryPronunciation, translate = (label: string) => label): string {
  if (pronunciation?.source === 'merriam-webster' && pronunciation.product) return `${pronunciation.notation === 'ipa' ? 'IPA' : translate('MW 标注')} · Merriam-Webster ${mwProducts[pronunciation.product].label}`
  return pronunciation?.notation === 'mw' ? translate('Merriam-Webster 标注') : pronunciation?.notation === 'ipa' ? `IPA · Wiktionary${pronunciation.dialect === 'unspecified' ? translate(' · 美式变体未确认') : ''}` : translate('手动标注')
}

type PronouncedWord = { lemma: string; phonetic: string; enrichment?: WordEnrichment }

export function phoneticLabel(word: PronouncedWord, translate = (label: string) => label): string {
  if (word.enrichment?.sources.phonetic?.name === 'DeepSeek AI 生成') return translate('AI 参考标注 · MW 规则（非词典原文）')
  return notationLabel(pronunciationFor(word), translate)
}

export function pronunciationFor(word: PronouncedWord): DictionaryPronunciation | undefined {
  const pronunciation = word.enrichment?.pronunciation
  // A manually changed word/transcription cannot inherit an old recording.
  const aiReferenceWithAudio = word.enrichment?.sources.phonetic?.name === 'DeepSeek AI 生成' && pronunciation?.transcription === ''
  if (word.enrichment?.lemma !== word.lemma || (pronunciation?.transcription !== word.phonetic && !aiReferenceWithAudio)) return undefined
  return pronunciation
}
