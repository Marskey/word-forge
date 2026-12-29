import { accountFetch } from './api'
import type { LookupEntry } from '../domain/content'

export type DictionaryPart = ['pos' | 'pr', string] | ['dt' | 'vi' | 'cxs', string, meaningZh?: string]
export interface LocalDictionaryEntry {
  id: number
  headword: string
  collegiate: DictionaryPart[]
  thesaurus: DictionaryPart[]
  audioId?: string
}
interface Shard { entries: Record<string, LocalDictionaryEntry[]>; forms: Record<string, [string, number][]> }
interface Manifest {
  format: 1
  entries: number
  bytes: number
  shards: string[]
  translatedDefinitions?: number
  translatedExamples?: number
  translatedReferences?: number
}

function addsTranslations(latest: Manifest, installed: Manifest) {
  const fields = ['translatedDefinitions', 'translatedExamples', 'translatedReferences'] as const
  return fields.every(key => (latest[key] ?? 0) >= (installed[key] ?? 0)) &&
    fields.some(key => (latest[key] ?? 0) > (installed[key] ?? 0))
}

const storageName = 'wordforge:merriam-webster-v1'
// Keep the IndexedDB key independent of the download host and build revision.
const manifestUrl = '/dictionary/manifest.json'
const legacyManifestUrl = '/api/local-dictionary?file=manifest.json'
const downloadBase = import.meta.env.VITE_DICTIONARY_BASE_URL?.trim().replace(/\/+$/, '') ||
  (import.meta.env.PROD ? 'https://raw.githubusercontent.com/Marskey/word-forge/main/public/dictionary' : '')
const memory = new Map<string, Shard>()
let manifest: Manifest | undefined
let generation = 0
let busy = false

export function dictionaryGeneration() { return generation }

// Only unedited provider responses belong in the dictionary cache.
export function cachedOnlineEntries(lemma: string) {
  return cached<LookupEntry[]>('online:' + lemma)
}
export async function cacheOnlineEntries(lemma: string, entries: LookupEntry[]) {
  await files('readwrite', store => store.put(entries, 'online:' + lemma))
}

export function lookupKey(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/ß/g, 'ss').replace(/ς/g, 'σ').replace(/[’‘]/g, "'").trim().replace(/\s+/gu, ' ')
}

function bucket(key: string, count: number) {
  let hash = 2166136261
  for (const byte of new TextEncoder().encode(key)) hash = Math.imul(hash ^ byte, 16777619) >>> 0
  return hash % count
}

async function fetchFile(file: string, signal?: AbortSignal) {
  signal?.throwIfAborted()
  if (navigator.onLine === false) throw new Error('本地词典暂不可用，请重试。')
  const timeout = AbortSignal.timeout(30_000)
  const requestSignal = signal ? AbortSignal.any([timeout, signal]) : timeout
  // Only the same-origin development endpoint accepts a Supabase token.
  const response = downloadBase
    ? await fetch(`${downloadBase}/${file}`, {
      signal: requestSignal, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
    })
    : await accountFetch(`/dictionary/${file}`, { signal: requestSignal })
  if (!response.ok) throw new Error('本地词典暂不可用，请重试。')
  return response
}

async function fetchManifest(signal?: AbortSignal): Promise<Manifest> {
  const response = await fetchFile('manifest.json', signal)
  const data = await response.json()
  if (data?.format !== 1 || !Array.isArray(data.shards) || !data.shards.length || data.shards.length > 256 ||
    !data.shards.every((s: unknown) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)) ||
    !Number.isSafeInteger(data.bytes) || data.bytes <= 0 || !Number.isSafeInteger(data.entries) || data.entries <= 0) {
    throw new Error('本地词典版本无效。')
  }
  return data
}

async function fetchShard(digest: string, signal?: AbortSignal) {
  const response = await fetchFile(digest + '.gz', signal)
  const bytes = await response.arrayBuffer()
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  if (Array.from(hash, n => n.toString(16).padStart(2, '0')).join('') !== digest) throw new Error('本地词典分片无效。')
  return bytes
}

async function downloadShard(digest: string) {
  try { return await fetchShard(digest) }
  catch (error) {
    // Retry a dropped connection or timeout once, never a failed integrity check.
    if (!downloadBase || navigator.onLine === false ||
      !(error instanceof TypeError || (error instanceof DOMException && error.name === 'TimeoutError'))) throw error
    return fetchShard(digest)
  }
}

let database: Promise<IDBDatabase> | undefined

function openDictionary() {
  return database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(storageName, 1)
    request.onupgradeneeded = () => request.result.createObjectStore('files')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => { db.close(); database = undefined }
      db.onclose = () => { database = undefined }
      resolve(db)
    }
  }).catch(error => { database = undefined; throw error })
}

async function files<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDictionary()
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('files', mode)
    const request = action(transaction.objectStore('files'))
    transaction.oncomplete = () => resolve(request.result)
    transaction.onabort = () => reject(transaction.error ?? request.error)
  })
}

function cached<T>(key: string): Promise<T | undefined> {
  return files<T>('readonly', store => store.get(key)).catch(() => undefined)
}

async function installedManifest(): Promise<Manifest | undefined> {
  return await cached<Manifest>(manifestUrl) ?? await cached<Manifest>(legacyManifestUrl)
}

async function loadManifest(signal?: AbortSignal) {
  const current = generation
  const installed = await installedManifest()
  let data = installed ?? await fetchManifest(signal)
  if (installed && !installed.translatedExamples && navigator.onLine !== false) {
    // Use the bilingual edition on demand without replacing the complete offline pack.
    try {
      const timeout = AbortSignal.timeout(3000)
      const latest = await fetchManifest(signal ? AbortSignal.any([signal, timeout]) : timeout)
      if (addsTranslations(latest, installed)) data = latest
    } catch { signal?.throwIfAborted() }
  }
  if (generation === current) manifest = data
  return data
}

