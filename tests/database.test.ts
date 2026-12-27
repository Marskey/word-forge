import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalRepository } from '../src/adapters/database'
import { wordConflict } from '../src/adapters/word-conflict'
import { dueCards } from '../src/domain/learning'
import { createBackup } from '../src/adapters/backup'
import { validateSnapshot } from '../src/domain/import-data'
import { sensesFor } from '../src/domain/senses'
import type { ReviewInput, StudyCard, WordDraft } from '../src/domain/models'

const draft: WordDraft = { lemma: 'meditate', meaningZh: '冥想；沉思', definition: 'to think quietly', phonetic: '', exampleText: '', exampleTranslation: '', tags: ['daily'] }
let repo: LocalRepository
let name: string

beforeEach(() => { name = `test-${crypto.randomUUID()}`; repo = new LocalRepository(name) })
afterEach(async () => { await repo.close() })

async function setup(type = 'spelling') {
  const word = await repo.saveWord(draft)
  const card = (await repo.snapshot()).cards.find(c => c.cardType === type)!
  return { word, card }
}

function input(card: StudyCard, overrides: Partial<ReviewInput> = {}): ReviewInput {
  return { id: crypto.randomUUID(), cardId: card.id, expectedVersion: card.version, reviewedAt: new Date().toISOString(), isCorrect: true, rating: 3, responseMs: 900, answerText: ' MEDITATE ', ...overrides }
}

