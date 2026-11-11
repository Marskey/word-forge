import { accountFetch, AccountAccessError } from './api'
import { commonsFilename, maxAudioBytes, maxAudioCacheBytes, recordingUrl, type CachedAudio, type CachedAudioMetadata } from '../domain/audio-cache'
import type { DictionaryPronunciation, SourceCredit } from '../domain/content'

export class AudioStorageError extends Error {}

// Keeps cache controls in sync with playback without coupling the player to Pinia.
export const audioCacheEvents = new EventTarget()

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('录音存储失败。'))
  })
}

export class AudioCacheRepository {
  private connection?: Promise<IDBDatabase>
  constructor(private readonly name = 'wordforge-audio-v1', private readonly limit = maxAudioCacheBytes) {}

  private open(): Promise<IDBDatabase> {
    if (this.connection) return this.connection
    this.connection = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') { reject(new Error('此浏览器不支持本地录音存储。')); return }
      const opening = indexedDB.open(this.name, 1)
      opening.onupgradeneeded = () => {
        // Metadata can be listed without reading every audio buffer into memory.
        opening.result.createObjectStore('tracks', { keyPath: 'url' })
        opening.result.createObjectStore('data', { keyPath: 'url' })
      }
      opening.onsuccess = () => {
        const db = opening.result
        db.onversionchange = () => { db.close(); this.connection = undefined }
        resolve(db)
      }
      opening.onerror = () => { this.connection = undefined; reject(opening.error) }
      opening.onblocked = () => { this.connection = undefined; reject(new Error('录音存储被其他标签页阻止，请关闭其他标签页后重试。')) }
    })
    return this.connection
  }

  private async transaction<T>(mode: IDBTransactionMode, work: (tx: IDBTransaction) => Promise<T>): Promise<T> {
    const db = await this.open()
    const tx = db.transaction(['tracks', 'data'], mode)
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error ?? new Error('录音保存未完成，请重试。'))
      tx.onerror = () => { /* The abort handler reports failure. */ }
    })
    void done.catch(() => undefined)
    try { const value = await work(tx); await done; return value }
    catch (error) {
      try { tx.abort() } catch { /* Already finished. */ }
      await done.catch(() => undefined)
      if (error instanceof DOMException && error.name === 'QuotaExceededError') throw new AudioStorageError('本机存储空间不足，请先清理已下载录音。', { cause: error })
      throw error
    }
  }

  list(): Promise<CachedAudioMetadata[]> {
    return this.transaction('readonly', tx => result(tx.objectStore('tracks').getAll()))
  }

  get(url: string): Promise<CachedAudio | undefined> {
    return this.transaction('readonly', async tx => {
      const [meta, body] = await Promise.all([
        result(tx.objectStore('tracks').get(url)) as Promise<CachedAudioMetadata | undefined>,
        result(tx.objectStore('data').get(url)) as Promise<{ url: string; data: ArrayBuffer } | undefined>,
      ])
      return meta && body?.data.byteLength === meta.bytes ? { ...meta, data: body.data } : undefined
    })
  }

  put(recording: CachedAudio): Promise<CachedAudioMetadata> {
    if (!recording.data.byteLength || recording.data.byteLength !== recording.bytes || recording.bytes > maxAudioBytes) return Promise.reject(new Error('录音大小无效，未保存。'))
    return this.transaction('readwrite', async tx => {
      const tracks = tx.objectStore('tracks')
      const all = await result(tracks.getAll()) as CachedAudioMetadata[]
      const size = all.filter(track => track.url !== recording.url).reduce((sum, track) => sum + track.bytes, 0) + recording.bytes
      if (size > this.limit) throw new AudioStorageError('已达到录音空间上限，请清理部分录音后重试。')
      const { data, ...metadata } = recording
      await result(tx.objectStore('data').put({ url: metadata.url, data }))
      await result(tracks.put(metadata))
      return metadata
    })
  }

  importRecordings(recordings: CachedAudio[]): Promise<number> {
    if (recordings.some(recording => !recording.data.byteLength || recording.data.byteLength !== recording.bytes || recording.bytes > maxAudioBytes)) return Promise.reject(new Error('录音大小无效，未导入。'))
    return this.transaction('readwrite', async tx => {
      const tracks = tx.objectStore('tracks')
      const all = await result(tracks.getAll()) as CachedAudioMetadata[]
      const urls = new Set(all.map(track => track.url))
      let size = all.reduce((sum, track) => sum + track.bytes, 0)
      let added = 0
      for (const recording of recordings) {
        if (urls.has(recording.url)) continue
        size += recording.bytes
        if (size > this.limit) throw new AudioStorageError('录音空间不足，单词已保留；清理部分录音后可重新导入此备份。')
        const { data, ...metadata } = recording
        await result(tx.objectStore('data').add({ url: metadata.url, data }))
        await result(tracks.add(metadata))
        urls.add(recording.url)
        added++
      }
      return added
    })
  }

  remove(url?: string): Promise<void> {
    return this.transaction('readwrite', async tx => {
      for (const name of ['tracks', 'data']) await result(url ? tx.objectStore(name).delete(url) : tx.objectStore(name).clear())
    })
  }

  async close(): Promise<void> {
    if (this.connection) (await this.connection).close()
    this.connection = undefined
  }
}

