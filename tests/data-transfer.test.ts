import { afterEach, describe, expect, it, vi } from 'vitest'
import { LocalRepository } from '../src/adapters/database'
import { createBackup } from '../src/adapters/backup'
import { schedulerVersion } from '../src/adapters/scheduler'
import { importData, prepareImport } from '../src/adapters/data-transfer'
import { parseWordList, validateSnapshot } from '../src/domain/import-data'
import { dueCards } from '../src/domain/learning'
import type { Snapshot, WordDraft } from '../src/domain/models'
import { audioCredit, pronunciation } from './fixtures/audio'

const draft: WordDraft = { lemma: 'meditate', meaningZh: '冥想', definition: 'to think quietly', exampleText: 'I meditate.', exampleTranslation: '我冥想。', phonetic: pronunciation.transcription, tags: ['daily'],
  enrichment: { lemma: 'meditate', entryId: 'meditate', sources: { phonetic: audioCredit }, pronunciation } }
const connections: (LocalRepository)[] = []
function library() { const repo = new LocalRepository(`transfer-${crypto.randomUUID()}`); connections.push(repo); return repo }
afterEach(async () => { vi.restoreAllMocks(); await Promise.all(connections.splice(0).map(repo => repo.close())) })

describe('word files', () => {
  it('reads BOM, CRLF, escaped quotes, commas and multiline CSV fields', () => {
    const { drafts } = parseWordList('\uFEFFword,meaningZh,definition,exampleText,tags\r\n MEDITATE ,冥想,"think, quietly","Say ""hello""\r\nthen sit.","daily;work"\r\n', 'words.csv')
    expect(drafts).toEqual([{ lemma: 'meditate', meaningZh: '冥想', definition: 'think, quietly', exampleText: 'Say "hello"\r\nthen sit.', exampleTranslation: '', phonetic: '', tags: ['daily', 'work'] }])
  })
  it('reads headerless TXT/TSV, Chinese headers and normalized duplicate words', () => {
    expect(parseWordList('Meditate\t冥想\n meditate \t另一释义\ngrow\n', 'words.txt')).toMatchObject({ drafts: [{ lemma: 'meditate', meaningZh: '冥想' }, { lemma: 'grow', meaningZh: '' }], duplicates: 1 })
    expect(parseWordList('英文单词\t中文释义\nmeditate\t冥想', 'words.tsv').drafts[0]?.meaningZh).toBe('冥想')
  })
  it.each([
    ['', '文件为空'],
    ['word,meaningZh\nmeditate,"broken', '引号'],
    ['word,word\nmeditate,冥想', '表头'],
    ['word,unknown\nmeditate,冥想', '表头'],
    ['word,meaningZh\nmeditate,冥想,extra', '列数'],
    ['word,meaningZh\nmeditate,冥想\n<script>,bad', '第 3 行'],
    ['word,meaningZh\nmeditate,"hello"broken', '引号'],
  ])('rejects malformed input before any writes: %s', (input, error) => {
    expect(() => parseWordList(input, 'words.csv')).toThrow(error)
  })
  it('adds independent cards and defers meaning exercises for words without a meaning', async () => {
    const repo = library()
    const data = await prepareImport('meditate\ngrow\t成长', 'words.txt')
    await importData(data, repo)
    const snapshot = await repo.snapshot()
    expect(snapshot.words).toHaveLength(2)
    expect(snapshot.cards).toHaveLength(6)
    expect(new Set(snapshot.cards.map(card => card.fsrsState.cardId)).size).toBe(6)
    const now = new Date(Date.now() + 1000)
    expect(dueCards(snapshot, now, 'recognition')).toHaveLength(1)
    expect(dueCards(snapshot, now, 'spelling')).toHaveLength(1)
    expect(dueCards(snapshot, now, 'listening')).toHaveLength(2)
    const word = snapshot.words.find(word => word.lemma === 'meditate')!
    await repo.saveWord({ ...word, meaningZh: '冥想' }, word.id, word.updatedAt)
    expect(dueCards(await repo.snapshot(), now, 'spelling')).toHaveLength(2)
  })
})

