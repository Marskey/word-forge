import { describe, expect, it } from 'vitest'
import { createBackup } from '../src/adapters/backup'
import { fromCloudWord, toCloudWord } from '../src/adapters/cloud-repository'
import { LocalRepository } from '../src/adapters/database'
import { prepareImport } from '../src/adapters/data-transfer'
import { localLearningContent } from '../src/adapters/dictionary'
import { compactLegacyWord, displayWord, storedWord } from '../src/adapters/word-storage'
import { wordFromLookup } from '../src/domain/discovery-sentence'
import { validateImportedWord } from '../src/domain/import-data'
import { withPrimarySense } from '../src/domain/senses'
import type { Word } from '../src/domain/models'

function fixture() {
  const result = localLearningContent('run', [{ headword: 'run', id: 42, thesaurus: [], collegiate: [
    ['pos', 'verb'], ['dt', 'move quickly', '跑步'], ['vi', 'I run.'],
    ['dt', 'operate', '运转'], ['vi', 'It runs.'], ['dt', 'manage', '经营'],
  ] }])!
  const word = wordFromLookup('run', result)!
  word.id = crypto.randomUUID()
  return word
}

function rawWord(name: string, word?: Word): Promise<Word> {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open(name)
    opening.onsuccess = () => {
      const db = opening.result
      const store = db.transaction('words', 'readwrite').objectStore('words')
      if (word) store.put(word)
      const get = store.getAll()
      get.onsuccess = () => { db.close(); resolve(get.result[0]) }
      get.onerror = () => reject(get.error)
    }
  })
}

describe('personal word storage', () => {
  it('upgrades referenced examples without persisting provider translations or replacing personal text', () => {
    const word = fixture()
    const older = storedWord(word)
    const entry = localLearningContent('run', [{ headword: 'run', id: 42, thesaurus: [], collegiate: [
      ['pos', 'verb'], ['dt', 'move quickly', '跑步'], ['vi', 'I run.', '我跑步。'],
    ] }])!.entries[0]!
    expect(entry.exampleTranslation).toBe('我跑步。')
    const upgraded = displayWord(older)
    expect(upgraded.exampleTranslation).toBe('我跑步。')
    expect(JSON.stringify(storedWord(upgraded))).not.toContain('我跑步。')
    for (const value of ['我在跑步。', '']) {
      upgraded.senses![0]!.exampleTranslation = value
      upgraded.senses![0]!.sources.exampleTranslation = { ...entry.enrichment.sources.exampleTranslation!, modified: true }
      expect(displayWord(storedWord(withPrimarySense(upgraded))).exampleTranslation).toBe(value)
    }
  })

  it('keeps provider prose out of IndexedDB, pending writes, reviews, backups and Supabase', async () => {
    const name = crypto.randomUUID()
    const repo = new LocalRepository(name, true)
    try {
      const saved = await repo.saveWord(fixture())
      const snapshot = await repo.snapshot()
      expect(snapshot.words[0]?.meaningZh).toBe('跑步')
      const card = snapshot.cards.find(c => c.cardType === 'recognition')!
      await repo.review({ id: crypto.randomUUID(), cardId: card.id, expectedVersion: 0, reviewedAt: new Date().toISOString(),
        rating: 3, responseMs: 500, answerText: null, isCorrect: null })
      const raw = await rawWord(name)
      expect(raw).toMatchObject({ meaningZh: '', definition: '', exampleText: '', senses: [] })
      expect(raw.enrichment?.dictionarySenses).toHaveLength(3)
      const wire = toCloudWord(saved)
      expect(displayWord(fromCloudWord(wire)).senses).toMatchObject([{ meaningZh: '跑步' }, { meaningZh: '运转' }, { meaningZh: '经营' }])
      const backup = createBackup(await repo.snapshot())
      expect(backup.words[0]).toEqual(raw)
      const changes = await repo.pendingChanges()
      expect(changes).toHaveLength(2)
      expect(JSON.stringify([changes, raw, wire, backup])).not.toMatch(/跑步|运转|经营|move quickly|I run\.|operate|manage/)
      const restored = await prepareImport(JSON.stringify(backup), 'backup.json')
      const target = new LocalRepository(crypto.randomUUID())
      try {
        await target.importSnapshot(restored.snapshot)
        const copy = await target.snapshot()
        expect(copy.words[0]?.senses).toEqual(snapshot.words[0]?.senses)
        expect(copy.events).toHaveLength(1)
        expect(copy.cards.map(c => c.reviewCount).sort()).toEqual([0, 0, 1])
      } finally { await target.close() }
    } finally { await repo.close() }
  })

  it('round trips a reordered subset, edited fields, deleted examples and personal additions', () => {
    const word = fixture()
    const [first, second] = word.senses!
    second!.isPrimary = true
    second!.meaningZh = '我的译文'
    second!.sources.meaningZh = { ...second!.sources.meaningZh!, modified: true }
    second!.partOfSpeech = 'custom'
    first!.exampleText = ''
    first!.sources.exampleText = { ...first!.sources.exampleText!, modified: true }
    first!.personalExamples = [{ id: 'a', text: 'I run fast.', translation: '我跑得快。' }]
    word.senses = [second!, { id: 'mine', partOfSpeech: 'verb', definition: 'my definition', meaningZh: '手写',
      exampleText: '', exampleTranslation: '', sources: {} }, first!]
    const stored = storedWord(withPrimarySense(word))
    expect(JSON.stringify(stored)).not.toMatch(/move quickly|operate|跑步|运转|It runs\.|I run\./)
    expect(stored.meaningZh).toBe('我的译文')
    const restored = displayWord(validateImportedWord(stored))
    expect(restored.senses).toMatchObject([
      { isPrimary: true, meaningZh: '我的译文', definition: 'operate', partOfSpeech: 'custom' },
      { id: 'mine', meaningZh: '手写', definition: 'my definition' },
      { exampleText: '', personalExamples: first!.personalExamples, meaningZh: '跑步' },
    ])
    expect(storedWord(restored)).toEqual(stored)
  })

  it('keeps unresolved references through re-save and rejects invalid reference data', () => {
    const stored = storedWord(fixture())
    stored.lemma = stored.enrichment!.lemma = 'unavailable'
    const missing = displayWord(stored)
    expect(missing.senses?.[0]?.unavailableFields).toContain('definition')
    expect(storedWord(missing)).toEqual(stored)
    stored.enrichment!.dictionarySenses![0]!.index = 12
    expect(() => validateImportedWord(stored)).toThrow('词典引用')
  })

  it('compacts verified legacy copies in place, retaining unmarked edits and the exact revision', async () => {
    const name = crypto.randomUUID()
    const repo = new LocalRepository(name)
    try {
      const legacy = await repo.saveWord(fixture())
      legacy.senses![1]!.meaningZh = '未标记的个人翻译'
      await rawWord(name, legacy)
      const view = await repo.snapshot()
      expect(view.words[0]?.senses).toEqual(legacy.senses)
      const raw = await rawWord(name)
      expect(raw).toEqual(compactLegacyWord(legacy))
      expect(raw.senses).toMatchObject([{ meaningZh: '未标记的个人翻译' }])
      expect(raw.updatedAt).toBe(legacy.updatedAt)
      expect((await repo.snapshot()).cards).toEqual(view.cards)
    } finally { await repo.close() }
  })
})
