import { pronunciationFor, type ContentField, type LookupEntry, type WordSense } from './content'
import type { WordDraft } from './models'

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

export function validateSenses(value: unknown): WordSense[] {
  if (!Array.isArray(value) || value.length > 12) throw new Error('每个单词最多保存 12 个独立词义。')
  const ids = new Set<string>()
  return value.map(raw => {
    if (!raw || typeof raw !== 'object') throw new Error('词义数据无效。')
    const sense = raw as WordSense
    for (const [field, limit] of [['id', 300], ['partOfSpeech', 80], ['definition', 1000], ['meaningZh', 500], ['exampleText', 2000], ['exampleTranslation', 2000]] as const) {
      if (typeof sense[field] !== 'string' || sense[field].length > limit) throw new Error('词义内容无效或过长。')
    }
    if (!sense.id.trim() || ids.has(sense.id)) throw new Error('词义 ID 为空或重复。')
    ids.add(sense.id)
    if (!sense.sources || typeof sense.sources !== 'object' || Array.isArray(sense.sources)) throw new Error('词义缺少来源信息。')
    return JSON.parse(JSON.stringify({ ...sense, partOfSpeech: sense.partOfSpeech.trim(), definition: sense.definition.trim(),
      meaningZh: sense.meaningZh.trim(), exampleText: sense.exampleText.trim(), exampleTranslation: sense.exampleTranslation.trim() })) as WordSense
  })
}

export const senseTextFields = ['definition', 'meaningZh', 'exampleText', 'exampleTranslation'] as const

// Old translations stay readable until a successful, explicitly saved edit.
// A user's correction must never become eligible for automatic replacement.
export function isLegacyTranslation(sense: WordSense, field: ContentField): boolean {
  const source = sense.sources[field]
  return (field === 'meaningZh' || field === 'exampleTranslation')
    && source?.name === 'MyMemory 自动翻译' && !source.modified
}

export function needsAiCompletion(sense: WordSense): boolean {
  return !sense.partOfSpeech.trim() || senseTextFields.some(field => !sense[field].trim() || isLegacyTranslation(sense, field))
}