describe('transactional local repository', () => {
  it('creates three independent cards with distinct scheduler identities', async () => {
    const { word } = await setup()
    const state = await repo.snapshot()
    expect(state.cards).toHaveLength(3)
    expect(new Set(state.cards.map(c => c.cardType)).size).toBe(3)
    expect(new Set(state.cards.map(c => c.fsrsState.cardId)).size).toBe(3)
    expect(state.cards.every(c => c.wordId === word.id && c.version === 0)).toBe(true)
  })
  it('rejects duplicate lemmas, including simultaneous normalized additions', async () => {
    const results = await Promise.allSettled([repo.saveWord(draft), repo.saveWord({ ...draft, lemma: ' MEDITATE ' })])
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
    expect((await repo.snapshot()).cards).toHaveLength(3)
  })
  it('atomically saves a review, survives reopening, and leaves other abilities unchanged', async () => {
    const { card } = await setup()
    await repo.review(input(card))
    await repo.close()
    const reopened = new LocalRepository(name)
    const state = await reopened.snapshot()
    expect(state.words[0]?.lemma).toBe('meditate')
    expect(state.events).toHaveLength(1)
    expect(state.cards.find(c => c.id === card.id)).toMatchObject({ version: 1, reviewCount: 1, stage: 'review' })
    expect(state.cards.filter(c => c.cardType !== 'spelling').every(c => c.reviewCount === 0)).toBe(true)
    await reopened.close()
  })
  it('idempotently retries one event without changing the schedule or history', async () => {
    const { card } = await setup()
    const attempt = input(card)
    const [a, b] = await Promise.all([repo.review(attempt), repo.review(attempt)])
    expect(a).toEqual(b)
    const state = await repo.snapshot()
    expect(state.events).toHaveLength(1)
    expect(state.cards.find(c => c.id === card.id)?.version).toBe(1)
    await expect(repo.review({ ...attempt, rating: 4 })).rejects.toThrow('内容不同')
  })
  it('rejects a second tab’s stale card version without recording it', async () => {
    const { card } = await setup()
    const other = new LocalRepository(name)
    const results = await Promise.allSettled([repo.review(input(card)), other.review(input(card))])
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
    expect((await repo.snapshot()).events).toHaveLength(1)
    await other.close()
  })
  it('enforces objective correctness and never allows a wrong answer to get Good or Easy', async () => {
    const { card } = await setup()
    for (const rating of [2, 3, 4] as const) await expect(repo.review(input(card, { answerText: 'mediatate', isCorrect: false, rating }))).rejects.toThrow('Again')
    await expect(repo.review(input(card, { answerText: 'mediatate', isCorrect: true }))).rejects.toThrow('不一致')
    expect((await repo.snapshot()).events).toHaveLength(0)
    await repo.review(input(card, { answerText: 'mediatate', isCorrect: false, rating: 1 }))
    expect((await repo.snapshot()).events[0]).toMatchObject({ isCorrect: false, rating: 1, answerText: 'mediatate' })
  })
  it('keeps an Again card due the next day after persistence', async () => {
    const { card } = await setup()
    const attempt = input(card, { answerText: 'mediatate', isCorrect: false, rating: 1 })
    await repo.review(attempt)
    const state = await repo.snapshot()
    expect(dueCards(state, new Date(Date.parse(attempt.reviewedAt) + 86400000), 'spelling').map(c => c.id)).toContain(card.id)
    const updated = state.cards.find(c => c.id === card.id)!
    expect(dueCards(state, new Date(Date.parse(updated.dueAt) - 1), 'spelling')).toHaveLength(0)
    expect(dueCards(state, new Date(updated.dueAt), 'spelling')).toHaveLength(1)
  })
  it('preserves an unanswered failure through retries and backup restore', async () => {
    const { card } = await setup()
    const attempt = input(card, { answerText: '', isCorrect: false, rating: 1 })
    await repo.review(attempt)
    await repo.review(attempt)
    const snapshot = validateSnapshot(JSON.parse(JSON.stringify(createBackup(await repo.snapshot()))))
    expect(snapshot.events).toHaveLength(1)
    expect(snapshot.events[0]).toMatchObject({ answerText: '', isCorrect: false, rating: 1 })
    const restored = new LocalRepository(`forgotten-${crypto.randomUUID()}`)
    try {
      await restored.importSnapshot(snapshot)
      const saved = await restored.snapshot()
      expect(saved.events[0]).toMatchObject({ answerText: '', isCorrect: false, rating: 1 })
      expect(saved.cards.find(card => card.cardType === 'spelling')).toMatchObject({ dueAt: snapshot.cards.find(card => card.cardType === 'spelling')!.dueAt, version: 1, stage: 'learning' })
    } finally { await restored.close() }
  })
  it('preserves schedules when editing and protects against a stale word editor', async () => {
    const { word, card } = await setup()
    await repo.review(input(card))
    const before = await repo.snapshot()
    const updated = await repo.saveWord({ ...draft, meaningZh: '静心思考' }, word.id, word.updatedAt)
    expect((await repo.snapshot()).cards).toEqual(before.cards)
    await expect(repo.saveWord({ ...draft, meaningZh: '旧修改' }, word.id, '2000-01-01T00:00:00.000Z')).rejects.toThrow('另一标签页')
    expect(updated.meaningZh).toBe('静心思考')
  })
  it('applies the selected cloud version and clears the conflicting local write atomically', async () => {
    const queuedRepo = new LocalRepository(`conflict-resolution-${crypto.randomUUID()}`, true)
    try {
      const saved = await queuedRepo.saveWord(draft)
      const remote = { ...saved, meaningZh: '云端释义', updatedAt: '2026-12-26T01:02:03.000Z' }
      const conflict = wordConflict(await queuedRepo.pendingChanges(), saved.id, remote)!
      await queuedRepo.applyWordConflict(conflict, remote, await queuedRepo.snapshot())
      expect((await queuedRepo.snapshot()).words[0]).toMatchObject({ id: saved.id, meaningZh: '云端释义' })
      expect(await queuedRepo.pendingChanges()).toHaveLength(0)
    } finally { await queuedRepo.close() }
  })
  it('round-trips personal examples on a legacy word without changing its cards or history', async () => {
    const { word, card } = await setup()
    await repo.review(input(card))
    const before = await repo.snapshot()
    const original = sensesFor(word)[0]!
    const example = { id: 'mine', text: 'I meditate after work.', translation: '' }
    await repo.saveWord({ ...word, senses: [{ ...original, personalExamples: [
      { ...example, text: '  I meditate after work. ' }, { id: 'empty', text: ' ', translation: '' },
    ] }] }, word.id, word.updatedAt)
    const backup = createBackup(await repo.snapshot())
    const restored = validateSnapshot(JSON.parse(JSON.stringify(backup)))
    expect(restored.words[0]!.senses![0]).toEqual({ ...original, personalExamples: [example] })
    expect(restored.cards).toEqual(before.cards)
    expect(restored.events).toEqual(before.events)
    const examples = backup.words[0]!.senses![0]!.personalExamples!
    examples.push(example)
    expect(() => validateSnapshot(backup)).toThrow('自定义例句')
    examples[1] = { id: 'translation', text: ' ', translation: '下班后冥想。' }
    expect(() => validateSnapshot(backup)).toThrow('英文原句')
  })
  it('archives without destroying history and deletes related records only on permanent deletion', async () => {
    const { word, card } = await setup()
    await repo.review(input(card))
    await repo.archiveWord(word.id, true)
    const archived = await repo.snapshot()
    expect(dueCards(archived, new Date(Date.now() + 86400000 * 30))).toHaveLength(0)
    expect(archived.events).toHaveLength(1)
    await expect(repo.review(input(archived.cards.find(c => c.id === card.id)!))).rejects.toThrow('归档')
    await repo.archiveWord(word.id, false)
    expect(dueCards(await repo.snapshot(), new Date(Date.now() + 86400000 * 30))).toHaveLength(3)
    await repo.deleteWord(word.id)
    expect(await repo.snapshot()).toEqual({ words: [], cards: [], events: [] })
  })
  it('cancels an offline-only word when it is deleted before sync', async () => {
    repo = new LocalRepository(name, true)
    const { word, card } = await setup()
    await repo.saveWord({ ...draft, meaningZh: '静心' }, word.id)
    await repo.review(input(card))
    expect(await repo.pendingChanges()).toHaveLength(3)

    await repo.deleteWord(word.id)
    await repo.close()
    expect(await repo.snapshot()).toEqual({ words: [], cards: [], events: [] })
    expect(await repo.pendingChanges()).toEqual([])
  })
  it('keeps other pending words and allows adding the same lemma again', async () => {
    repo = new LocalRepository(name, true)
    const first = await repo.saveWord(draft)
    const other = await repo.saveWord({ ...draft, lemma: 'another' })
    await repo.deleteWord(first.id)
    const replacement = await repo.saveWord(draft)
    expect(replacement.id).not.toBe(first.id)
    expect((await repo.pendingChanges()).map(item => item.word.id)).toEqual([other.id, replacement.id])
    expect((await repo.snapshot()).cards).toHaveLength(6)
  })
  it('does not cancel a previously synced word with a pending edit', async () => {
    repo = new LocalRepository(name, true)
    const word = await repo.saveWord(draft)
    await repo.acknowledge((await repo.pendingChanges())[0]!.key)
    await repo.saveWord({ ...draft, meaningZh: '静心' }, word.id)
    const before = await repo.snapshot()
    const changes = await repo.pendingChanges()
    await expect(repo.deleteWord(word.id)).rejects.toThrow('同步')
    expect(await repo.snapshot()).toEqual(before)
    expect(await repo.pendingChanges()).toEqual(changes)
  })
  it('serializes cancellation and the start of an upload across tabs', async () => {
    repo = new LocalRepository(name, true)
    const other = new LocalRepository(name, true)
    try {
      const first = await repo.saveWord(draft)
      const [stale] = await other.pendingChanges()
      await repo.deleteWord(first.id)
      expect(await other.beginWordUpload(stale!.key)).toBe(false)

      const second = await repo.saveWord(draft)
      const [upload] = await other.pendingChanges()
      expect(await other.beginWordUpload(upload!.key)).toBe(true)
      await repo.close()
      await expect(repo.deleteWord(second.id)).rejects.toThrow('同步')
      expect((await repo.snapshot()).words[0]?.id).toBe(second.id)
      expect(await repo.pendingChanges()).toHaveLength(1)
    } finally { await other.close() }
  })
  it('exports complete scheduler state and immutable history with a versioned format', async () => {
    const { card } = await setup()
    await repo.review(input(card))
    const state = await repo.snapshot()
    const backup = createBackup(state)
    const restored = JSON.parse(JSON.stringify(backup))
    expect(restored).toMatchObject({ format: 'wordforge-backup', schemaVersion: 2, words: state.words, cards: state.cards, events: state.events })
    expect(restored.cards[0].fsrsState).toHaveProperty('stabilityFast')
    expect(restored.events[0].schedulerLog).toHaveProperty('rating')
  })
})
