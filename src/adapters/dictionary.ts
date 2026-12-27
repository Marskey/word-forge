import { normalizeLemma } from '../domain/learning'
import type { LookupEntry, LookupResult, PronunciationResult } from '../domain/content'
import { cacheOnlineEntries, cachedOnlineEntries, dictionaryGeneration, lookupKey, lookupLocalDictionary, lookupLocalHeadwords, type LocalDictionaryEntry } from './local-dictionary'
import { mwRecordingUrl } from '../domain/recording'
import type { PronunciationSource } from '../stores/preferences'
import { accountFetch } from './api'
import { validateWordFrequency } from '../domain/word-frequency'
import type { WordDraft } from '../domain/models'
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

// The editor and cloud schema have shorter fields than a few unabridged MW definitions.
function excerpt(text: string, limit: number) {
  return text.length <= limit ? text : text.slice(0, limit - 1).trimEnd() + '…'
}

export function localLearningContent(word: string, matches: LocalDictionaryEntry[]): LookupResult | undefined {
  const lemma = normalizeLemma(word)
  const entries: LookupEntry[] = []
  for (const match of matches) {
    // Related forms are useful in previews, but must not inherit a base word's senses or audio.
    if (lookupKey(match.headword) !== lookupKey(lemma)) continue
    const url = 'https://www.merriam-webster.com/dictionary/' + encodeURIComponent(match.headword)
    const credit = { name: 'Merriam-Webster Collegiate Dictionary', url, exportable: false }
    const translation = { ...credit, name: 'GPT-6 Luna · Merriam-Webster', note: 'AI 翻译' }
    const phonetic = match.collegiate.find(([kind]) => kind === 'pr')?.[1] ?? ''
    const recordingUrl = match.audioId && mwRecordingUrl(match.audioId)
    let partOfSpeech = ''
    let number = 0
    let sense: LookupEntry | undefined
    for (const [kind, text, zh] of match.collegiate) {
      if (kind === 'pos') partOfSpeech = text
      if (kind === 'pos' || kind === 'cxs') sense = undefined
      if (kind === 'dt') {
        const id = `mw-local:${match.id}:${++number}`
        sense = {
          id, lemma, partOfSpeech, definition: excerpt(text, 1000), meaningZh: excerpt(zh ?? '', 500),
          phonetic: phonetic.length <= 200 ? phonetic : '', exampleText: '', exampleTranslation: '',
          enrichment: { lemma, entryId: id, sources: { definition: credit,
            ...(zh ? { meaningZh: translation } : {}) } },
        }
        if (sense.phonetic || recordingUrl) {
          sense.enrichment.sources.phonetic = credit
          sense.enrichment.pronunciation = {
            source: 'merriam-webster', product: 'collegiate', entryId: String(match.id), dialect: 'en-US',
            notation: 'mw', transcription: sense.phonetic, ...(recordingUrl ? { recordingUrl, recordingSourceUrl: url } : {}),
          }
        }
        entries.push(sense)
      } else if (kind === 'vi' && sense && !sense.exampleText) {
        sense.exampleText = text
        sense.enrichment.sources.exampleText = credit
        if (zh) {
          sense.exampleTranslation = zh
          sense.enrichment.sources.exampleTranslation = translation
        }
      }
    }
  }
  if (!entries.length) return
  remember(lemma, entries)
  return { entries, warnings: [], local: true }
}

const online = new OnlineDictionaryProvider()
const originals = new Map<string, Map<string, LookupEntry>>()
let edition = dictionaryGeneration()

export function dictionaryEntries(lemma: string) {
  if (edition !== dictionaryGeneration()) {
    edition = dictionaryGeneration()
    originals.clear()
  }
  return originals.get(lemma)
}

function remember(lemma: string, entries: LookupEntry[]) {
  const byId = dictionaryEntries(lemma) ?? new Map<string, LookupEntry>()
  for (const entry of entries) {
    if (entry.lemma === lemma) byId.set(entry.id, structuredClone(entry))
  }
  originals.set(lemma, byId)
  if (originals.size > 10000) originals.delete(originals.keys().next().value!)
}

async function onlineLookup(word: string, signal?: AbortSignal, source?: PronunciationSource) {
  const result = await online.lookup(word, signal, source)
  const lemma = normalizeLemma(word)
  if (result.entries.length) {
    remember(lemma, result.entries)
    await cacheOnlineEntries(lemma, result.entries).catch(() => undefined)
  }
  return result
}

// Resolve by exact lemma and sense ID. Never ask an online provider to
// substitute a different definition for a missing local pack.
export async function prepareDictionary(words: WordDraft[], cachedOnly = false) {
  const heads = new Set<string>(), fallback = new Map<string, boolean>()
  for (const word of words) {
    const { lemma, enrichment } = word
    if (!enrichment) continue
    const refs = enrichment.dictionarySenses
    const items = refs ?? (word.senses?.length ? word.senses : [{ id: enrichment.entryId }])
    for (const { id } of items) {
      if (dictionaryEntries(lemma)?.has(id)) continue
      if (id.startsWith('mw-local:')) heads.add(lemma)
      else if (/^(wiktionary|mw-content):/.test(id)) fallback.set(lemma, !!refs || !!fallback.get(lemma))
    }
  }
  const matches = await lookupLocalHeadwords([...heads], cachedOnly)
  for (const [lemma, entries] of matches) localLearningContent(lemma, entries)
  const lookups = [...fallback]
  for (let index = 0; index < lookups.length; index += 4) {
    await Promise.all(lookups.slice(index, index + 4).map(async ([lemma, required]) => {
      const entries = await cachedOnlineEntries(lemma)
      if (entries?.length) remember(lemma, entries)
      else if (required && !cachedOnly && navigator.onLine !== false) await onlineLookup(lemma, AbortSignal.timeout(5000)).catch(() => undefined)
    }))
  }
}

export const dictionary: DictionaryProvider = {
  async lookup(word, signal, pronunciationSource) {
    const matches = await lookupLocalDictionary(word, signal).catch(() => [])
    signal?.throwIfAborted()
    const local = localLearningContent(word, matches)
    if (local) return local
    if (navigator.onLine === false) return { entries: [], warnings: ['离线词典中没有可用的释义，请手动填写或联网后重试。'] }
    return onlineLookup(word, signal, pronunciationSource)
  },
}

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
