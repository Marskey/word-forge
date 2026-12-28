import type { DictionaryWordForm } from './content.ts'

export function validateWordForms(value: unknown): DictionaryWordForm[] {
  if (!Array.isArray(value) || value.length > 40) throw new Error('词形数据无效或过多。')
  const keys = new Set<string>()
  return value.map(raw => {
    if (!raw || typeof raw !== 'object') throw new Error('词形数据无效。')
    const form = raw as DictionaryWordForm
    if (typeof form.lemma !== 'string' || !/^[a-z][a-z '\-’.]*$/.test(form.lemma) || form.lemma.length > 100 ||
      !['inflection', 'derived', 'base'].includes(form.relation) || typeof form.label !== 'string' || form.label.length > 120 ||
      typeof form.partOfSpeech !== 'string' || form.partOfSpeech.length > 80 || !form.source || typeof form.source.name !== 'string' || typeof form.source.url !== 'string') throw new Error('词形数据无效。')
    const key = `${form.relation}:${form.lemma}:${form.partOfSpeech}`
    if (keys.has(key)) throw new Error('词形数据重复。')
    keys.add(key)
    return JSON.parse(JSON.stringify(form)) as DictionaryWordForm
  })
}

export const wordFormLabels = { inflection: '词形变化', derived: '派生词', base: '基础词', related: '相关词' } as const
