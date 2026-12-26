import type { Snapshot, StudyCard, Word, WordDraft } from '../domain/models'
import { cardTypes } from '../domain/models'
import { maxBackupBytes, parseWordList, validateSnapshot, type ImportData } from '../domain/import-data'
import { createSchedule, schedulerStateVersion, schedulerVersion, validateImportedSchedule } from './scheduler'
import { repository } from './database'
import type { LibraryRepository } from '../domain/repository'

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
    // Version 3 may contain embedded recordings. Restore links from the words only.
    return { snapshot, duplicates: 0 }
  }
  if (!/\.(?:csv|txt|tsv)$/i.test(filename)) throw new Error('请选择 JSON 备份、CSV、TSV 或 TXT 单词文件。')
  const { drafts, duplicates } = parseWordList(input, filename)
  return { snapshot: await snapshotFromDrafts(drafts), duplicates }
}

export async function readImportFile(file: File): Promise<ImportData> {
  if (file.size > maxBackupBytes) throw new Error('备份文件不能超过 300 MB。')
  if (!/\.json$/i.test(file.name) && file.size > 5 * 1024 * 1024) throw new Error('单词文件不能超过 5 MB。')
  return prepareImport(await file.text(), file.name)
}

export async function importData(data: ImportData, library: LibraryRepository = repository) {
  const result = await library.importSnapshot(validateSnapshot(data.snapshot))
  return { ...result, skipped: result.skipped + data.duplicates }
}

export function downloadFile(value: BlobPart, filename: string, type: string): void {
  const blob = new Blob([value], { type })
  if (blob.size > maxBackupBytes) throw new Error('备份文件不能超过 300 MB。')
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
