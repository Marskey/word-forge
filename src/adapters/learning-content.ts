import type { LearningContentResult } from '../../server/learning-content'
import { sensePriorityLevels, type WordSense } from '../domain/content'
import { isLegacyTranslation, sensePriorityFor, senseTextFields } from '../domain/senses'
import { validMwReference } from '../domain/phonetic-reference'
import { getCloudClient } from './supabase'
import { accountFetch } from './api'

export interface AiCapabilities { configured: boolean; model: string; promptVersion: string; requiresAuth?: boolean; accessConfigured?: boolean }
export class AiRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message) }
}
export async function aiCapabilities(): Promise<AiCapabilities> {
  const response = await accountFetch('/api/learning-content?capabilities=1', { cache: 'no-store', signal: AbortSignal.timeout(10000) })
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
  if (!senses.length) return requestGeneratedContent(lemma, senses, config, signal)
  // Bound individual requests and model output, without limiting total senses.
  const batches: WordSense[][] = [[]]
  for (const sense of senses) {
    const batch = batches.at(-1)!
    const bytes = new TextEncoder().encode(JSON.stringify({ lemma, senses: [...batch, sense].map(seedSense) })).byteLength
    if (batch.length && (batch.length >= 6 || bytes > 32000)) batches.push([sense])
    else batch.push(sense)
  }
  let result: LearningContentResult | undefined
  for (const batch of batches) {
    signal?.throwIfAborted()
    const next = await requestGeneratedContent(lemma, batch, config, signal)
    if (!result) result = { ...next, senses: [] }
    result.senses.push(...next.senses)
  }
  return result!
}

function seedSense(sense: WordSense) {
  return { id: sense.id, partOfSpeech: sense.partOfSpeech, definition: sense.definition,
    meaningZh: isLegacyTranslation(sense, 'meaningZh') ? '' : sense.meaningZh, exampleText: sense.exampleText,
    exampleTranslation: isLegacyTranslation(sense, 'exampleTranslation') ? '' : sense.exampleTranslation }
}

export async function generateMwPhonetic(lemma: string, config: AiCapabilities, signal?: AbortSignal) {
  const result = await requestGeneratedContent(lemma, [], config, signal, true)
  if (!validMwReference(result.phonetic, lemma)) throw new Error('DeepSeek 参考音标无效，请重试。')
  return { ...result.phonetic, credit: { name: 'DeepSeek AI 生成', url: 'https://www.deepseek.com/',
    note: `按 MW 标注规则生成的参考音标，非 MW 官方内容；模型：${result.model}。与实际音频可能有差异，请核对。` } }
}

async function requestGeneratedContent(lemma: string, senses: WordSense[], config: AiCapabilities, signal?: AbortSignal, phoneticOnly = false): Promise<LearningContentResult> {
  if (!config.configured) throw new AiRequestError('DeepSeek 尚未配置。请填写服务器的 DEEPSEEK_API_KEY 并重启。', 503)
  if (config.accessConfigured === false) throw new AiRequestError('AI 访问权限尚未配置，请联系管理员。', 403)
  const client = getCloudClient()
  const session = client ? await client.auth.getSession() : null
  if (session?.error) throw new AiRequestError('登录已失效，请重新登录后使用 AI。', 401)
  const user = session?.data.session?.user
  if (!user) throw new AiRequestError('请先登录后使用 AI 补全。', 401)
  const token = session?.data.session?.access_token
  const scope = user ? `${import.meta.env.VITE_SUPABASE_URL}:${user.id}` : 'local'
  async function assertAccount() {
    if (!client) return
    const current = await client.auth.getSession()
    if (current.error || (current.data.session?.user.id ?? null) !== (user?.id ?? null)) throw new AiRequestError('账号已切换，请重新打开编辑页面。', 401)
  }
  // Do not teach the model the old machine mistranslation. Clear it only in
  // the request; the visible draft is kept intact until a valid result arrives.
  const seeds = senses.map(seedSense)
  const payload = JSON.stringify({ lemma, senses: seeds, ...(phoneticOnly ? { task: 'mw-phonetic' } : {}) })
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([scope, config.model, config.promptVersion, payload])))
  const key = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('')
  const saved = await cached(key).catch(() => undefined)
  await assertAccount()
  if (saved && (!phoneticOnly || validMwReference(saved.phonetic, lemma))) return saved
  const response = await fetch('/api/learning-content', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: payload, signal: AbortSignal.any([AbortSignal.timeout(45000), ...(signal ? [signal] : [])]) })
  const body = await response.json() as LearningContentResult & { error?: string; code?: string }
  await assertAccount()
  if (!response.ok) throw new AiRequestError(body.error || 'DeepSeek 生成失败，请重试。', response.status, body.code)
  if (!Array.isArray(body.senses) || typeof body.model !== 'string' || (phoneticOnly ? !validMwReference(body.phonetic, lemma) : !body.senses.length)) throw new Error('DeepSeek 返回格式无效。')
  await remember(key, body).catch(() => undefined) // Storage failure must not lose valid generated content.
  return body
}

