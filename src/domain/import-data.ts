import { t } from '../i18n'
import { cardTypes, type Snapshot, type Word, type WordDraft } from './models'
import { normalizeLemma } from './learning'
import { validateSenses } from './senses'
import { validateWordForms } from './word-forms'
import { validateWordFrequency } from './word-frequency'
import { mwProducts, type DictionaryPronunciation, type SourceCredit } from './content'
import { maxAudioBytes, maxAudioCacheBytes, recordingUrl, type CachedAudio } from './audio-cache'

export const maxImportWords = 10000
export const maxBackupBytes = 300 * 1024 * 1024
export interface ImportData { snapshot: Snapshot; audio: CachedAudio[]; duplicates: number }

function fail(message: string): never { throw new Error(message) }
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('文件中的数据结构无效。')
  return value as Record<string, unknown>
}
function text(value: unknown, limit = 2000): value is string { return typeof value === 'string' && value.length <= limit }
function date(value: unknown): boolean { return typeof value === 'string' && Number.isFinite(Date.parse(value)) }
function integer(value: unknown): boolean { return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 }
function url(value: unknown): boolean {
  if (!text(value, 2000)) return false
  try { return ['https:', 'http:'].includes(new URL(value).protocol) } catch { return false }
}
function credit(value: unknown): void {
  const source = object(value)
  if (!text(source.name, 200) || !source.name || !url(source.url)) fail('来源名称或链接无效。')
  for (const field of ['author', 'licenseName', 'note']) if (source[field] !== undefined && !text(source[field])) fail('来源信息无效。')
  if (source.licenseUrl !== undefined && !url(source.licenseUrl)) fail('许可链接无效。')
  for (const field of ['exportable', 'modified']) if (source[field] !== undefined && typeof source[field] !== 'boolean') fail('来源标记无效。')
}
function sources(value: unknown): void {
  for (const [field, valueCredit] of Object.entries(object(value))) {
    if (!['definition', 'meaningZh', 'phonetic', 'exampleText', 'exampleTranslation'].includes(field)) fail('内容来源字段无效。')
    credit(valueCredit)
  }
}
function pronunciation(value: unknown): void {
  if (value === undefined) return
  const item = object(value)
  if (!['wiktionary', 'merriam-webster'].includes(String(item.source)) || !['en-US', 'unspecified'].includes(String(item.dialect)) ||
    !['ipa', 'mw'].includes(String(item.notation)) || !text(item.entryId, 300) || !text(item.transcription, 200)) fail('发音数据无效。')
  if (item.product !== undefined && !Object.hasOwn(mwProducts, String(item.product))) fail('词典产品无效。')
  for (const field of ['recordingUrl', 'recordingSourceUrl']) if (item[field] !== undefined && !url(item[field])) fail('录音来源链接无效。')
  if (item.recordingUrl && !recordingUrl(item as unknown as DictionaryPronunciation)) fail('录音地址不受支持。')
}

