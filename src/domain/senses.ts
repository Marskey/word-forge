import { pronunciationFor, sensePriorityLevels, type ContentField, type LookupEntry, type PersonalExample, type SourceCredit, type WordSense, type SensePriorityLevel } from './content'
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
    if (sense.learningPriority !== undefined) {
      const priority = sense.learningPriority
      if (!priority || !sensePriorityLevels.includes(priority.level) || typeof priority.definition !== 'string' || priority.definition.length > 1000
        || typeof priority.partOfSpeech !== 'string' || priority.partOfSpeech.length > 80 || !priority.source
        || (priority.meaningZh !== undefined && (typeof priority.meaningZh !== 'string' || priority.meaningZh.length > 500))
        || priority.source.name !== 'DeepSeek AI 生成' || priority.source.url !== 'https://www.deepseek.com/') throw new Error('词义学习优先级无效。')
    }
    return JSON.parse(JSON.stringify({ ...sense, personalExamples: validatePersonalExamples(sense.personalExamples), partOfSpeech: sense.partOfSpeech.trim(), definition: sense.definition.trim(),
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

export function sensePriorityFor(sense: WordSense): SensePriorityLevel | undefined {
  const priority = sense.learningPriority
  return priority && priority.definition === sense.definition && priority.partOfSpeech === sense.partOfSpeech
    && (priority.meaningZh === undefined || priority.meaningZh === sense.meaningZh) ? priority.level : undefined
}

export function needsAiAssistance(sense: WordSense): boolean {
  return needsAiCompletion(sense) || !sensePriorityFor(sense)
}

export function groupSenses(senses: WordSense[], preservePlacement = false) {
  const indexed = senses.map((sense, index) => ({ sense, index }))
  const primary = indexed.find(({ sense }) => sense.isPrimary)
  const remaining = indexed.filter(item => item !== primary)
  const levelFor = (sense: WordSense) => preservePlacement ? sense.learningPriority?.level : sensePriorityFor(sense)
  const visible = [...(primary ? [primary] : []), ...remaining.filter(({ sense }) => !levelFor(sense) || levelFor(sense) === 'core')]
  const other = remaining.filter(({ sense }) => ['useful', 'specialized'].includes(levelFor(sense) ?? ''))
    .sort((a, b) => Number(levelFor(a.sense) === 'specialized') - Number(levelFor(b.sense) === 'specialized'))
  // Even an entirely specialist word should offer one meaning immediately.
  if (!visible.length && other.length) visible.push(other.shift()!)
  return { visible, other }
}

export function primarySenseFor(word: WordDraft): WordSense {
  return groupSenses(sensesFor(word)).visible[0]!.sense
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
