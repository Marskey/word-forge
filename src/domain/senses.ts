import { pronunciationFor, type LookupEntry, type PersonalExample, type SourceCredit, type WordSense, type SenseField } from './content.ts'
import type { WordDraft } from './models.ts'

export function senseFromEntry(entry: LookupEntry): WordSense {
  return { id: entry.id, partOfSpeech: entry.partOfSpeech, definition: entry.definition, meaningZh: entry.meaningZh,
    exampleText: entry.exampleText, exampleTranslation: entry.exampleTranslation,
    sources: { ...entry.enrichment.sources }, pronunciation: pronunciationFor(entry) }
}

// A read adapter, not a destructive migration. Old records keep their IDs and
// schedules and can be edited without recreating words or study cards.
export function sensesFor(word: WordDraft): WordSense[] {
  return word.senses?.length ? word.senses : [{ id: 'legacy', partOfSpeech: word.partOfSpeech ?? '',
    definition: word.definition, meaningZh: word.meaningZh, exampleText: word.exampleText,
    exampleTranslation: word.exampleTranslation, sources: { ...word.enrichment?.sources }, pronunciation: pronunciationFor(word) }]
}

export function hasExample(sense: WordSense): boolean {
  return Boolean(sense.exampleText.trim() || sense.personalExamples?.some(example => example.text.trim()))
}

export function examplesFor(sense: WordSense): (PersonalExample & { source?: SourceCredit; translationSource?: SourceCredit })[] {
  const personal = sense.personalExamples ?? []
  if (!sense.exampleText.trim()) return personal
  return [{ id: '', text: sense.exampleText, translation: sense.exampleTranslation,
    source: sense.sources.exampleText, translationSource: sense.sources.exampleTranslation }, ...personal]
}

function validatePersonalExamples(value: unknown): PersonalExample[] | undefined {
  if (value === undefined) return
  if (!Array.isArray(value)) throw new Error('自定义例句格式无效。')
  const ids = new Set<string>()
  const examples: PersonalExample[] = []
  for (const row of value) {
    if (!row || typeof row.id !== 'string' || !row.id.trim() || row.id.length > 300 || ids.has(row.id)
      || typeof row.text !== 'string' || typeof row.translation !== 'string' || row.text.length > 2000 || row.translation.length > 2000) {
      throw new Error('自定义例句格式无效。')
    }
    ids.add(row.id)
    const text = row.text.trim(), translation = row.translation.trim()
    if (!text && translation) throw new Error('请为例句译文填写英文原句。')
    if (text) examples.push({ id: row.id, text, translation })
  }
  return examples.length ? examples : undefined
}

export function validateSenses(value: unknown): WordSense[] {
  if (!Array.isArray(value)) throw new Error('词义数据无效。')
  const ids = new Set<string>()
  let hasPrimary = false
  return value.map(raw => {
    if (!raw || typeof raw !== 'object') throw new Error('词义数据无效。')
    const sense = raw as WordSense
    for (const [field, limit] of [['id', 300], ['partOfSpeech', 80], ['definition', 1000], ['meaningZh', 500], ['exampleText', 2000], ['exampleTranslation', 2000]] as const) {
      if (typeof sense[field] !== 'string' || sense[field].length > limit) throw new Error('词义内容无效或过长。')
    }
    if (!sense.id.trim() || ids.has(sense.id)) throw new Error('词义 ID 为空或重复。')
    ids.add(sense.id)
    if (sense.isPrimary !== undefined && typeof sense.isPrimary !== 'boolean') throw new Error('主要复习词义标记无效。')
    if (sense.isPrimary) {
      if (hasPrimary) throw new Error('只能选择一个主要复习词义。')
      hasPrimary = true
    }
    if (!sense.sources || typeof sense.sources !== 'object' || Array.isArray(sense.sources)) throw new Error('词义缺少来源信息。')
    // Ignore retired assessments in legacy backups without altering the input record.
    if (sense.unavailableFields !== undefined && !validSenseFields(sense.unavailableFields)) throw new Error('词典引用无效。')
    const clean = { ...sense }
    Reflect.deleteProperty(clean, 'learningPriority')
    return JSON.parse(JSON.stringify({ ...clean, personalExamples: validatePersonalExamples(sense.personalExamples), partOfSpeech: sense.partOfSpeech.trim(), definition: sense.definition.trim(),
      meaningZh: sense.meaningZh.trim(), exampleText: sense.exampleText.trim(), exampleTranslation: sense.exampleTranslation.trim() })) as WordSense
  })
}

export const senseTextFields = ['definition', 'meaningZh', 'exampleText', 'exampleTranslation'] as const

export function validSenseFields(value: unknown): value is SenseField[] {
  return Array.isArray(value) && value.length > 0 && value.length <= senseTextFields.length &&
    new Set(value).size === value.length && value.every(field => senseTextFields.includes(field))
}

export function primarySenseFor(word: WordDraft): WordSense {
  const senses = sensesFor(word)
  return senses.find(sense => sense.isPrimary) ?? senses[0]!
}

// Keep the persisted summary and first sense aligned with the learning view.
// Pronunciation and word-family metadata belong to the word, so retain them.
export function withPrimarySense<T extends WordDraft>(word: T): T {
  if (!word.senses?.length) return word
  const primary = primarySenseFor(word)
  const sources = { ...word.enrichment?.sources }
  for (const field of senseTextFields) {
    delete sources[field]
    if (primary.sources[field]) sources[field] = primary.sources[field]
  }
  return { ...word, partOfSpeech: primary.partOfSpeech, definition: primary.definition, meaningZh: primary.meaningZh,
    exampleText: primary.exampleText, exampleTranslation: primary.exampleTranslation,
    senses: [primary, ...word.senses.filter(sense => sense.id !== primary.id)],
    ...(word.enrichment ? { enrichment: { ...word.enrichment, sources } } : {}) }
}