describe('backup restore', () => {
  async function reviewedSnapshot() {
    const repo = library()
    await repo.saveWord(draft)
    const card = (await repo.snapshot()).cards.find(card => card.cardType === 'spelling')!
    await repo.review({ id: crypto.randomUUID(), cardId: card.id, expectedVersion: 0, reviewedAt: new Date().toISOString(), answerText: 'wrong', isCorrect: false, rating: 1, responseMs: 123 })
    return repo.snapshot()
  }
  it('restores old JSON backups, complete FSRS states, history and remapped relationships', async () => {
    const source = await reviewedSnapshot()
    const target = library()
    const legacy = 'ts-fsrs@6.0.0/FSRS-7/retention-0.9/steps-1m-10m/v1'
    const backup = createBackup(source)
    backup.events[0]!.schedulerVersion = legacy
    const data = await prepareImport(JSON.stringify({ ...backup, schedulerVersion: legacy }), 'backup.json')
    expect(await importData(data, target)).toMatchObject({ added: 1, skipped: 0, events: 1 })
    const restored = await target.snapshot()
    const sourceCard = source.cards.find(card => card.cardType === 'spelling')!
    const targetCard = restored.cards.find(card => card.cardType === 'spelling')!
    expect(targetCard).toMatchObject({ stage: sourceCard.stage, dueAt: sourceCard.dueAt, version: 1, fsrsState: { ...sourceCard.fsrsState, cardId: targetCard.id } })
    expect(restored.events[0]).toMatchObject({ cardId: targetCard.id, rating: 1, answerText: 'wrong', schedulerLog: { cardId: targetCard.id } })
    expect(restored.words[0]?.id).not.toBe(source.words[0]?.id)
    expect(() => validateSnapshot(restored)).not.toThrow()
    await target.review({ id: crypto.randomUUID(), cardId: targetCard.id, expectedVersion: 1, reviewedAt: new Date(Date.parse(targetCard.dueAt) + 1000).toISOString(), answerText: 'meditate', isCorrect: true, rating: 3, responseMs: 123.5 })
    const continued = await target.snapshot()
    expect(continued.cards.find(card => card.id === targetCard.id)?.reviewCount).toBe(2)
    const exported = createBackup(continued)
    expect(exported.schedulerVersion).toBe(schedulerVersion)
    const roundTrip = await prepareImport(JSON.stringify(exported), 'backup.json')
    expect(roundTrip.snapshot.events.map(e => e.schedulerVersion).sort()).toEqual([legacy, schedulerVersion].sort())
  })
  it('keeps existing archived words, content and progress when repeatedly importing', async () => {
    const target = library()
    const word = await target.saveWord({ ...draft, meaningZh: '我的释义' })
    await target.archiveWord(word.id, true)
    const before = await target.snapshot()
    const data = await prepareImport(JSON.stringify(createBackup(await reviewedSnapshot())), 'backup.json')
    for (let attempt = 0; attempt < 2; attempt++) expect(await importData(data, target)).toMatchObject({ added: 0, skipped: 1, events: 0 })
    expect(await target.snapshot()).toEqual(before)
  })
  it('does not confuse ID collisions between different words', async () => {
    const target = library()
    const existing = await target.saveWord({ ...draft, lemma: 'grow', enrichment: undefined })
    const incoming = await prepareImport('meditate\t冥想', 'words.txt')
    const previous = incoming.snapshot.words[0]!.id
    incoming.snapshot.words[0]!.id = existing.id
    incoming.snapshot.cards.forEach(card => { if (card.wordId === previous) card.wordId = existing.id })
    await importData(incoming, target)
    const snapshot = await target.snapshot()
    expect(new Set(snapshot.words.map(word => word.id)).size).toBe(2)
    expect(snapshot.cards.filter(card => card.wordId === existing.id)).toHaveLength(3)
    expect(() => validateSnapshot(snapshot)).not.toThrow()
  })
  it('rolls back every word and card if a storage write fails', async () => {
    const target = library()
    const data = await prepareImport('meditate\t冥想\ngrow\t成长', 'words.txt')
    const original = IDBObjectStore.prototype.add
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function(this: IDBObjectStore, ...args: Parameters<typeof original>) {
      if (this.name === 'cards') throw new Error('模拟磁盘写入失败')
      return original.apply(this, args)
    })
    await expect(importData(data, target)).rejects.toThrow('模拟磁盘写入失败')
    expect(await target.snapshot()).toEqual({ words: [], cards: [], events: [] })
  })
  it.each([
    (snapshot: Snapshot) => { snapshot.cards[0]!.wordId = 'missing' },
    (snapshot: Snapshot) => { snapshot.cards.pop() },
    (snapshot: Snapshot) => { snapshot.events[0]!.cardId = 'missing' },
    (snapshot: Snapshot) => { snapshot.cards[0]!.fsrsState.stabilityFast = -1 },
    (snapshot: Snapshot) => { snapshot.cards[0]!.fsrsState.scheduleStatus = 'unknown' },
    (snapshot: Snapshot) => { snapshot.cards[0]!.fsrsState.state = '0' },
    (snapshot: Snapshot) => { Reflect.set(snapshot.events[0]!, 'rating', '1') },
    (snapshot: Snapshot) => { snapshot.words[0]!.enrichment!.sources.phonetic!.url = 'javascript:alert(1)' },
  ])('rejects invalid relationships and content without modifying existing data', async corrupt => {
    const backup = createBackup(await reviewedSnapshot())
    corrupt(backup)
    await expect(prepareImport(JSON.stringify(backup), 'backup.json')).rejects.toThrow()
  })
  it('rejects unknown backup and scheduler versions and corrupt JSON', async () => {
    const backup = createBackup({ words: [], cards: [], events: [] })
    await expect(prepareImport('{oops', 'backup.json')).rejects.toThrow('JSON')
    await expect(prepareImport(JSON.stringify({ ...backup, schemaVersion: 100 }), 'backup.json')).rejects.toThrow('版本')
    await expect(prepareImport(JSON.stringify({ ...backup, schemaVersion: '2' }), 'backup.json')).rejects.toThrow('版本')
    await expect(prepareImport(JSON.stringify({ ...backup, schedulerVersion: 'unknown' }), 'backup.json')).rejects.toThrow('调度版本')
  })
})