export async function fetchRecording(pronunciation: DictionaryPronunciation, signal?: AbortSignal, fetcher: typeof fetch = fetch): Promise<CachedAudio> {
  return (await requestRecording(pronunciation, false, signal, fetcher)).recording
}

export function fetchPlayableRecording(pronunciation: DictionaryPronunciation, signal?: AbortSignal, fetcher: typeof fetch = fetch) {
  return requestRecording(pronunciation, pronunciation.source === 'merriam-webster', signal, fetcher)
}

async function requestRecording(pronunciation: DictionaryPronunciation, playback: boolean, signal: AbortSignal | undefined, fetcher: typeof fetch) {
  const url = recordingUrl(pronunciation)
  if (!url) throw new Error('没有可下载的配套美式录音。')
  const file = pronunciation.source === 'wiktionary' ? commonsFilename(pronunciation.recordingSourceUrl) : undefined
  if (pronunciation.source === 'wiktionary' && !file) throw new Error('缺少录音来源文件，请重新查词后再下载。')
  const params = new URLSearchParams({ source: pronunciation.source, url, ...(file ? { file } : {}), ...(playback ? { playback: '1' } : {}) })
  const response = await accountFetch(`/api/audio-download?${params}`, { signal: AbortSignal.any([AbortSignal.timeout(playback ? 12000 : 30000), ...(signal ? [signal] : [])]), cache: 'no-store', credentials: 'same-origin', redirect: 'error' }, fetcher)
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: string; code?: string }
    if (response.status === 401 || body.code?.startsWith('auth-') || body.code === 'access-denied') throw new AccountAccessError(body.error || '请先登录后使用此功能。')
    throw new Error(body.error || '录音下载失败，请重试。')
  }
  if (!response.headers.get('content-type')?.startsWith('audio/mpeg') || !response.body) throw new Error('下载结果不是有效的 MP3 录音。')
  let credit: SourceCredit
  try {
    credit = JSON.parse(decodeURIComponent(response.headers.get('X-WordForge-Audio-Credit') ?? '')) as SourceCredit
    if (!credit.name || !credit.url || !credit.licenseUrl || !credit.licenseName) throw new Error('Missing credit')
  } catch { throw new Error('缺少录音署名或许可，未保存。') }
  const reader = response.body.getReader()
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxAudioBytes) throw new Error('录音超过 2 MB，未保存。')
      chunks.push(new Uint8Array(value))
    }
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock() }
  const data = await new Blob(chunks).arrayBuffer()
  const bytes = new Uint8Array(data)
  if (!size || !((bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) || (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0))) throw new Error('录音数据不完整或格式无效，未保存。')
  const recording: CachedAudio = { url, source: pronunciation.source, credit, savedAt: new Date().toISOString(), bytes: size, data }
  return { recording, cacheAllowed: !playback || response.headers.get('X-WordForge-Audio-Cache') === '1' }
}

export let audioCacheRepository = new AudioCacheRepository()
export async function setAudioCacheScope(userId?: string): Promise<void> {
  const previous = audioCacheRepository
  audioCacheRepository = new AudioCacheRepository(userId ? `wordforge-audio-v1:${userId}` : 'wordforge-audio-v1')
  audioCacheEvents.dispatchEvent(new Event('scope'))
  await previous.close()
}