export function validateImportedWord(raw: unknown): Word {
  const word = object(raw)
  if (!text(word.id, 300) || !word.id || !text(word.lemma, 100) || word.lemma !== normalizeLemma(word.lemma) || !/^[a-z][a-z '\-’.]*$/.test(word.lemma)) fail('单词拼写或 ID 无效。')
  for (const [field, limit] of [['meaningZh', 500], ['definition', 1000], ['exampleText', 2000], ['exampleTranslation', 2000], ['phonetic', 200]] as const) {
    if (!text(word[field], limit)) fail(t('“{0}”的{1}字段无效或过长。', word.lemma, field))
  }
  if (!Array.isArray(word.tags) || word.tags.length > 10 || word.tags.some(tag => !text(tag, 30))) fail('单词标签无效。')
  if (!['user', 'dictionary', 'ai', 'mixed'].includes(String(word.contentSource)) || !date(word.createdAt) || !date(word.updatedAt) ||
    (word.archivedAt !== null && !date(word.archivedAt))) fail('单词来源或时间无效。')
  if (word.partOfSpeech !== undefined && !text(word.partOfSpeech, 80)) fail('词性无效。')
  if (word.enrichment !== undefined) {
    const enrichment = object(word.enrichment)
    if (enrichment.lemma !== word.lemma || !text(enrichment.entryId, 300)) fail('词典数据与单词不匹配。')
    sources(enrichment.sources)
    pronunciation(enrichment.pronunciation)
    if (enrichment.wordForms !== undefined) for (const form of validateWordForms(enrichment.wordForms)) credit(form.source)
    if (enrichment.frequency !== undefined) validateWordFrequency(enrichment.frequency)
  }
  const senses = word.senses === undefined ? undefined : validateSenses(word.senses)
  for (const sense of senses ?? []) {
    sources(sense.sources); pronunciation(sense.pronunciation)
    if (sense.learningPriority) credit(sense.learningPriority.source)
  }
  return JSON.parse(JSON.stringify({ ...word, senses })) as Word
}

export function validateSnapshot(value: unknown): Snapshot {
  const raw = object(value)
  if (!Array.isArray(raw.words) || !Array.isArray(raw.cards) || !Array.isArray(raw.events) || raw.words.length > maxImportWords ||
    raw.cards.length > maxImportWords * 3 || raw.events.length > 1000000) fail('备份记录无效或超过导入上限。')
  const words = raw.words.map(validateImportedWord)
  const wordIds = new Set(words.map(word => word.id))
  if (wordIds.size !== words.length || new Set(words.map(word => word.lemma)).size !== words.length) fail('备份中有重复的单词或 ID。')
  const cards = raw.cards.map(object)
  const cardIds = new Map(cards.map(card => [card.id, card]))
  const pairs = new Set<string>()
  if (cardIds.size !== cards.length || cards.length !== words.length * 3) fail('备份必须为每个单词保留三张独立卡片。')
  for (const card of cards) {
    const pair = `${String(card.wordId)}:${String(card.cardType)}`
    if (!text(card.id, 300) || !card.id || !wordIds.has(String(card.wordId)) || !cardTypes.includes(card.cardType as typeof cardTypes[number]) || pairs.has(pair)) fail('卡片与单词的关联无效或重复。')
    pairs.add(pair)
    if (!['new', 'learning', 'review', 'relearning'].includes(String(card.stage)) || !date(card.dueAt) || !date(card.createdAt) || !date(card.updatedAt) ||
      (card.lastReviewAt !== null && !date(card.lastReviewAt)) || !integer(card.version) || !integer(card.reviewCount)) fail('卡片进度或时间无效。')
    object(card.fsrsState)
  }
  const events = raw.events.map(object)
  const eventIds = new Set<unknown>()
  const counts = new Map<unknown, number>()
  for (const event of events) {
    const card = cardIds.get(event.cardId)
    if (!text(event.id, 300) || !event.id || eventIds.has(event.id) || !card || event.mode !== card.cardType || typeof event.rating !== 'number' || ![1, 2, 3, 4].includes(event.rating) ||
      !date(event.reviewedAt) || !date(event.createdAt) || !text(event.schedulerVersion, 300) || typeof event.responseMs !== 'number' || !Number.isFinite(event.responseMs) || event.responseMs < 0 ||
      (event.answerText !== null && !text(event.answerText, 200))) fail('复习记录或卡片关联无效。')
    if (event.mode === 'recognition' ? event.isCorrect !== null || event.answerText !== null : typeof event.isCorrect !== 'boolean' || typeof event.answerText !== 'string' || (event.isCorrect === false && event.rating !== 1)) fail('复习记录的答案或评级无效。')
    object(event.schedulerLog)
    eventIds.add(event.id)
    counts.set(event.cardId, (counts.get(event.cardId) ?? 0) + 1)
  }
  if (cards.some(card => (counts.get(card.id) ?? 0) !== card.reviewCount)) fail('复习记录数量与卡片进度不一致。')
  return JSON.parse(JSON.stringify({ words, cards, events })) as Snapshot
}

export function isPortableAudio(value: { source: string; credit: SourceCredit }): boolean {
  if (!value.credit.author?.trim() || !value.credit.licenseName?.trim()) return false
  try {
    const source = new URL(value.credit.url)
    const license = new URL(value.credit.licenseUrl ?? '')
    if (value.source === 'merriam-webster') return source.protocol === 'https:' && source.hostname === 'dictionaryapi.com' &&
      license.protocol === 'https:' && license.hostname === 'dictionaryapi.com' && license.pathname === '/info/terms-of-service'
    return value.source === 'wiktionary' && source.hostname === 'commons.wikimedia.org' && source.pathname.startsWith('/wiki/File:') &&
      license.hostname === 'creativecommons.org' && /^\/(?:licenses\/(?:by|by-sa)\/(?:1\.0|2\.0|2\.5|3\.0|4\.0)|publicdomain\/(?:zero\/1\.0|mark\/1\.0))\/?$/.test(license.pathname)
  } catch { return false }
}

export function validateAudio(value: CachedAudio): void {
  credit(value.credit)
  const bytes = new Uint8Array(value.data)
  if (!isPortableAudio(value) || !date(value.savedAt) || !recordingUrl({ source: value.source, dialect: 'en-US', recordingUrl: value.url } as DictionaryPronunciation) ||
    value.bytes !== bytes.length || !bytes.length || bytes.length > maxAudioBytes ||
    !((bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) || (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0))) fail('备份录音格式、来源或许可信息无效。')
}

export function decodeAudio(value: unknown): CachedAudio[] {
  if (!Array.isArray(value) || value.length > maxImportWords * 12) fail('备份录音列表无效。')
  let total = 0
  const urls = new Set<string>()
  return value.map(raw => {
    const item = object(raw)
    if (!text(item.dataBase64, Math.ceil(maxAudioBytes / 3) * 4) || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(item.dataBase64)) fail('录音编码无效。')
    const binary = atob(item.dataBase64)
    const data = Uint8Array.from(binary, character => character.charCodeAt(0)).buffer
    const recording = { url: item.url, source: item.source, credit: item.credit, bytes: item.bytes, savedAt: item.savedAt, data } as CachedAudio
    validateAudio(recording)
    if (urls.has(recording.url)) fail('备份中有重复录音。')
    urls.add(recording.url)
    total += recording.bytes
    if (total > maxAudioCacheBytes) fail('备份录音超过 200 MB。')
    return recording
  })
}

const headers: Record<string, keyof WordDraft> = {
  word: 'lemma', lemma: 'lemma', '单词': 'lemma', '英文单词': 'lemma',
  meaningzh: 'meaningZh', meaning: 'meaningZh', '中文释义': 'meaningZh', '中文核心释义': 'meaningZh',
  definition: 'definition', '英文释义': 'definition', '简单英文解释': 'definition',
  exampletext: 'exampleText', example: 'exampleText', '英文例句': 'exampleText',
  exampletranslation: 'exampleTranslation', '例句翻译': 'exampleTranslation',
  phonetic: 'phonetic', '音标': 'phonetic', tags: 'tags', '标签': 'tags',
  partofspeech: 'partOfSpeech', '词性': 'partOfSpeech',
}

// RFC 4180 fields, including escaped quotes, embedded newlines and CRLF.
function rows(input: string, separator: string): string[][] {
  const result: string[][] = []
  let row: string[] = [], field = '', quoted = false, closed = false
  for (let index = 0; index < input.length; index++) {
    const char = input[index]!
    if (quoted) {
      if (char === '"' && input[index + 1] === '"') { field += '"'; index++ }
      else if (char === '"') { quoted = false; closed = true }
      else field += char
    } else if (char === '"' && !field && !closed) quoted = true
    else if (char === separator || char === '\n' || char === '\r') {
      row.push(field); field = ''; closed = false
      if (char !== separator) {
        if (char === '\r' && input[index + 1] === '\n') index++
        if (row.some(cell => cell.trim())) result.push(row)
        row = []
        if (result.length > maxImportWords + 1) fail('一次最多导入 10,000 个单词。')
      }
    } else {
      if (closed || char === '"') fail('CSV 引号格式无效，请检查文件。')
      field += char
    }
  }
  if (quoted) fail('CSV 存在未闭合的引号。')
  row.push(field)
  if (row.some(cell => cell.trim())) result.push(row)
  return result
}

export function parseWordList(input: string, filename: string): { drafts: WordDraft[]; duplicates: number } {
  const cleaned = input.replace(/^\uFEFF/, '')
  if (cleaned.length > 5 * 1024 * 1024) fail('单词文件不能超过 5 MB。')
  const parsed = rows(cleaned, /\.csv$/i.test(filename) ? ',' : '\t')
  if (!parsed.length || parsed.length > maxImportWords + 1) fail('文件为空或超过 10,000 个单词。')
  const first = parsed[0]!
  const hasHeader = first.some(cell => headers[cell.trim().toLowerCase()] === 'lemma')
  const fields = hasHeader ? first.map(cell => headers[cell.trim().toLowerCase()]) : ['lemma', 'meaningZh'] as const
  if (hasHeader && (fields.some(field => !field) || new Set(fields).size !== fields.length)) fail('CSV 表头包含未知或重复字段，请使用导入模板。')
  const data = hasHeader ? parsed.slice(1) : parsed
  if (!data.length || data.length > maxImportWords) fail('文件没有单词，或超过 10,000 个单词。')
  const seen = new Set<string>()
  let duplicates = 0
  const drafts: WordDraft[] = []
  for (const [index, cells] of data.entries()) {
    if (cells.length > fields.length) fail(t('第 {0} 行列数超出表头。', index + (hasHeader ? 2 : 1)))
    const draft: WordDraft = { lemma: '', meaningZh: '', definition: '', exampleText: '', exampleTranslation: '', phonetic: '', tags: [] }
    fields.forEach((field, column) => {
      const value = (cells[column] ?? '').trim()
      if (field === 'tags') draft.tags = [...new Set(value.split(/[;,，；]/).map(tag => tag.trim()).filter(Boolean))]
      else if (field) Reflect.set(draft, field, value)
    })
    draft.lemma = normalizeLemma(draft.lemma)
    const now = new Date().toISOString()
    try { validateImportedWord({ ...draft, id: 'preview', createdAt: now, updatedAt: now, archivedAt: null, contentSource: 'user' }) }
    catch (error) { fail(t('第 {0} 行：{1}', index + (hasHeader ? 2 : 1), t(error instanceof Error ? error.message : '单词无效'))) }
    if (seen.has(draft.lemma)) { duplicates++; continue }
    seen.add(draft.lemma)
    drafts.push(draft)
  }
  return { drafts, duplicates }
}