// Fill empty fields or replace untouched legacy translations by stable sense
// ID. Personal edits and dictionary English always win over AI output.
export function mergeGenerated(current: WordSense[], result: LearningContentResult, requested?: WordSense[]): WordSense[] {
  const originals: WordSense[] = current.length ? current : result.senses.map(sense => ({ id: sense.id, partOfSpeech: sense.partOfSpeech,
    definition: '', meaningZh: '', exampleText: '', exampleTranslation: '', sources: {} }))
  return originals.map(sense => {
    const generated = result.senses.find(value => value.id === sense.id)
    if (!generated) return sense
    const seed = requested?.find(value => value.id === sense.id)
    if (seed && (seed.definition !== sense.definition || seed.meaningZh !== sense.meaningZh || seed.partOfSpeech !== sense.partOfSpeech)) return sense
    const next: WordSense = { ...sense, partOfSpeech: sense.partOfSpeech || generated.partOfSpeech, sources: { ...sense.sources } }
    const restricted = Object.values(sense.sources).some(credit => credit?.exportable === false)
    for (const field of senseTextFields) if ((!next[field].trim() || (isLegacyTranslation(sense, field) && (!seed || (isLegacyTranslation(seed, field) && seed[field] === sense[field])))) && generated[field]?.trim()) {
      // Reject translations if the model silently rewrites the source sense.
      if (field === 'meaningZh' && next.definition !== generated.definition) continue
      // A translation for AI's example must never accompany a different
      // sentence the user entered while this generation was in flight.
      if (field === 'exampleTranslation' && (next.exampleText !== generated.exampleText || (seed && seed.exampleText !== sense.exampleText))) continue
      next[field] = generated[field].trim()
      next.sources[field] = { name: 'DeepSeek AI 生成', url: 'https://www.deepseek.com/', note: `模型：${result.model}；生成内容请核对，可自行修改。`, ...(restricted ? { exportable: false } : {}) }
    }
    if (sensePriorityLevels.includes(generated.priority) && next.definition === generated.definition && next.partOfSpeech === generated.partOfSpeech) {
      next.learningPriority = { level: generated.priority, definition: next.definition, partOfSpeech: next.partOfSpeech,
        source: { name: 'DeepSeek AI 生成', url: 'https://www.deepseek.com/', note: `学习优先级参考，非使用频率统计；模型：${result.model}；提示：${result.promptVersion}。` } }
    }
    return next
  })
}

// Bulk assessment changes recommendations only, including for incomplete legacy
// words. Keep every saved field and record the actual text used as its basis.
export function mergeSensePriorities(current: WordSense[], result: LearningContentResult): WordSense[] {
  const completed = mergeGenerated(current, result, current)
  return current.map((sense, index) => {
    const candidate = completed[index]!
    if (!sensePriorityFor(candidate)) return sense
    return { ...sense, learningPriority: { ...candidate.learningPriority!, definition: sense.definition, partOfSpeech: sense.partOfSpeech,
      ...(!sense.definition ? { meaningZh: sense.meaningZh } : {}) } }
  })
}
