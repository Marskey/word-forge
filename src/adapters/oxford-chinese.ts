export interface LocalDictionaryEntry { headword: string; blocks: string[] }
interface Manifest { format: number; version: string }
const base = `${import.meta.env?.BASE_URL ?? '/'}data/oxford-chinese`
const storageName = `wordforge:${base}`
const cache = new Map<string, unknown>()
let cacheGeneration = 0
let storageBusy = false

export function lookupKey(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/ß/g, 'ss').replace(/ς/g, 'σ').replace(/[’‘]/g, "'").trim().replace(/\s+/gu, ' ')
}

export function lookupBucket(value: string): string {
  let hash = 2166136261
  for (const byte of new TextEncoder().encode(value)) hash = Math.imul(hash ^ byte, 16777619) >>> 0
  return (hash % 256).toString(16).padStart(2, '0')
}

async function load(path: string, signal?: AbortSignal): Promise<unknown> {
  signal?.throwIfAborted()
  const generation = cacheGeneration
  const saved = await globalThis.caches?.match(`${base}/${path}`, { cacheName: storageName }).catch(() => undefined)
  signal?.throwIfAborted()
  if (saved && generation === cacheGeneration) return saved.json()
  if (cache.has(path)) return cache.get(path)
  const response = await fetchDictionaryFile(path, signal)
  const value: unknown = await response.json()
  if (generation !== cacheGeneration) return value
  // Only completed requests are shared, so closing one dialog cannot abort another.
  cache.set(path, value)
  while (cache.size > 33) cache.delete(cache.keys().next().value!)
  return value
}

async function fetchDictionaryFile(path: string, signal?: AbortSignal): Promise<Response> {
  const response = await fetch(`${base}/${path}`, { signal, cache: 'no-store' })
  if (!response.ok) throw new Error('本地词典暂不可用，请重试。')
  return response
}

async function openDownloadedDictionary(): Promise<Cache | undefined> {
  if (await globalThis.caches?.has(storageName)) return caches.open(storageName)
}

function readManifest(value: unknown): Manifest {
  if (!object(value) || value.format !== 1 || typeof value.version !== 'string' || !/^[a-f0-9]{20}$/.test(value.version)) throw new Error('本地词典版本无效。')
  return { format: value.format, version: value.version }
}

export async function dictionaryDownloadStatus(): Promise<'empty' | 'partial' | 'ready'> {
  const storage = await openDownloadedDictionary()
  if (await storage?.match(`${base}/manifest.json`)) return 'ready'
  return (await storage?.keys())?.length ? 'partial' : 'empty'
}

export async function downloadDictionary(onProgress: (done: number, total: number) => void): Promise<void> {
  if (storageBusy) throw new Error('词典正在处理中。')
  storageBusy = true
  try {
    if (await dictionaryDownloadStatus() === 'ready') return
    const manifestResponse = await fetchDictionaryFile('manifest.json', AbortSignal.timeout(30_000))
    const { version } = readManifest(await manifestResponse.clone().json())
    const storage = await caches.open(storageName)
    const paths = ['aliases', 'entries'].flatMap(kind =>
      Array.from({ length: 256 }, (_, bucket) => `${version}/${kind}/${bucket.toString(16).padStart(2, '0')}.json`))

    let done = 0
    onProgress(done, paths.length)
    for (let index = 0; index < paths.length; index += 8) {
      const results = await Promise.allSettled(paths.slice(index, index + 8).map(async path => {
        const url = `${base}/${path}`
        if (!await storage.match(url)) {
          const response = await fetchDictionaryFile(path, AbortSignal.timeout(30_000))
          if (!object(await response.clone().json())) throw new Error('本地词典分片无效。')
          await storage.put(url, response)
        }
        onProgress(++done, paths.length)
      }))
      const failure = results.find(result => result.status === 'rejected')
      if (failure) throw failure.reason
    }
    await storage.put(`${base}/manifest.json`, manifestResponse)
  } finally {
    storageBusy = false
  }
}

export async function clearDownloadedDictionary(): Promise<void> {
  if (storageBusy) throw new Error('词典正在处理中。')
  storageBusy = true
  try {
    await caches.delete(storageName)
    cacheGeneration++
    cache.clear()
  } finally {
    storageBusy = false
  }
}

function object(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value) }

// Candidates for regular plurals and third-person verbs, checked against real
// noun/verb entries below. Exact dictionary entries always take precedence.
function baseHeadwords(key: string): string[] {
  if (!/^[a-z]{3,}s$/.test(key) || /(?:ss|us|is)$/.test(key)) return []
  const candidates = [key.slice(0, -1)]
  if (/[^aeiou]ies$/.test(key)) candidates.push(`${key.slice(0, -3)}y`)
  if (/(?:s|x|z|ch|sh|[^aeiou]o)es$/.test(key)) candidates.push(key.slice(0, -2))
  return [...new Set(candidates)]
}

async function entriesForKeys(keys: string[], version: string, signal?: AbortSignal): Promise<LocalDictionaryEntry[]> {
  const aliases = new Map(await Promise.all([...new Set(keys.map(lookupBucket))].map(async shard => [shard, await load(`${version}/aliases/${shard}.json`, signal)] as const)))
  const ids = new Set<string>()
  for (const key of keys) {
    const shard = aliases.get(lookupBucket(key))
    if (!object(shard)) throw new Error('本地词典索引无效。')
    const matches = Object.hasOwn(shard, key) ? shard[key] : []
    if (!Array.isArray(matches) || !matches.every(id => typeof id === 'string' && /^\d+$/.test(id))) throw new Error('本地词典索引无效。')
    for (const id of matches) ids.add(id)
  }
  const shards = new Map(await Promise.all([...new Set([...ids].map(lookupBucket))].map(async shard => [shard, await load(`${version}/entries/${shard}.json`, signal)] as const)))
  return [...ids].map(id => {
    const shard = shards.get(lookupBucket(id))
    const entry = object(shard) ? shard[id] : undefined
    if (!object(entry) || typeof entry.headword !== 'string' || !Array.isArray(entry.blocks) || !entry.blocks.every(block => typeof block === 'string')) throw new Error('本地词典词条无效。')
    return { headword: entry.headword, blocks: entry.blocks as string[] }
  })
}

export async function lookupLocalDictionary(word: string, signal?: AbortSignal): Promise<LocalDictionaryEntry[]> {
  try {
    const manifest = readManifest(await load('manifest.json', signal))
    const key = lookupKey(word)
    const exact = await entriesForKeys([key], manifest.version, signal)
    if (exact.length) return exact
    const candidates = baseHeadwords(key)
    const entries = await entriesForKeys(candidates, manifest.version, signal)
    return entries.filter(entry => candidates.includes(lookupKey(entry.headword))
      && entry.blocks.some(block => /^(?:[A-Z]\.\s+)?(?:noun|(?:transitive\s+|intransitive\s+)?verb)\b/.test(block)))
  } catch (error) {
    // A retry must recover from stale manifests or malformed cached shards.
    cache.clear()
    throw error
  }
}
