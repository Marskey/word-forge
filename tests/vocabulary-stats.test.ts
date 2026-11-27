import { describe, expect, it } from 'vitest'
import { vocabularyStats } from '../src/domain/vocabulary-stats'
import { cardTypes, type CardType, type ReviewEvent, type Snapshot, type StudyCard, type Word } from '../src/domain/models'

const day = 86400000
const origin = Date.parse('2026-01-01T12:00:00Z')
const at = (days: number) => new Date(origin + days * day).toISOString()
const now = new Date(at(10))
function word(lemma: string): Word {
  return { id: lemma, lemma, meaningZh: '测试', definition: '', exampleText: '', exampleTranslation: '', phonetic: '', tags: [], contentSource: 'user', createdAt: at(0), updatedAt: at(0), archivedAt: null }
}
function card(wordId: string, cardType: CardType): StudyCard {
  return { id: `${wordId}:${cardType}`, wordId, cardType, fsrsState: {}, stage: 'review', dueAt: at(24), lastReviewAt: at(3), reviewCount: 3, createdAt: at(0), updatedAt: at(3), version: 3 }
}
function event(card: StudyCard, days: number, rating: ReviewEvent['rating'] = 3): ReviewEvent {
  return { id: `${card.id}:${days}`, cardId: card.id, reviewedAt: at(days), createdAt: at(days), mode: card.cardType, isCorrect: card.cardType === 'recognition' ? null : rating !== 1,
    rating, answerText: card.cardType === 'recognition' ? null : card.wordId, responseMs: 1000, schedulerVersion: 'test', schedulerLog: {} }
}
function mastered(lemma = 'dedicate'): Snapshot {
  const cards = cardTypes.map(type => card(lemma, type))
  return { words: [word(lemma)], cards, events: cards.flatMap(card => [event(card, 1), event(card, 2), event(card, 3)]) }
}
function relate(value: Word, target: string, relation: 'base' | 'derived' = 'base') {
  value.enrichment ??= { lemma: value.lemma, entryId: value.lemma, sources: {} }
  value.enrichment.wordForms ??= []
  value.enrichment.wordForms.push({ lemma: target, relation, label: '', partOfSpeech: '', source: { name: 'dictionary', url: 'https://example.test' } })
}

