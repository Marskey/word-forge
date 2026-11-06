import type { LearningContentResult } from '../../server/learning-content'
import type { WordSense } from '../domain/content'
import { senseTextFields } from '../domain/senses'

export interface AiCapabilities { configured: boolean; model: string; promptVersion: string }
export async function aiCapabilities(): Promise<AiCapabilities> {
  const response = await fetch('/api/learning-content?capabilities=1', { cache: 'no-store', signal: AbortSignal.timeout(6000) })
  if (!response.ok) throw new Error('无法读取 DeepSeek 配置，请稍后重试。')
  const body = await response.json() as AiCapabilities
  if (typeof body.configured !== 'boolean' || typeof body.model !== 'string' || typeof body.promptVersion !== 'string') throw new Error('DeepSeek 配置响应无效。')
  return body
}

async function cacheDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('wordforge-ai-v1', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('results', { keyPath: 'key' })
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}
async function cached(key: string): Promise<LearningContentResult | undefined> {
  const db = await cacheDb()
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction('results').objectStore('results').get(key)
      request.onsuccess = () => resolve(request.result?.value as LearningContentResult | undefined)
      request.onerror = () => reject(request.error)
    })
  } finally { db.close() }
}
async function remember(key: string, value: LearningContentResult): Promise<void> {
  const db = await cacheDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('results', 'readwrite')
      const store = tx.objectStore('results')
      const request = store.getAll()
      request.onsuccess = () => {
        const records = request.result as { key: string; savedAt: number }[]
        for (const record of records.filter(record => record.key !== key).sort((a, b) => b.savedAt - a.savedAt).slice(199)) store.delete(record.key)
        store.put({ key, value, savedAt: Date.now() })
      }
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
      tx.onerror = () => { /* onabort handles errors. */ }
    })
  } finally { db.close() }
}

export async function generateLearningContent(lemma: string, senses: WordSense[], config: AiCapabilities, signal?: AbortSignal): Promise<LearningContentResult> {
  if (!config.configured) throw new Error('DeepSeek 尚未配置。请填写服务器的 DEEPSEEK_API_KEY 并重启。')
  const seeds = senses.map(sense => ({ id: sense.id, partOfSpeech: sense.partOfSpeech, definition: sense.definition, meaningZh: sense.meaningZh, exampleText: sense.exampleText, exampleTranslation: sense.exampleTranslation }))
  const payload = JSON.stringify({ lemma, senses: seeds })
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([config.model, config.promptVersion, payload])))
  const key = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('')
  const saved = await cached(key).catch(() => undefined)
  if (saved) return saved
  const response = await fetch('/api/learning-content', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
    body: payload, signal: AbortSignal.any([AbortSignal.timeout(40000), ...(signal ? [signal] : [])]) })
  const body = await response.json() as LearningContentResult & { error?: string }
  if (!response.ok) throw new Error(body.error || 'DeepSeek 生成失败，请重试。')
  if (!Array.isArray(body.senses) || !body.senses.length || typeof body.model !== 'string') throw new Error('DeepSeek 返回格式无效。')
  await remember(key, body).catch(() => undefined) // Storage failure must not lose valid generated content.
  return body
}

// Merge only empty fields by stable sense ID. Personal edits and dictionary
// examples made while the request was running always win over AI output.
export function mergeGenerated(current: WordSense[], result: LearningContentResult, requested?: WordSense[]): WordSense[] {
  const originals: WordSense[] = current.length ? current : result.senses.map(sense => ({ ...sense, definition: '', meaningZh: '', exampleText: '', exampleTranslation: '', sources: {} }))
  return originals.map(sense => {
    const generated = result.senses.find(value => value.id === sense.id)
    if (!generated) return sense
    const seed = requested?.find(value => value.id === sense.id)
    if (seed && (seed.definition !== sense.definition || seed.meaningZh !== sense.meaningZh || seed.partOfSpeech !== sense.partOfSpeech)) return sense
    const next: WordSense = { ...sense, partOfSpeech: sense.partOfSpeech || generated.partOfSpeech, sources: { ...sense.sources } }
    const restricted = Object.values(sense.sources).some(credit => credit?.exportable === false)
    for (const field of senseTextFields) if (!next[field].trim() && generated[field]?.trim()) {
      // A translation for AI's example must never accompany a different
      // sentence the user entered while this generation was in flight.
      if (field === 'exampleTranslation' && (next.exampleText !== generated.exampleText || (seed && seed.exampleText !== sense.exampleText))) continue
      next[field] = generated[field].trim()
      next.sources[field] = { name: 'DeepSeek AI 生成', url: 'https://www.deepseek.com/', note: `模型：${result.model}；生成内容请核对，可自行修改。`, ...(restricted ? { exportable: false } : {}) }
    }
    return next
  })
}
