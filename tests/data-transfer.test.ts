import { afterEach, describe, expect, it, vi } from 'vitest'
import { LocalRepository } from '../src/adapters/database'
import { AudioCacheRepository } from '../src/adapters/audio-cache'
import { createBackup } from '../src/adapters/backup'
import { schedulerVersion } from '../src/adapters/scheduler'
import { createPortableBackup, importData, prepareImport } from '../src/adapters/data-transfer'
import { mwAudioCredit } from './fixtures/backup'
import { parseWordList, validateSnapshot } from '../src/domain/import-data'
import { dueCards } from '../src/domain/learning'
import type { Snapshot, WordDraft } from '../src/domain/models'
import type { CachedAudio } from '../src/domain/audio-cache'
import { audioCredit, mp3, pronunciation } from './fixtures/audio'

const draft: WordDraft = { lemma: 'meditate', meaningZh: '冥想', definition: 'to think quietly', exampleText: 'I meditate.', exampleTranslation: '我冥想。', phonetic: pronunciation.transcription, tags: ['daily'],
  enrichment: { lemma: 'meditate', entryId: 'meditate', sources: { phonetic: audioCredit }, pronunciation } }
const connections: (LocalRepository | AudioCacheRepository)[] = []
function library() { const repo = new LocalRepository(`transfer-${crypto.randomUUID()}`); connections.push(repo); return repo }
function cache(limit?: number) { const repo = new AudioCacheRepository(`transfer-audio-${crypto.randomUUID()}`, limit); connections.push(repo); return repo }
function recording(url = pronunciation.recordingUrl!): CachedAudio {
  return { url, source: 'wiktionary', credit: audioCredit, bytes: mp3.byteLength, savedAt: new Date().toISOString(), data: mp3.slice().buffer }
}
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
    await importData(data, repo, cache())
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
    expect(await importData(data, target, cache())).toMatchObject({ added: 1, skipped: 0, events: 1, audioError: '' })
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
    for (let attempt = 0; attempt < 2; attempt++) expect(await importData(data, target, cache())).toMatchObject({ added: 0, skipped: 1, events: 0 })
    expect(await target.snapshot()).toEqual(before)
  })
  it('does not confuse ID collisions between different words', async () => {
    const target = library()
    const existing = await target.saveWord({ ...draft, lemma: 'grow', enrichment: undefined })
    const incoming = await prepareImport('meditate\t冥想', 'words.txt')
    const previous = incoming.snapshot.words[0]!.id
    incoming.snapshot.words[0]!.id = existing.id
    incoming.snapshot.cards.forEach(card => { if (card.wordId === previous) card.wordId = existing.id })
    await importData(incoming, target, cache())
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
    await expect(importData(data, target, cache())).rejects.toThrow('模拟磁盘写入失败')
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

describe('portable audio', () => {
  it('restores matching open recordings and attribution without making network requests', async () => {
    const source = library(), sourceCache = cache(), target = library(), targetCache = cache()
    await source.saveWord(draft)
    await sourceCache.put(recording())
    const backup = await createPortableBackup(await source.snapshot(), sourceCache)
    expect(backup.audio).toHaveLength(1)
    expect(backup.audio[0]?.dataBase64).toBe(btoa(String.fromCharCode(...mp3)))
    const fetcher = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Must stay offline'))
    const data = await prepareImport(JSON.stringify(backup), 'backup.json')
    expect(await importData(data, target, targetCache)).toMatchObject({ added: 1, recordings: 1 })
    expect((await targetCache.get(recording().url))?.data).toEqual(mp3.buffer)
    expect((await targetCache.list())[0]?.credit).toEqual(audioCredit)
    expect(await importData(data, target, targetCache)).toMatchObject({ added: 0, skipped: 1, recordings: 0 })
    expect(fetcher).not.toHaveBeenCalled()
  })
  it('includes already downloaded MW recordings and preserves all saved text', async () => {
    const repo = library(), audio = cache()
    await repo.saveWord({ ...draft, phonetic: 'test', enrichment: { lemma: 'meditate', entryId: 'meditate', sources: { definition: { name: 'Merriam-Webster', url: 'https://dictionaryapi.com/', exportable: false } },
      pronunciation: { ...pronunciation, source: 'merriam-webster', recordingUrl: 'https://media.merriam-webster.com/audio/prons/en/us/mp3/m/medita01.mp3', transcription: 'test' } } })
    await audio.put({ ...recording(), source: 'merriam-webster', credit: mwAudioCredit, url: 'https://media.merriam-webster.com/audio/prons/en/us/mp3/m/medita01.mp3' })
    const snapshot = await repo.snapshot()
    const backup = await createPortableBackup(snapshot, audio)
    expect(backup.audio).toHaveLength(1)
    expect(backup.words).toEqual(snapshot.words)
  })
  it('fails an incomplete audio export instead of silently dropping a linked recording', async () => {
    const repo = library(), audio = cache()
    await repo.saveWord(draft)
    await audio.put({ ...recording(), credit: { ...audioCredit, licenseUrl: 'https://untrusted.example/license' } })
    await expect(createPortableBackup(await repo.snapshot(), audio)).rejects.toThrow('许可')
    vi.spyOn(audio, 'get').mockResolvedValueOnce(undefined)
    await expect(createPortableBackup(await repo.snapshot(), audio)).rejects.toThrow('录音读取不完整')
  })
  it('rejects corrupt or unrelated audio before restoring any words', async () => {
    const repo = library(), audio = cache()
    await repo.saveWord(draft)
    await audio.put(recording())
    const backup = await createPortableBackup(await repo.snapshot(), audio)
    const corrupt = structuredClone(backup)
    corrupt.audio[0]!.dataBase64 = btoa('not mp3')
    await expect(prepareImport(JSON.stringify(corrupt), 'backup.json')).rejects.toThrow()
    const unattributed = structuredClone(backup)
    delete unattributed.audio[0]!.credit.author
    await expect(prepareImport(JSON.stringify(unattributed), 'backup.json')).rejects.toThrow('许可')
    backup.audio[0]!.url = 'https://upload.wikimedia.org/unrelated.mp3'
    await expect(prepareImport(JSON.stringify(backup), 'backup.json')).rejects.toThrow('关联')
  })
  it('keeps existing recordings and rolls back the entire audio batch on quota failure', async () => {
    const audio = cache(15)
    await expect(audio.importRecordings([recording(), recording('https://upload.wikimedia.org/other.mp3')])).rejects.toThrow('空间')
    expect(await audio.list()).toEqual([])
    await audio.put(recording())
    expect(await audio.importRecordings([recording()])).toBe(0)
    expect(await audio.list()).toHaveLength(1)
  })
  it('reports audio failure separately and safely retries after a word restore', async () => {
    const source = library(), audio = cache()
    await source.saveWord(draft)
    await audio.put(recording())
    const data = await prepareImport(JSON.stringify(await createPortableBackup(await source.snapshot(), audio)), 'backup.json')
    const target = library()
    const result = await importData(data, target, cache(1))
    expect(result).toMatchObject({ added: 1, recordings: 0 })
    expect(result.audioError).toContain('空间')
    expect((await target.snapshot()).words).toHaveLength(1)
    expect(await importData(data, target, cache())).toMatchObject({ added: 0, skipped: 1, recordings: 1, audioError: '' })
  })
})