async function loadShard(data: Manifest, key: string, signal?: AbortSignal, cachedOnly = false): Promise<Shard> {
  signal?.throwIfAborted()
  const digest = data.shards[bucket(key, data.shards.length)]!
  const loaded = memory.get(digest)
  if (loaded) return loaded
  const current = generation
  const local = await cached<ArrayBuffer>(digest)
  if (!local && cachedOnly) throw new Error('本地词典暂不可用，请重试。')
  const bytes = local ?? await fetchShard(digest, signal)
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  const shard = await new Response(stream).json()
  signal?.throwIfAborted()
  if (!shard?.entries || !shard.forms) throw new Error('本地词典分片无效。')
  if (current === generation) {
    memory.set(digest, shard)
    if (memory.size > 6) memory.delete(memory.keys().next().value!)
  }
  return shard
}

async function lookupInPack(data: Manifest, key: string, signal?: AbortSignal): Promise<LocalDictionaryEntry[]> {
  const shard = await loadShard(data, key, signal)
  if (Object.hasOwn(shard.entries, key)) return shard.entries[key]!
  if (!Object.hasOwn(shard.forms, key)) return []
  const matches = shard.forms[key]!
  const heads = new Map(await Promise.all([...new Set(matches.map(([head]) => head))].map(async head =>
    [head, await loadShard(data, head, signal)] as const)))
  return matches.map(([head, id]) => {
    const entry = heads.get(head)?.entries[head]?.find(item => item.id === id)
    if (!entry) throw new Error('本地词典索引无效。')
    return entry
  })
}

export async function lookupLocalDictionary(word: string, signal?: AbortSignal): Promise<LocalDictionaryEntry[]> {
  signal?.throwIfAborted()
  const key = lookupKey(word)
  if (!key) return []
  const data = manifest ?? await loadManifest(signal)
  try {
    return await lookupInPack(data, key, signal)
  } catch (error) {
    signal?.throwIfAborted()
    manifest = undefined
    const installed = await cached<Manifest>(manifestUrl)
    if (installed && addsTranslations(data, installed)) {
      return lookupInPack(installed, key, signal)
    }
    throw error
  }
}

// Library reads need exact heads only. Decompress each shard once, even when
// hundreds of words in the same snapshot share it.
export async function lookupLocalHeadwords(words: string[], cachedOnly = false) {
  const result = new Map<string, LocalDictionaryEntry[]>()
  if (!words.length) return result
  const data = cachedOnly ? await installedManifest() ?? manifest : manifest ?? await loadManifest().catch(() => undefined)
  if (!data) return result
  const groups = new Map<number, string[]>()
  for (const word of words) {
    const index = bucket(lookupKey(word), data.shards.length)
    const group = groups.get(index) ?? []
    group.push(word)
    groups.set(index, group)
  }
  const batches = [...groups.values()]
  for (let start = 0; start < batches.length; start += 4) {
    await Promise.all(batches.slice(start, start + 4).map(async group => {
      const shard = await loadShard(data, lookupKey(group[0]!), undefined, cachedOnly).catch(() => undefined)
      if (!shard) return
      for (const word of group) {
        const key = lookupKey(word)
        if (Object.hasOwn(shard.entries, key)) result.set(word, shard.entries[key]!)
      }
    }))
  }
  return result
}

export async function dictionaryDownloadSize(): Promise<number> {
  return (manifest ?? await loadManifest()).bytes
}

export async function dictionaryDownloadStatus(): Promise<'empty' | 'partial' | 'ready' | 'update'> {
  const keys = new Set(await files('readonly', store => store.getAllKeys()))
  const data = await installedManifest()
  if (data && (keys.has(manifestUrl) || keys.has(legacyManifestUrl))) {
    if (data?.shards.every(hash => keys.has(hash))) {
      return addsTranslations(manifest ?? await loadManifest(), data) ? 'update' : 'ready'
    }
  }
  return [...keys].some(key => !String(key).startsWith('online:')) ? 'partial' : 'empty'
}

export async function downloadDictionary(onProgress: (done: number, total: number) => void) {
  if (busy) throw new Error('词典正在处理中。')
  busy = true
  try {
    const data = manifest ?? await fetchManifest()
    const saved = new Set(await files('readonly', store => store.getAllKeys()))
    let done = 0
    onProgress(0, data.shards.length)
    for (let index = 0; index < data.shards.length; index += 4) {
      const results = await Promise.allSettled(data.shards.slice(index, index + 4).map(async digest => {
        if (!saved.has(digest)) {
          const bytes = await downloadShard(digest)
          await files('readwrite', store => store.put(bytes, digest))
        }
        onProgress(++done, data.shards.length)
      }))
      const failure = results.find(result => result.status === 'rejected')
      if (failure) throw failure.reason
    }
    // Only a complete installation can replace the active manifest.
    await files('readwrite', store => store.put(data, manifestUrl))
    generation++
    manifest = data
  } catch (error) {
    manifest = undefined
    throw error
  } finally { busy = false }
}

export async function clearDownloadedDictionary() {
  if (busy) throw new Error('词典正在处理中。')
  busy = true
  try {
    await files('readwrite', store => {
      store.delete(manifestUrl)
      store.delete(legacyManifestUrl)
      return store.delete(IDBKeyRange.bound('0', 'g'))
    })
    generation++
    manifest = undefined
    memory.clear()
  } finally { busy = false }
}
