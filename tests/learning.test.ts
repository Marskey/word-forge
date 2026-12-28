import { describe, expect, it } from 'vitest'
import { dueCards, isSpellingCorrect, normalizeLemma, recentDays, studyStats, validateWord } from '../src/domain/learning'
import { spellingDiff } from '../src/domain/spelling-diff'
import type { ReviewEvent, Snapshot, WordDraft } from '../src/domain/models'

const draft: WordDraft = { lemma: 'meditate', meaningZh: '冥想；沉思', definition: '', phonetic: '', exampleText: '', exampleTranslation: '', tags: [] }

describe('exact spelling', () => {
  it.each(['meditate', ' MEDITATE ', 'Meditate'])('accepts %s', answer => { expect(isSpellingCorrect(answer, 'meditate')).toBe(true) })
  it.each(['mediatate', 'meditaet', 'meditat', 'medi tate', 'meditate!', '', 'méditate'])('rejects %s', answer => { expect(isSpellingCorrect(answer, 'meditate')).toBe(false) })
  it('normalizes library duplicates without weakening answer checking', () => {
    expect(normalizeLemma('  Game   Server ')).toBe('game server')
    expect(isSpellingCorrect('game  server', 'game server')).toBe(false)
  })
})

describe('spelling feedback', () => {
  it.each([
    ['  MEDIAtate ', 'meditate', { kind: 'extra', answer: 'A', expected: '' }],
    ['medtate', 'meditate', { kind: 'missing', answer: '', expected: 'i' }],
    ['meditate', 'meditated', { kind: 'missing', answer: '', expected: 'd' }],
    ['meditaet', 'meditate', { kind: 'replace', answer: 'et', expected: 'te' }],
    ['medotate', 'meditate', { kind: 'replace', answer: 'o', expected: 'i' }],
    ['game  server', 'game server', { kind: 'extra', answer: ' ', expected: '' }],
  ] as const)('isolates the difference between %s and %s', (answer, lemma, difference) => {
    const parts = spellingDiff(answer, lemma)
    expect(parts.filter(part => part.kind !== 'match')).toEqual([difference])
    expect(parts.map(part => part.answer).join('')).toBe(answer.trim())
    expect(parts.map(part => part.expected).join('')).toBe(lemma)
  })
})

describe('word validation', () => {
  it('normalizes tags and required text', () => { expect(validateWord({ ...draft, lemma: ' MEDITATE ', tags: [' Daily ', 'daily', ''] })).toMatchObject({ lemma: 'meditate', tags: ['daily'] }) })
  it('allows a word without a meaning while it is waiting for completion', () => {
    expect(validateWord({ ...draft, meaningZh: ' ' })).toMatchObject({ lemma: 'meditate', meaningZh: '' })
  })
  it.each(['run into somebody', 'off all the people'])('accepts an English phrase as a lemma: %s', lemma => {
    expect(validateWord({ ...draft, lemma })).toMatchObject({ lemma })
  })
  it('rejects invalid lemma', () => {
    expect(() => validateWord({ ...draft, lemma: '冥想' })).toThrow('英文')
    expect(() => validateWord({ ...draft, lemma: '' })).toThrow('英文')
  })
})

describe('local calendar statistics', () => {
  function event(date: Date, correct: boolean | null = null): ReviewEvent {
    return { id: crypto.randomUUID(), cardId: 'card', reviewedAt: date.toISOString(), createdAt: date.toISOString(), mode: 'recognition', isCorrect: correct, answerText: null, rating: 3, responseMs: 1000, schedulerVersion: 'test', schedulerLog: {} }
  }
  it('counts today by local date and retains a streak before today’s first review', () => {
    const now = new Date(2026, 10, 5, 0, 1)
    const yesterday = new Date(2026, 10, 4, 23, 59)
    const previous = new Date(2026, 10, 3, 23, 59)
    const data: Snapshot = { words: [], cards: [], events: [event(yesterday), event(previous)] }
    expect(studyStats(data, now)).toMatchObject({ completed: 0, streak: 2, totalStudyDays: 2, accuracy: null })
    data.events.push(event(now, true), event(now, false))
    expect(studyStats(data, now)).toMatchObject({ completed: 2, streak: 3, totalStudyDays: 3, accuracy: 50 })
    expect(recentDays(data.events, now).at(-1)?.count).toBe(2)
  })
  it('keeps earlier study days after a streak ends and excludes future days', () => {
    const now = new Date(2026, 10, 5, 12)
    const events = [event(new Date(2026, 10, 1)), event(new Date(2026, 10, 3)), event(new Date(2026, 10, 6))]
    expect(studyStats({ words: [], cards: [], events }, now)).toMatchObject({ streak: 0, totalStudyDays: 2 })
  })
  it('does not mutate the stored card ordering', () => {
    const data: Snapshot = { words: [], cards: [], events: [] }
    expect(dueCards(data, new Date())).toEqual([])
  })
})
