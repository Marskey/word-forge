import type { WordSense } from './content'
import { normalizeLemma, validateWord } from './learning'
import { senseTextFields } from './senses'
import { parseTags } from './tags'

export interface EditorWord {
  lemma: string
  phonetic: string
  tags: string[]
  senses: WordSense[]
}

const senseKeys = ['partOfSpeech', ...senseTextFields, 'personalExamples']
const wordKeys = ['lemma', 'phonetic', 'tags', 'senses']

export function formatWordJson(word: EditorWord) {
  return JSON.stringify({
    lemma: word.lemma, phonetic: word.phonetic, tags: word.tags,
    senses: word.senses.map(({ partOfSpeech, definition, meaningZh, exampleText, exampleTranslation, personalExamples }) => ({
      partOfSpeech, definition, meaningZh, exampleText, exampleTranslation,
      personalExamples: personalExamples?.map(({ text, translation }) => ({ text, translation })),
    })),
  }, null, 2)
}

export class WordJsonError extends Error {
  constructor(readonly template: string, readonly field: string) { super(template.replace('{0}', () => field)) }
}

function object(value: unknown, path: string, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new WordJsonError('{0} 应为一个对象。', path)
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw new WordJsonError('不支持字段 {0}。', path + '.' + key)
  }
  return value as Record<string, unknown>
}

function string(value: unknown, path: string, fallback = '') {
  if (value === undefined) return fallback
  if (typeof value !== 'string') throw new WordJsonError('{0} 应为字符串。', path)
  return value.trim()
}

function readSense(row: Record<string, unknown>, path: string, previous?: WordSense): WordSense {
  const sense: WordSense = previous ? { ...previous, sources: { ...previous.sources } } : {
    id: crypto.randomUUID(), partOfSpeech: '', definition: '', meaningZh: '', exampleText: '', exampleTranslation: '', sources: {},
  }
  sense.partOfSpeech = string(row.partOfSpeech, path + '.partOfSpeech', sense.partOfSpeech)
  for (const key of senseTextFields) {
    const value = string(row[key], path + '.' + key, sense[key])
    if (value !== sense[key] && sense.sources[key]) sense.sources[key] = { ...sense.sources[key], modified: true }
    sense[key] = value
  }
  if (row.personalExamples !== undefined) {
    if (!Array.isArray(row.personalExamples)) throw new WordJsonError('{0} 应为数组。', path + '.personalExamples')
    sense.personalExamples = row.personalExamples.map((raw, i) => {
      const prefix = `${path}.personalExamples[${i}]`
      const example = object(raw, prefix, ['text', 'translation'])
      const text = string(example.text, prefix + '.text')
      if (!text) throw new WordJsonError('{0} 不能为空。', prefix + '.text')
      return { id: previous?.personalExamples?.[i]?.id ?? crypto.randomUUID(), text, translation: string(example.translation, prefix + '.translation') }
    })
  }
  return sense
}

export function parseWordJson(input: string, current: EditorWord): EditorWord {
  const text = input.trim()
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text)
  let raw: unknown
  try { raw = JSON.parse(fenced?.[1] ?? text) }
  catch { throw new Error('JSON 格式有误，请检查双引号、逗号和括号。') }
  const data = object(raw, 'JSON', [...wordKeys, ...senseKeys])
  if (!Object.keys(data).length) throw new Error('请填写一个单词的 JSON 数据。')
  const lemma = normalizeLemma(string(data.lemma, 'lemma', current.lemma))
  const previous = lemma === normalizeLemma(current.lemma) ? current : undefined
  const phonetic = string(data.phonetic, 'phonetic', previous?.phonetic)
  let tags = previous?.tags ?? []
  if (data.tags !== undefined) {
    if (!Array.isArray(data.tags)) throw new WordJsonError('{0} 应为数组。', 'tags')
    tags = parseTags(data.tags.map((tag, i) => string(tag, `tags[${i}]`)).join(','))
  }

  // Merge by form position. A partial edit keeps omitted fields and later senses.
  const senses = previous?.senses.slice() ?? []
  if (data.senses === undefined) {
    senses[0] = readSense(data, 'JSON', senses[0])
  } else {
    if (senseKeys.some(key => key in data)) throw new Error('使用 senses 时，请把词义字段放在数组中。')
    if (!Array.isArray(data.senses) || !data.senses.length) throw new Error('senses 应为非空数组。')
    data.senses.forEach((raw, i) => {
      const path = `senses[${i}]`
      senses[i] = readSense(object(raw, path, senseKeys), path, senses[i])
    })
  }
  const primary = senses[0]!
  const draft = validateWord({ lemma, phonetic, tags, senses, definition: primary.definition, meaningZh: primary.meaningZh,
    exampleText: primary.exampleText, exampleTranslation: primary.exampleTranslation })
  return { lemma, phonetic: draft.phonetic, tags: draft.tags, senses: draft.senses! }
}
