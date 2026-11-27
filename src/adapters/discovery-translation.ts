import { sentenceTranslationVersion, validSentenceTranslation, type SentenceTranslation } from '../domain/sentence-translation'
import { getCloudClient } from './supabase'
import { AiRequestError } from './learning-content'

async function cacheDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('wordforge-discovery-translations-v1', 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('translations', { keyPath: 'key' }).createIndex('savedAt', 'savedAt')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function cached(key: string): Promise<unknown> {
  const db = await cacheDb()
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction('translations').objectStore('translations').get(key)
      request.onsuccess = () => resolve(request.result?.value)
      request.onerror = () => reject(request.error)
    })
  } finally { db.close() }
}

async function remember(key: string, value: SentenceTranslation): Promise<void> {
  const db = await cacheDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('translations', 'readwrite')
      const store = tx.objectStore('translations')
      store.put({ key, value, savedAt: Date.now() })
      const count = store.count()
      count.onsuccess = () => {
        let excess = count.result - 1000
        if (excess <= 0) return
        const oldest = store.index('savedAt').openCursor()
        oldest.onsuccess = () => {
          const cursor = oldest.result
          if (!cursor || excess-- <= 0) return
          cursor.delete()
          cursor.continue()
        }
      }
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
      tx.onerror = () => { /* onabort handles errors. */ }
    })
  } finally { db.close() }
}

export async function translateDiscoverySentence(text: string, signal?: AbortSignal): Promise<SentenceTranslation> {
  signal?.throwIfAborted()
  const client = getCloudClient()
  const session = client ? await client.auth.getSession() : null
  const user = session?.data.session?.user
  const token = session?.data.session?.access_token
  if (session?.error || !user || !token) throw new AiRequestError('请先登录后使用 AI 翻译。', 401)
  const key = JSON.stringify([import.meta.env.VITE_SUPABASE_URL, user.id, sentenceTranslationVersion, text])
  async function assertCurrent() {
    signal?.throwIfAborted()
    const current = await client!.auth.getSession()
    if (current.error || current.data.session?.user.id !== user!.id) throw new AiRequestError('账号已切换，请重新翻译。', 401)
    signal?.throwIfAborted()
  }
  const saved = await cached(key).catch(() => undefined)
  await assertCurrent()
  if (validSentenceTranslation(saved, text)) return saved
  const response = await fetch('/api/learning-content', {
    method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ task: 'sentence-translation', text }),
    signal: AbortSignal.any([AbortSignal.timeout(45000), ...(signal ? [signal] : [])]),
  })
  const body = await response.json()
  await assertCurrent()
  if (!response.ok) throw new AiRequestError(body?.error || 'AI 翻译失败，请重试。', response.status, body?.code)
  if (!validSentenceTranslation(body, text)) throw new Error('AI 返回的译文无效，请重试。')
  // Cache failure must not discard a usable translation or write to the library.
  await remember(key, body).catch(() => undefined)
  await assertCurrent()
  return body
}
