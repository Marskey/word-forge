import { describe, expect, it } from 'vitest'
import { buildStudyQueue } from '../src/domain/study-queue'
import { cardTypes, type Snapshot, type StudyCard, type Word } from '../src/domain/models'

const now = new Date('2026-11-06T12:00:00Z')
const time = (minutes: number) => new Date(now.getTime() + minutes * 60000).toISOString()
function snapshot(...lemmas: string[]): Snapshot {
  const words: Word[] = lemmas.map(lemma => ({ id: lemma, lemma, meaningZh: '测试', definition: '', phonetic: '', exampleText: '', exampleTranslation: '', tags: [], contentSource: 'user', createdAt: time(-60), updatedAt: time(-60), archivedAt: null }))
  const cards: StudyCard[] = words.flatMap(word => cardTypes.map(type => ({ id: `${word.id}:${type}`, wordId: word.id, cardType: type, fsrsState: {}, stage: 'new', dueAt: time(-60), lastReviewAt: null, reviewCount: 0, createdAt: time(-60), updatedAt: time(-60), version: 0 })))
  return { words, cards, events: [] }
}

describe('mixed review without same-word answer cues', () => {
  it('includes each word once instead of all three abilities, with a deterministic spelling-first tie', () => {
    const data = snapshot('meditate', 'dedicate')
    const plan = buildStudyQueue(data, now)
    expect(plan.cards.map(card => [card.wordId, card.cardType])).toEqual([['dedicate', 'spelling'], ['meditate', 'spelling']])
    expect(plan.deferredCount).toBe(4)
    expect(plan.coolingCount).toBe(0)
    expect(buildStudyQueue({ ...data, cards: [...data.cards].reverse() }, now)).toEqual(plan)
  })
  it('preserves the oldest due priority before using training-type ties', () => {
    const data = snapshot('meditate')
    data.cards.find(card => card.cardType === 'listening')!.dueAt = time(-90)
    expect(buildStudyQueue(data, now).cards[0]!.cardType).toBe('listening')
  })
  it('keeps recent sibling abilities out across a new round or reload, with an exact 10-minute boundary', () => {
    const data = snapshot('meditate')
    const reviewed = data.cards.find(card => card.cardType === 'listening')!
    reviewed.lastReviewAt = time(0)
    reviewed.dueAt = time(1440)
    reviewed.reviewCount = 1
    const plan = buildStudyQueue(structuredClone(data), new Date(time(9.999)))
    expect(plan.cards).toEqual([])
    expect(plan.coolingCount).toBe(2)
    expect(plan.nextAvailableAt).toBe(time(10))
    expect(buildStudyQueue(data, new Date(time(10))).cards.map(card => card.cardType)).toEqual(['spelling'])
  })
  it('does not delay the same failed card beyond its FSRS learning step', () => {
    const data = snapshot('meditate')
    const failed = data.cards.find(card => card.cardType === 'listening')!
    failed.lastReviewAt = time(0)
    failed.dueAt = time(1)
    failed.stage = 'learning'
    expect(buildStudyQueue(data, new Date(time(0.5))).cards).toEqual([])
    expect(buildStudyQueue(data, new Date(time(1))).cards.map(card => card.id)).toEqual([failed.id])
  })
  it('prioritizes overdue learning and relearning over older untrained siblings', () => {
    for (const stage of ['learning', 'relearning'] as const) {
      const data = snapshot('meditate')
      const failed = data.cards.find(card => card.cardType === 'spelling')!
      Object.assign(failed, { stage, lastReviewAt: time(0), dueAt: time(1) })
      expect(buildStudyQueue(data, new Date(time(15))).cards.map(card => card.id)).toEqual([failed.id])
    }
  })
  it('reports the earliest learning step instead of the later sibling unlock', () => {
    const data = snapshot('meditate')
    Object.assign(data.cards.find(card => card.cardType === 'spelling')!, { stage: 'learning', lastReviewAt: time(0), dueAt: time(1) })
    const plan = buildStudyQueue(data, now)
    expect(plan.cards).toHaveLength(0)
    expect(plan.nextAvailableAt).toBe(time(1))
  })
  it('reports future availability in mixed and ability modes, respecting both due time and spacing', () => {
    const data = snapshot('meditate')
    data.cards.forEach(card => { card.dueAt = time(20) })
    data.cards[0]!.lastReviewAt = time(0)
    expect(buildStudyQueue(data, now).nextAvailableAt).toBe(time(20))
    expect(buildStudyQueue(data, now, 'spelling').nextAvailableAt).toBe(time(20))
    data.words[0]!.archivedAt = time(0)
    expect(buildStudyQueue(data, now).nextAvailableAt).toBeNull()
  })
  it('leaves explicit ability practice available and never changes FSRS or review events', () => {
    const data = snapshot('meditate')
    data.cards[0]!.lastReviewAt = time(0)
    data.cards[0]!.dueAt = time(1440)
    const before = structuredClone(data)
    const plan = buildStudyQueue(data, now, 'spelling')
    expect(plan.cards.map(card => card.cardType)).toEqual(['spelling'])
    expect(plan.deferredCount).toBe(0)
    expect(plan.coolingCount).toBe(0)
    expect(data).toEqual(before)
  })
  it('keeps unrelated due words available while siblings cool down, and excludes archived, future and missing words', () => {
    const data = snapshot('meditate', 'dedicate', 'archived')
    data.words[2]!.archivedAt = time(0)
    data.cards.find(card => card.wordId === 'meditate' && card.cardType === 'recognition')!.lastReviewAt = time(-2)
    data.cards.find(card => card.wordId === 'meditate' && card.cardType === 'recognition')!.dueAt = time(1440)
    data.cards.push({ ...data.cards[0]!, id: 'orphan', wordId: 'deleted' })
    const plan = buildStudyQueue(data, now)
    expect(plan.cards.map(card => card.wordId)).toEqual(['dedicate'])
    expect(plan.coolingCount).toBe(2)
    expect(plan.nextAvailableAt).toBe(time(8))
  })
})
