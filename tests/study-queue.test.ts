import { describe, expect, it } from 'vitest'
import { buildStudyQueue } from '../src/domain/study-queue'
import { cardTypes, type Snapshot, type StudyCard, type Word } from '../src/domain/models'

const now = new Date(2026, 10, 6, 12)
const time = (minutes: number) => new Date(now.getTime() + minutes * 60000).toISOString()
function snapshot(...lemmas: string[]): Snapshot {
  const words: Word[] = lemmas.map(lemma => ({ id: lemma, lemma, meaningZh: '测试', definition: '', phonetic: '', exampleText: '', exampleTranslation: '', tags: [], contentSource: 'user', createdAt: time(-60), updatedAt: time(-60), archivedAt: null }))
  const cards: StudyCard[] = words.flatMap(word => cardTypes.map(type => ({ id: `${word.id}:${type}`, wordId: word.id, cardType: type, fsrsState: {}, stage: 'new', dueAt: time(-60), lastReviewAt: null, reviewCount: 0, createdAt: time(-60), updatedAt: time(-60), version: 0 })))
  return { words, cards, events: [] }
}

describe('mixed review without same-word answer cues', () => {
  it('does not refill a completed 20-card round with short steps or unlocked spelling cards', () => {
    const data = snapshot(...Array.from({ length: 10 }, (_, i) => String(i)))
    const round = buildStudyQueue(data, now)
    expect(round.cards).toHaveLength(20)
    round.cards.forEach((card, i) => {
      Object.assign(card, { stage: 'learning', lastReviewAt: time(i / 2), dueAt: time(i / 2 + 1) })
    })
    const later = new Date(time(20))
    expect(buildStudyQueue(structuredClone(data), later).cards).toHaveLength(0)
    expect(buildStudyQueue(data, later, 'listening').cards).toHaveLength(10)
    expect(buildStudyQueue(data, later, 'spelling').cards).toHaveLength(10)
    expect(buildStudyQueue(data, new Date(time(1440))).cards).toHaveLength(20)
  })
  it('pairs due dictation and recognition in that order and defers the third card', () => {
    const data = snapshot('meditate', 'dedicate')
    const plan = buildStudyQueue(data, now)
    expect(plan.cards.map(card => [card.wordId, card.cardType])).toEqual([
      ['dedicate', 'listening'], ['dedicate', 'recognition'], ['meditate', 'listening'], ['meditate', 'recognition'],
    ])
    expect(plan.deferredCount).toBe(2)
    expect(plan.coolingCount).toBe(0)
    expect(buildStudyQueue({ ...data, cards: [...data.cards].reverse() }, now)).toEqual(plan)
  })
  it('orders a pair by its more urgent card even when recognition is due first', () => {
    const data = snapshot('meditate', 'dedicate')
    data.cards.find(card => card.id === 'meditate:recognition')!.dueAt = time(-90)
    expect(buildStudyQueue(data, now).cards.slice(0, 2).map(card => card.id)).toEqual(['meditate:listening', 'meditate:recognition'])
    data.cards.find(card => card.id === 'meditate:spelling')!.dueAt = time(-120)
    expect(buildStudyQueue(data, now).cards[0]!.id).toBe('meditate:spelling')
  })
  it('only pairs eligible cards and keeps explicit practice single-ability', () => {
    const data = snapshot('meditate')
    const recognition = data.cards.find(card => card.cardType === 'recognition')!
    data.cards.find(card => card.cardType === 'spelling')!.dueAt = time(10)
    expect(buildStudyQueue(data, now, 'listening').cards.map(card => card.cardType)).toEqual(['listening'])
    recognition.dueAt = time(1)
    expect(buildStudyQueue(data, now).cards.map(card => card.cardType)).toEqual(['listening'])
    recognition.dueAt = time(0)
    data.words[0]!.meaningZh = ''
    expect(buildStudyQueue(data, now).cards.map(card => card.cardType)).toEqual(['listening'])
  })
  it('retains the ten-minute sibling spacing when reviewing just before local midnight', () => {
    const data = snapshot('meditate')
    const reviewed = data.cards.find(card => card.cardType === 'listening')!
    reviewed.lastReviewAt = time(715)
    reviewed.dueAt = time(1440)
    reviewed.reviewCount = 1
    const plan = buildStudyQueue(structuredClone(data), new Date(time(720)))
    expect(plan.cards).toEqual([])
    expect(plan.coolingCount).toBe(2)
    expect(plan.nextAvailableAt).toBe(time(725))
    expect(buildStudyQueue(data, new Date(time(725))).cards.map(card => card.cardType)).toEqual(['spelling'])
  })
  it('keeps same-day repeats available in dedicated practice only', () => {
    const data = snapshot('meditate')
    const failed = data.cards.find(card => card.cardType === 'listening')!
    failed.lastReviewAt = time(0)
    failed.dueAt = time(1)
    failed.stage = 'learning'
    expect(buildStudyQueue(data, new Date(time(0.5))).cards).toEqual([])
    expect(buildStudyQueue(data, new Date(time(1))).cards).toEqual([])
    expect(buildStudyQueue(data, new Date(time(1)), 'listening').cards.map(card => card.id)).toEqual([failed.id])
  })
  it('allows the short listening step after midnight even when the paired meaning was rated later', () => {
    const data = snapshot('meditate')
    Object.assign(data.cards.find(card => card.cardType === 'listening')!, { lastReviewAt: time(719), dueAt: time(720), stage: 'learning' })
    Object.assign(data.cards.find(card => card.cardType === 'recognition')!, { lastReviewAt: time(719.5), dueAt: time(1440), stage: 'review' })
    expect(buildStudyQueue(data, new Date(time(719.5))).nextAvailableAt).toBe(time(720))
    expect(buildStudyQueue(data, new Date(time(720))).cards.map(card => card.cardType)).toEqual(['listening'])
  })
  it('prioritizes overdue learning and relearning over older untrained siblings', () => {
    for (const stage of ['learning', 'relearning'] as const) {
      const data = snapshot('meditate')
      const failed = data.cards.find(card => card.cardType === 'spelling')!
      Object.assign(failed, { stage, lastReviewAt: time(0), dueAt: time(1) })
      expect(buildStudyQueue(data, new Date(time(720))).cards.map(card => card.id)).toEqual([failed.id])
    }
  })
  it('protects spelling from repeated listening failures starting on the second local day after its due date', () => {
    const data = snapshot('meditate')
    const listening = data.cards.find(card => card.cardType === 'listening')!
    const meaning = data.cards.find(card => card.cardType === 'recognition')!
    meaning.dueAt = time(5000)
    Object.assign(listening, { stage: 'learning', lastReviewAt: time(0), dueAt: time(1) })
    expect(buildStudyQueue(data, new Date(time(1440))).cards).toEqual([listening])
    Object.assign(listening, { lastReviewAt: time(1440), dueAt: time(1441) })
    expect(buildStudyQueue(data, new Date(time(2159))).cards).toEqual([])
    const dayThree = new Date(time(2160))
    expect(buildStudyQueue(data, dayThree).cards.map(c => c.cardType)).toEqual(['spelling'])
    expect(buildStudyQueue(data, dayThree, 'listening').cards).toEqual([listening])
  })
  it('keeps an overdue recognition card paired with listening when spelling is relearning', () => {
    const data = snapshot('meditate')
    data.cards.find(card => card.cardType === 'recognition')!.dueAt = time(-3 * 1440)
    Object.assign(data.cards.find(card => card.cardType === 'spelling')!, { stage: 'relearning', dueAt: time(-2 * 1440) })
    const before = structuredClone(data)
    expect(buildStudyQueue(data, now).cards.map(c => c.cardType)).toEqual(['listening', 'recognition'])
    expect(data).toEqual(before)
  })
  it('reports local midnight for a reviewed word with a same-day learning step', () => {
    const data = snapshot('meditate')
    Object.assign(data.cards.find(card => card.cardType === 'spelling')!, { stage: 'learning', lastReviewAt: time(0), dueAt: time(1) })
    const plan = buildStudyQueue(data, now)
    expect(plan.cards).toHaveLength(0)
    expect(plan.nextAvailableAt).toBe(time(720))
  })
  it('reports future availability in mixed and ability modes, respecting both due time and spacing', () => {
    const data = snapshot('meditate')
    data.cards.forEach(card => { card.dueAt = time(20) })
    data.cards[0]!.lastReviewAt = time(0)
    expect(buildStudyQueue(data, now).nextAvailableAt).toBe(time(720))
    data.cards.forEach(card => { card.dueAt = time(900) })
    expect(buildStudyQueue(data, now).nextAvailableAt).toBe(time(900))
    expect(buildStudyQueue(data, now, 'spelling').nextAvailableAt).toBe(time(900))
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
    expect(plan.cards.map(card => card.id)).toEqual(['dedicate:listening', 'dedicate:recognition'])
    expect(plan.coolingCount).toBe(2)
    expect(plan.nextAvailableAt).toBe(time(720))
  })
})