describe('distinct learned vocabulary and stable recall', () => {
  it('does not equate collecting words or creating cards with learning', () => {
    expect(vocabularyStats({ words: [], cards: [], events: [] }, now)).toMatchObject({ learned: 0, mastered: 0, familyCount: 0 })
    const data = mastered()
    data.cards = data.cards.map(card => ({ ...card, stage: 'new', reviewCount: 0, lastReviewAt: null }))
    data.events = []
    expect(vocabularyStats(data, now)).toMatchObject({ learned: 0, mastered: 0, familyCount: 1 })
  })
  it('counts a reviewed word once across modes, repeats and event retries, even for failed learning', () => {
    const data = mastered()
    data.events.push(...structuredClone(data.events))
    expect(vocabularyStats(data, now)).toMatchObject({ learned: 1, mastered: 1, byAbility: { recognition: 1, spelling: 1, listening: 1 } })
    data.events = [event(data.cards[0]!, 3, 1)]
    expect(vocabularyStats(data, now)).toMatchObject({ learned: 1, mastered: 0 })
  })
  it('keeps archived vocabulary and excludes permanently deleted words and orphan histories', () => {
    const data = mastered()
    data.words[0]!.archivedAt = at(4)
    expect(vocabularyStats(data, now)).toMatchObject({ learned: 1, mastered: 1 })
    data.words = []
    expect(vocabularyStats(data, now)).toMatchObject({ learned: 0, mastered: 0, familyCount: 0 })
  })
  it('requires meaning and spelling independently while listening remains optional', () => {
    const data = mastered()
    data.cards = data.cards.filter(card => card.cardType !== 'listening')
    expect(vocabularyStats(data, now)).toMatchObject({ mastered: 1, byAbility: { recognition: 1, spelling: 1, listening: 0 } })
    data.cards = data.cards.filter(card => card.cardType !== 'spelling')
    expect(vocabularyStats(data, now)).toMatchObject({ mastered: 0, byAbility: { recognition: 1, spelling: 0, listening: 0 } })
    data.cards = []
    expect(vocabularyStats(data, now).mastered).toBe(0)
  })
  it('keeps listening failures independent from combined meaning and spelling mastery', () => {
    const data = mastered()
    for (const card of data.cards.filter(card => card.cardType === 'listening')) {
      data.events.push(event(card, 4, 1))
      Object.assign(card, { stage: 'relearning', lastReviewAt: at(4), dueAt: at(4.01) })
    }
    expect(vocabularyStats(data, now)).toMatchObject({ mastered: 1, byAbility: { recognition: 1, spelling: 1, listening: 0 } })
  })
  it('rejects one Easy or repeated same-day Easy ratings despite a long scheduled interval', () => {
    const data = mastered()
    data.events = data.cards.flatMap(card => [event(card, 2.9, 4), event(card, 2.95, 4), event(card, 3, 4)])
    expect(vocabularyStats(data, now).mastered).toBe(0)
    data.events = data.cards.map(card => event(card, 3, 4))
    expect(vocabularyStats(data, now).mastered).toBe(0)
  })
  it('uses elapsed UTC time rather than calendar boundaries for spaced successes', () => {
    const data = mastered()
    data.events = data.cards.flatMap(card => [event(card, 1.9), event(card, 2.1), event(card, 3)])
    expect(vocabularyStats(data, now).mastered).toBe(0)
    data.events = data.cards.flatMap(card => [event(card, 1), event(card, 2), event(card, 3)])
    expect(vocabularyStats(data, now).mastered).toBe(1)
  })
  it.each([1, 2] as const)('resets on rating %s and requires three new spaced successes to recover', rating => {
    const data = mastered()
    data.events.push(...data.cards.map(card => event(card, 3.5, rating)))
    data.cards.forEach(card => { card.lastReviewAt = at(3.5); card.dueAt = at(24.5) })
    expect(vocabularyStats(data, now).mastered).toBe(0)
    data.events.push(...data.cards.flatMap(card => [event(card, 4), event(card, 5), event(card, 6)]))
    data.cards.forEach(card => { card.lastReviewAt = at(6); card.dueAt = at(27) })
    expect(vocabularyStats(data, now).mastered).toBe(1)
  })
  it('requires objective correctness for spelling and ignores malformed/future events and duplicate IDs', () => {
    const data = mastered()
    const spelling = data.cards.find(card => card.cardType === 'spelling')!
    data.events = data.events.filter(value => value.cardId !== spelling.id)
    const first = event(spelling, 1)
    data.events.push(first, { ...first }, { ...first, reviewedAt: at(2) }, event(spelling, 3), event(spelling, 11), { ...event(spelling, 2), mode: 'listening' }, { ...event(spelling, 2), id: 'invalid', reviewedAt: 'invalid' })
    expect(vocabularyStats(data, now).byAbility.spelling).toBe(0)
    data.events.push(event(spelling, 2))
    expect(vocabularyStats(data, now).byAbility.spelling).toBe(1)
    data.events.find(value => value.cardId === spelling.id && value.reviewedAt === at(3))!.isCorrect = false
    expect(vocabularyStats(data, now).byAbility.spelling).toBe(0)
    expect(vocabularyStats(data, now).mastered).toBe(0)
  })
  it.each(['recognition', 'spelling'] as const)('requires %s to have the current review stage, a 21-day interval and a matching latest event', type => {
    const data = mastered()
    const meaning = data.cards.find(card => card.cardType === type)!
    meaning.dueAt = at(23.999)
    expect(vocabularyStats(data, now).mastered).toBe(0)
    meaning.dueAt = at(24)
    expect(vocabularyStats(data, now).mastered).toBe(1)
    meaning.stage = 'relearning'
    expect(vocabularyStats(data, now).mastered).toBe(0)
    meaning.stage = 'review'
    meaning.lastReviewAt = at(4)
    expect(vocabularyStats(data, now).mastered).toBe(0)
    meaning.dueAt = 'invalid'
    expect(vocabularyStats(data, now).mastered).toBe(0)
  })
  it('counts legacy review totals as learned but never invents mastery without spaced event evidence', () => {
    const data = mastered()
    data.events = []
    expect(vocabularyStats(data, now)).toMatchObject({ learned: 1, mastered: 0 })
  })
})

describe('families from stored explicit dictionary relationships', () => {
  it('groups dedicate, dedicated and dedication while preserving each word’s mastery', () => {
    const data = mastered()
    data.words.push(word('dedicated'), word('dedication'))
    relate(data.words[0]!, 'dedicated', 'derived')
    relate(data.words[0]!, 'dedication', 'derived')
    const result = vocabularyStats(data, now)
    expect(result).toMatchObject({ familyCount: 1, learned: 1, mastered: 1 })
    expect(result.families[0]!.members.map(member => [member.word.lemma, member.mastered])).toEqual([['dedicate', true], ['dedicated', false], ['dedication', false]])
  })
  it('uses an unsaved common base, handles transitive/cyclic links and never counts unsaved relatives as learned', () => {
    const data: Snapshot = { words: [word('dedicated'), word('dedication'), word('game')], cards: [], events: [] }
    relate(data.words[0]!, 'dedicate')
    relate(data.words[1]!, 'dedicate')
    relate(data.words[1]!, 'dedicated')
    expect(vocabularyStats(data, now)).toMatchObject({ familyCount: 2, learned: 0, mastered: 0 })
    expect(vocabularyStats(data, now).families[0]!.members).toHaveLength(2)
  })
  it('keeps unlinked lookalikes separate, ignores stale lookup metadata and does not mutate snapshots', () => {
    const data: Snapshot = { words: [word('dedicate'), word('dedicated'), word('dedication')], cards: [], events: [] }
    relate(data.words[0]!, 'dedicated')
    data.words[0]!.enrichment!.lemma = 'another'
    const original = structuredClone(data)
    expect(vocabularyStats(data, now).familyCount).toBe(3)
    expect(data).toEqual(original)
    expect(vocabularyStats({ ...data, words: [...data.words].reverse() }, now).families).toEqual(vocabularyStats(data, now).families)
  })
})
