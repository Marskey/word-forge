import { normalizeLemma } from '../domain/learning'
import type { LookupResult, PronunciationResult } from '../domain/content'
import type { PronunciationSource } from '../stores/preferences'
import { accountFetch } from './api'
import { validateWordFrequency } from '../domain/word-frequency'
export type { DictionaryPronunciation, LookupEntry, LookupResult } from '../domain/content'

export interface DictionaryProvider {
  lookup(word: string, signal?: AbortSignal, pronunciationSource?: PronunciationSource): Promise<LookupResult>
}

export class OnlineDictionaryProvider implements DictionaryProvider {
  async lookup(word: string, signal?: AbortSignal, pronunciationSource: PronunciationSource = 'wiktionary'): Promise<LookupResult> {
    const timeout = AbortSignal.timeout(25000)
    const response = await accountFetch(`/api/dictionary?${new URLSearchParams({ word: normalizeLemma(word), pronunciationSource })}`, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    })
    if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('查词服务暂不可用，请重试或手动填写。')
    const result = await response.json() as LookupResult & { error?: string }
    if (!response.ok) throw new Error(result.error || '查词失败，请重试或手动填写。')
    if (!Array.isArray(result.entries) || !Array.isArray(result.warnings)) throw new Error('词典返回格式异常，请重试。')
    if (result.headwords !== undefined && !Array.isArray(result.headwords)) throw new Error('词典返回格式异常，请重试。')
    if (result.pronunciation !== undefined && (result.pronunciation.source !== pronunciationSource || !Array.isArray(result.pronunciation.choices) || !Array.isArray(result.pronunciation.warnings))) throw new Error('发音来源返回格式异常，请重试。')
    if (result.frequency !== undefined) result.frequency = validateWordFrequency(result.frequency)
    return result
  }
}

export const dictionary: DictionaryProvider = new OnlineDictionaryProvider()

export async function lookupPronunciation(word: string, source: PronunciationSource, signal?: AbortSignal): Promise<PronunciationResult> {
  const response = await accountFetch(`/api/pronunciation?${new URLSearchParams({ word: normalizeLemma(word), source })}`, {
    signal: AbortSignal.any([AbortSignal.timeout(20000), ...(signal ? [signal] : [])]),
    headers: { Accept: 'application/json' }, cache: 'no-store',
  })
  if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('发音服务暂不可用，请重试。')
  const result = await response.json() as PronunciationResult & { error?: string }
  if (!response.ok) throw new Error(result.error || '发音查询失败，请重试。')
  if (!Array.isArray(result.choices) || !Array.isArray(result.warnings)) throw new Error('发音来源返回格式异常。')
  if (result.headwords !== undefined && !Array.isArray(result.headwords)) throw new Error('发音来源返回格式异常。')
  return result
}
