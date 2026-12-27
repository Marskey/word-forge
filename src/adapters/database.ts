import { t } from '../i18n'
import { cardTypes, type Snapshot, type Word, type WordDraft, type StudyCard, type ReviewEvent, type ReviewInput } from '../domain/models'
import { isSpellingCorrect, validateWord } from '../domain/learning'
import { createSchedule, schedulerAdapter, schedulerVersion, validateImportedSchedule } from './scheduler'
import { validateSnapshot } from '../domain/import-data'
import { prepareDictionary } from './dictionary'
import { compactLegacyWord, displaySnapshot, storedWord } from './word-storage'
import { sameQueue, type WordSyncConflict } from './word-conflict'

export type PendingChange = { key: number } & (
  | { type: 'word'; word: Word; previous?: Word; cards: StudyCard[]; uploadStarted?: boolean }
  | { type: 'review'; input: ReviewInput; card: StudyCard; word: Word }
)

function request<T>(value: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    value.onsuccess = () => resolve(value.result)
    value.onerror = () => reject(value.error ?? new Error('本地数据库请求失败。'))
  })
}

export class LocalRepository {
  private connection: Promise<IDBDatabase> | undefined
  constructor(private readonly name = 'wordforge-v1', private readonly queueChanges = false) {}

  private open(): Promise<IDBDatabase> {
    if (this.connection) return this.connection
    this.connection = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') { reject(new Error('此浏览器无法使用 IndexedDB，请关闭隐私限制或更换浏览器。')); return }
      const opening = indexedDB.open(this.name, 2)
      opening.onupgradeneeded = event => {
        const db = opening.result
        db.createObjectStore('pending', { keyPath: 'key', autoIncrement: true })
        if (event.oldVersion > 0) return
        const words = db.createObjectStore('words', { keyPath: 'id' })
        words.createIndex('lemma', 'lemma', { unique: true })
        const cards = db.createObjectStore('cards', { keyPath: 'id' })
        cards.createIndex('wordId', 'wordId')
        cards.createIndex('wordType', ['wordId', 'cardType'], { unique: true })
        const events = db.createObjectStore('events', { keyPath: 'id' })
        events.createIndex('cardId', 'cardId')
      }
      opening.onsuccess = () => {
        const db = opening.result
        db.onversionchange = () => { db.close(); this.connection = undefined }
        resolve(db)
      }
      opening.onerror = () => { this.connection = undefined; reject(opening.error) }
      opening.onblocked = () => { reject(new Error('本地数据库升级被其他标签页阻止，请关闭其他 WordForge 标签页后重试。')); this.connection = undefined }
    })
    return this.connection
  }

  private async transaction<T>(mode: IDBTransactionMode, work: (tx: IDBTransaction) => Promise<T>): Promise<T> {
    const db = await this.open()
    const tx = db.transaction(['words', 'cards', 'events', 'pending'], mode)
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error ?? new Error('保存失败，本次操作未写入。'))
      tx.onerror = () => { /* onabort reports the atomic transaction failure */ }
    })
    // Attach immediately, so an early abort cannot become an unhandled rejection.
    void done.catch(() => undefined)
    try {
      const result = await work(tx)
      await done
      return result
    } catch (error) {
      try { tx.abort() } catch { /* Already completed or aborted. */ }
      await done.catch(() => undefined)
      if (error instanceof DOMException && error.name === 'QuotaExceededError') throw new Error('本地存储空间不足，请先导出备份并释放空间。', { cause: error })
      throw error
    }
  }

  async snapshot(): Promise<Snapshot> {
    const snapshot = await this.transaction('readonly', async tx => {
      const [words, cards, events] = await Promise.all([
        request(tx.objectStore('words').getAll()) as Promise<Word[]>,
        request(tx.objectStore('cards').getAll()) as Promise<StudyCard[]>,
        request(tx.objectStore('events').getAll()) as Promise<ReviewEvent[]>,
      ])
      return { words, cards, events }
    })
    const displayed = await displaySnapshot(snapshot, this.queueChanges)
    const upgrades = snapshot.words.map(compactLegacyWord).filter((word): word is Word => !!word)
    if (upgrades.length) {
      await this.transaction('readwrite', async tx => {
        const store = tx.objectStore('words')
        for (const word of upgrades) {
          const current = await request(store.get(word.id)) as Word | undefined
          if (current?.updatedAt === word.updatedAt) await request(store.put(word))
        }
      })
    }
    return displayed
  }

  pendingChanges(): Promise<PendingChange[]> {
    return this.transaction('readonly', tx => request(tx.objectStore('pending').getAll()))
  }

  // Serialize the first upload with cancellation in any tab. A lost response
  // can leave a committed creation in the queue until the next sync.
  beginWordUpload(key: number): Promise<boolean> {
    return this.transaction('readwrite', async tx => {
      const pending = tx.objectStore('pending')
      const change = await request(pending.get(key)) as PendingChange | undefined
      if (change?.type !== 'word' || change.previous) return false
      if (!change.uploadStarted) await request(pending.put({ ...change, uploadStarted: true }))
      return true
    })
  }

  acknowledge(key: number): Promise<void> {
    return this.transaction('readwrite', tx => request(tx.objectStore('pending').delete(key)))
  }

  async applyWordConflict(conflict: WordSyncConflict, selected: Word | undefined, remote: Snapshot, restored = false): Promise<void> {
    const queued = await this.pendingChanges()
    if (!sameQueue(conflict, queued)) throw new Error('本机记录已更新，请重新同步。')
    const scheduler = queued.some(item => item.word.id === conflict.change.word.id && item.type === 'review')
      ? await schedulerAdapter() : undefined
    await this.transaction('readwrite', async tx => {
      const pending = tx.objectStore('pending')
      const changes = await request(pending.getAll()) as PendingChange[]
      if (!sameQueue(conflict, changes)) throw new Error('本机记录已更新，请重新同步。')
      const words = tx.objectStore('words')
      const cards = tx.objectStore('cards')
      const events = tx.objectStore('events')
      const localId = conflict.change.word.id
      const related = changes.filter(item => item.word.id === localId)
      for (const item of related) {
        if (item.type === 'word' || !selected || restored) await request(pending.delete(item.key))
      }
      if (selected?.id === localId) {
        await request(words.put(storedWord(selected)))
        return
      }

      // Independently added and restored words have new IDs. Release the unique lemma first.
      const relatedCards = await request(cards.index('wordId').getAll(localId)) as StudyCard[]
      for (const card of relatedCards) {
        for (const key of await request(events.index('cardId').getAllKeys(card.id))) await request(events.delete(key))
        await request(cards.delete(card.id))
      }
      await request(words.delete(localId))
      if (!selected) return
      const word = storedWord(selected)
      await request(words.put(word))
      const replacements = remote.cards.filter(c => c.wordId === selected.id)
      const byMode = new Map(replacements.map(c => [c.cardType, c]))
      const ids = new Set(replacements.map(c => c.id))
      for (const event of remote.events) if (ids.has(event.cardId)) await request(events.put(event))
      for (const item of related) {
        if (restored || item.type !== 'review') continue
        const card = byMode.get(item.card.cardType)
        if (!card || (card.lastReviewAt && Date.parse(card.lastReviewAt) > Date.parse(item.input.reviewedAt))) {
          throw new Error('复习时间与云端不一致，请校准设备时间后重新开始。')
        }
        const input = { ...item.input, cardId: card.id, expectedVersion: card.version }
        if (!scheduler) throw new Error('复习调度器暂不可用，请稍后重试。')
        const { log, ...schedule } = scheduler.review(card.fsrsState, input.rating, new Date(input.reviewedAt))
        const createdAt = new Date().toISOString()
        await request(pending.put({ ...item, input, word, card }))
        await request(events.put({ ...input, mode: card.cardType, schedulerVersion, schedulerLog: log, createdAt }))
        byMode.set(card.cardType, { ...card, ...schedule, lastReviewAt: input.reviewedAt,
          reviewCount: card.reviewCount + 1, version: card.version + 1, updatedAt: createdAt })
      }
      for (const card of byMode.values()) await request(cards.put(card))
    })
  }

  async importSnapshot(value: Snapshot): Promise<{ added: number; skipped: number; events: number }> {
    // Validate before opening a transaction. Existing words and their entire
    // history remain authoritative, including concurrent edits in other tabs.
    const incoming = validateSnapshot(value)
    incoming.cards.forEach(validateImportedSchedule)
    await prepareDictionary(incoming.words)
    return this.transaction('readwrite', async tx => {
      const words = tx.objectStore('words')
      const existing = await request(words.getAll()) as Word[]
      const lemmas = new Set(existing.map(word => word.lemma))
      const wordIds = new Map<string, string>()
      const cardIds = new Map<string, string>()
      let events = 0
      for (const word of incoming.words) {
        if (lemmas.has(word.lemma)) continue
        const id = crypto.randomUUID()
        wordIds.set(word.id, id)
        lemmas.add(word.lemma)
        await request(words.add({ ...storedWord(word), id }))
      }
      for (const card of incoming.cards) {
        const wordId = wordIds.get(card.wordId)
        if (!wordId) continue
        const id = crypto.randomUUID()
        cardIds.set(card.id, id)
        await request(tx.objectStore('cards').add({ ...card, id, wordId, fsrsState: { ...card.fsrsState, cardId: id } }))
      }
      for (const event of incoming.events) {
        const cardId = cardIds.get(event.cardId)
        if (!cardId) continue
        await request(tx.objectStore('events').add({ ...event, id: crypto.randomUUID(), cardId, schedulerLog: { ...event.schedulerLog, cardId } }))
        events++
      }
      return { added: wordIds.size, skipped: incoming.words.length - wordIds.size, events }
    })
  }

  async replaceSnapshot(value: Snapshot): Promise<void> {
    const incoming = validateSnapshot(value)
    incoming.cards.forEach(validateImportedSchedule)
    await prepareDictionary(incoming.words)
    incoming.words = incoming.words.map(storedWord)
    await this.transaction('readwrite', async tx => {
      // A refresh started before an offline edit must never replace that edit.
      if (await request(tx.objectStore('pending').count())) throw new Error('本机还有待同步的记录。')
      for (const name of ['events', 'cards', 'words']) await request(tx.objectStore(name).clear())
      for (const [name, rows] of [['words', incoming.words], ['cards', incoming.cards], ['events', incoming.events]] as const) {
        for (const row of rows) await request(tx.objectStore(name).add(row))
      }
    })
  }

  async saveWord(input: WordDraft, id?: string, expectedUpdatedAt?: string): Promise<Word> {
    const draft = validateWord(input)
    await prepareDictionary([draft], this.queueChanges)
    const now = new Date().toISOString()
    const initial = await createSchedule(new Date(now))
    return this.transaction('readwrite', async tx => {
      const words = tx.objectStore('words')
      const duplicate = await request(words.index('lemma').get(draft.lemma)) as Word | undefined
      if (duplicate && duplicate.id !== id) throw new Error(t('“{0}”已在词库中{1}，请编辑已有单词。', draft.lemma, duplicate.archivedAt ? t('（已归档）') : ''))
      const existing = id ? await request(words.get(id)) as Word | undefined : undefined
      if (id && !existing) throw new Error('此单词已被删除，请刷新词库。')
      if (existing && expectedUpdatedAt && existing.updatedAt !== expectedUpdatedAt) throw new Error('此单词已在另一标签页修改，请关闭编辑窗口并重新打开。')
      const credits = [...Object.values(draft.enrichment?.sources ?? {}), ...(draft.senses ?? []).flatMap(sense => Object.values(sense.sources))].filter(credit => credit !== undefined)
      const hasAi = credits.some(credit => credit.name === 'DeepSeek AI 生成')
      const hasDictionary = credits.some(credit => /Merriam-Webster|Wiktionary|Tatoeba/.test(credit.name))
      const contentSource = hasAi ? hasDictionary ? 'mixed' : 'ai' : draft.enrichment ? 'dictionary' : 'user'
      const word: Word = { ...existing, ...draft, id: existing?.id ?? crypto.randomUUID(), contentSource, createdAt: existing?.createdAt ?? now, updatedAt: now, archivedAt: existing?.archivedAt ?? null }
      const stored = storedWord(word)
      await request(words.put(stored))
      const cards: StudyCard[] = []
      if (!existing) {
        for (const cardType of cardTypes) {
          const id = crypto.randomUUID()
          const card: StudyCard = { id, wordId: word.id, cardType, fsrsState: { ...initial, cardId: id }, stage: 'new', dueAt: now, lastReviewAt: null, reviewCount: 0, createdAt: now, updatedAt: now, version: 0 }
          await request(tx.objectStore('cards').add(card))
          cards.push(card)
        }
      }
      if (this.queueChanges) await request(tx.objectStore('pending').add({ type: 'word', word: stored, previous: existing && storedWord(existing), cards }))
      return word
    })
  }

  async archiveWord(id: string, archived: boolean): Promise<void> {
    await this.transaction('readwrite', async tx => {
      const store = tx.objectStore('words')
      const word = await request(store.get(id)) as Word | undefined
      if (!word) throw new Error('此单词已被删除。')
      const now = new Date().toISOString()
      await request(store.put({ ...storedWord(word), archivedAt: archived ? now : null, updatedAt: now }))
    })
  }

  async deleteWord(id: string): Promise<void> {
    await this.transaction('readwrite', async tx => {
      if (this.queueChanges) {
        const pending = tx.objectStore('pending')
        const changes = await request(pending.getAll()) as PendingChange[]
        const history = changes.filter(item => item.word.id === id)
        const first = history[0]
        if (first?.type !== 'word' || first.previous || first.uploadStarted) {
          throw new Error('请联网并完成同步后再删除此单词。')
        }
        for (const item of history) await request(pending.delete(item.key))
      }
      const cards = tx.objectStore('cards')
      const events = tx.objectStore('events')
      const related = await request(cards.index('wordId').getAll(id)) as StudyCard[]
      for (const card of related) {
        const keys = await request(events.index('cardId').getAllKeys(card.id))
        for (const key of keys) await request(events.delete(key))
        await request(cards.delete(card.id))
      }
      await request(tx.objectStore('words').delete(id))
    })
  }

  async review(input: ReviewInput): Promise<ReviewEvent> {
    // Initialize the async scheduler before opening the IDB transaction.
    const scheduler = await schedulerAdapter()
    return this.transaction('readwrite', async tx => {
      const events = tx.objectStore('events')
      const existing = await request(events.get(input.id)) as ReviewEvent | undefined
      if (existing) {
        if (existing.cardId !== input.cardId || existing.rating !== input.rating || existing.answerText !== input.answerText || existing.isCorrect !== input.isCorrect || existing.reviewedAt !== input.reviewedAt || existing.responseMs !== input.responseMs) throw new Error('复习事件 ID 已存在，且内容不同。')
        return existing
      }
      const cards = tx.objectStore('cards')
      const card = await request(cards.get(input.cardId)) as StudyCard | undefined
      if (!card) throw new Error('此卡片已被删除，请重新开始复习。')
      const word = await request(tx.objectStore('words').get(card.wordId)) as Word | undefined
      if (!word || word.archivedAt) throw new Error('此单词已归档或删除，请重新开始复习。')
      if (card.version !== input.expectedVersion) throw new Error('此卡片已在另一标签页复习，请重新开始以加载最新进度。本次没有重复计入。')
      if (![1, 2, 3, 4].includes(input.rating)) throw new Error('无效的复习评级。')
      if (!Number.isFinite(input.responseMs) || input.responseMs < 0) throw new Error('无效的作答时间。')
      const now = new Date(input.reviewedAt)
      if (!Number.isFinite(now.getTime()) || (card.lastReviewAt && now.getTime() < Date.parse(card.lastReviewAt))) throw new Error('复习时间无效，请检查设备时间。')
      if (card.cardType !== 'recognition') {
        if (input.answerText === null || input.isCorrect !== isSpellingCorrect(input.answerText, word.lemma)) throw new Error('客观正确性与答案不一致。')
        if (!input.isCorrect && input.rating !== 1) throw new Error('错误答案必须记录为 Again，不能改评为正确。')
      } else if (input.isCorrect !== null || input.answerText !== null) throw new Error('词义识别使用主观评级。')
      const result = scheduler.review(card.fsrsState, input.rating, now)
      const { log, ...schedule } = result
      const event: ReviewEvent = { id: input.id, cardId: card.id, reviewedAt: now.toISOString(), mode: card.cardType, isCorrect: input.isCorrect, rating: input.rating, responseMs: input.responseMs, answerText: input.answerText, schedulerVersion, schedulerLog: log, createdAt: new Date().toISOString() }
      await request(events.add(event))
      if (this.queueChanges) await request(tx.objectStore('pending').add({ type: 'review', input, word: storedWord(word), card }))
      await request(cards.put({ ...card, ...schedule, lastReviewAt: event.reviewedAt, reviewCount: card.reviewCount + 1, updatedAt: event.createdAt, version: card.version + 1 } satisfies StudyCard))
      return event
    })
  }

  async close(): Promise<void> {
    if (this.connection) (await this.connection).close()
    this.connection = undefined
  }
}

export const repository = new LocalRepository()
