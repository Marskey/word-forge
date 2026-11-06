import { describe, expect, it } from 'vitest'
import { dueCards, isSpellingCorrect, normalizeLemma, recentDays, studyStats, validateWord } from '../src/domain/learning'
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

describe('word validation', () => {
  it('normalizes tags and required text', () => { expect(validateWord({ ...draft, lemma: ' MEDITATE ', tags: [' Daily ', 'daily', ''] })).toMatchObject({ lemma: 'meditate', tags: ['daily'] }) })
  it('rejects missing meaning and invalid lemma', () => {
    expect(() => validateWord({ ...draft, meaningZh: ' ' })).toThrow('中文')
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
    expect(studyStats(data, now)).toMatchObject({ completed: 0, streak: 2, accuracy: null })
    data.events.push(event(now, true), event(now, false))
    expect(studyStats(data, now)).toMatchObject({ completed: 2, streak: 3, accuracy: 50 })
    expect(recentDays(data.events, now).at(-1)?.count).toBe(2)
  })
  it('ignores a broken streak', () => {
    const now = new Date(2026, 10, 5, 12)
    expect(studyStats({ words: [], cards: [], events: [event(new Date(2026, 10, 2, 12))] }, now).streak).toBe(0)
  })
  it('does not mutate the stored card ordering', () => {
    const data: Snapshot = { words: [], cards: [], events: [] }
    expect(dueCards(data, new Date())).toEqual([])
  })
})
