import type { SourceCredit, WordEnrichment } from './content.ts'

export const frequencyDataset = 'wordfreq-en-v3.2' as const
export const frequencySource: SourceCredit = {
  name: 'wordfreq', author: 'Robyn Speer', url: 'https://github.com/rspeer/wordfreq',
  licenseName: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
  note: '英语 large 词表；语料约截至 2021 年。包含 SUBTLEX（Marc Brysbaert 等）的公开数据。',
}

export interface WordFrequency {
  zipf: number | null
  dataset: typeof frequencyDataset
  source: SourceCredit
}

export function validateWordFrequency(value: unknown): WordFrequency {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('词频数据无效。')
  const item = value as Record<string, unknown>
  if (item.dataset !== frequencyDataset || (item.zipf !== null &&
    (typeof item.zipf !== 'number' || !Number.isFinite(item.zipf) || item.zipf < 1 || item.zipf > 8))) throw new Error('词频数据无效。')
  const source = item.source as Partial<SourceCredit> | undefined
  if (!source || Object.entries(frequencySource).some(([key, expected]) => source[key as keyof SourceCredit] !== expected)) throw new Error('词频来源无效。')
  return { zipf: item.zipf as number | null, dataset: frequencyDataset, source: { ...frequencySource } }
}

export function frequencyLevel(zipf: number | null) {
  if (zipf === null) return { id: 'unknown', label: '暂无词频数据', advice: '未收录不代表生僻；短语不按组成词推算词频。' }
  if (zipf >= 5) return { id: 'high', label: '高频', advice: '通用英语中出现频繁，建议优先掌握。' }
  if (zipf >= 4) return { id: 'common', label: '常见', advice: '通用英语中较常见，值得学习。' }
  if (zipf >= 3) return { id: 'uncommon', label: '较少见', advice: '可根据阅读和工作需要学习。' }
  return { id: 'low', label: '低频', advice: '通用英语中较少出现；专业词仍可能对你的工作很重要。' }
}

export function frequencyFor(word: { lemma: string; enrichment?: WordEnrichment }): WordFrequency | undefined {
  if (word.enrichment?.lemma !== word.lemma || !word.enrichment?.frequency) return undefined
  try { return validateWordFrequency(word.enrichment.frequency) } catch { return undefined }
}
