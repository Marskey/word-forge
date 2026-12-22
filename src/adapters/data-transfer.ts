import type { Snapshot, StudyCard, Word, WordDraft } from '../domain/models'
import { cardTypes } from '../domain/models'
import { pronunciationFor } from '../domain/content'
import { recordingUrl } from '../domain/audio-cache'
import { decodeAudio, maxBackupBytes, parseWordList, validateAudio, validateSnapshot, type ImportData } from '../domain/import-data'
import { audioCacheRepository, type AudioCacheRepository } from './audio-cache'
import { createBackup } from './backup'
import { createSchedule, schedulerStateVersion, schedulerVersion, validateImportedSchedule } from './scheduler'
import { repository } from './database'
import type { LibraryRepository } from '../domain/repository'

function recordingUrls(snapshot: Snapshot): Set<string> {
  return new Set(snapshot.words.flatMap(word => [pronunciationFor(word), ...(word.senses ?? []).map(sense => sense.pronunciation)])
    .map(recordingUrl).filter((url): url is string => Boolean(url)))
}

async function snapshotFromDrafts(drafts: WordDraft[]): Promise<Snapshot> {
  const now = new Date().toISOString()
  const schedule = await createSchedule(new Date(now))
  const words: Word[] = drafts.map(draft => ({ ...draft, id: crypto.randomUUID(), contentSource: 'user', createdAt: now, updatedAt: now, archivedAt: null }))
  const cards: StudyCard[] = words.flatMap(word => cardTypes.map(cardType => {
    const id = crypto.randomUUID()
    return { id, wordId: word.id, cardType, fsrsState: { ...schedule, cardId: id }, stage: 'new', dueAt: now, lastReviewAt: null, reviewCount: 0, createdAt: now, updatedAt: now, version: 0 }
  }))
  return { words, cards, events: [] }
}

export async function prepareImport(input: string, filename: string): Promise<ImportData> {
  if (/\.json$/i.test(filename)) {
    let raw: Record<string, unknown>
    try { raw = JSON.parse(input.replace(/^\uFEFF/, '')) as Record<string, unknown> }
    catch { throw new Error('JSON 文件无法读取，请选择完整的 WordForge 备份。') }
    if (!raw || raw.format !== 'wordforge-backup' || typeof raw.schemaVersion !== 'number' || ![2, 3].includes(raw.schemaVersion)) throw new Error('不支持此备份格式或版本。')
    if (raw.schedulerVersion !== schedulerVersion && raw.schedulerVersion !== schedulerStateVersion) throw new Error('此备份的调度版本与当前应用不兼容，请使用匹配的 WordForge 版本。')
    const snapshot = validateSnapshot(raw)
    snapshot.cards.forEach(validateImportedSchedule)
    const audio = raw.schemaVersion === 3 ? decodeAudio(raw.audio) : []
    const urls = recordingUrls(snapshot)
    if (audio.some(recording => !urls.has(recording.url))) throw new Error('备份中的录音未关联到单词，未导入。')
    return { snapshot, audio, duplicates: 0 }
  }
  if (!/\.(?:csv|txt|tsv)$/i.test(filename)) throw new Error('请选择 JSON 备份、CSV、TSV 或 TXT 单词文件。')
  const { drafts, duplicates } = parseWordList(input, filename)
  return { snapshot: await snapshotFromDrafts(drafts), audio: [], duplicates }
}

export async function readImportFile(file: File): Promise<ImportData> {
  if (file.size > maxBackupBytes) throw new Error('备份文件不能超过 300 MB。')
  if (!/\.json$/i.test(file.name) && file.size > 5 * 1024 * 1024) throw new Error('单词文件不能超过 5 MB。')
  return prepareImport(await file.text(), file.name)
}

export async function createPortableBackup(snapshot: Snapshot, cache: AudioCacheRepository = audioCacheRepository) {
  const backup = createBackup(snapshot)
  const urls = recordingUrls(backup)
  const audio = []
  for (const metadata of await cache.list()) {
    if (!urls.has(metadata.url)) continue
    const recording = await cache.get(metadata.url)
    if (!recording) throw new Error('录音读取不完整，请重试导出。')
    validateAudio(recording)
    const bytes = new Uint8Array(recording.data)
    let binary = ''
    for (let offset = 0; offset < bytes.length; offset += 16384) binary += String.fromCharCode(...bytes.subarray(offset, offset + 16384))
    audio.push({ ...metadata, dataBase64: btoa(binary) })
  }
  return { ...backup, schemaVersion: 3, audio }
}

export async function importData(data: ImportData, library: LibraryRepository = repository, cache: AudioCacheRepository = audioCacheRepository) {
  // No writes until the entire file, relationships and audio are validated.
  const snapshot = validateSnapshot(data.snapshot)
  data.audio.forEach(validateAudio)
  const references = recordingUrls(snapshot)
  if (data.audio.some(recording => !references.has(recording.url))) throw new Error('备份录音与单词不匹配。')
  const result = await library.importSnapshot(snapshot)
  let recordings = 0
  let audioError = ''
  if (data.audio.length) {
    try {
      const urls = recordingUrls(await library.snapshot())
      recordings = await cache.importRecordings(data.audio.filter(recording => urls.has(recording.url)))
    } catch (error) {
      // The two databases commit independently. Keep a successful word restore
      // and report audio failure explicitly; retrying the same file is safe.
      audioError = error instanceof Error ? error.message : '录音导入失败，单词和复习记录已保留；可重新导入此备份。'
    }
  }
  return { ...result, skipped: result.skipped + data.duplicates, recordings, audioError }
}

export function downloadFile(value: BlobPart, filename: string, type: string): void {
  const blob = new Blob([value], { type })
  if (blob.size > maxBackupBytes) throw new Error('备份超过 300 MB，请取消包含录音后重试。')
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function downloadImportTemplate(): void {
  downloadFile('\uFEFFword,meaningZh,definition,exampleText,exampleTranslation,phonetic,tags,partOfSpeech\r\nmeditate,冥想,to think quietly,I meditate every morning.,我每天早晨冥想。,,daily,verb\r\n', 'wordforge-import.csv', 'text/csv;charset=utf-8')
}
