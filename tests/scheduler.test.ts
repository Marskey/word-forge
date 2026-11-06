import { describe, expect, it } from 'vitest'
import { DefaultScheduler } from 'ts-fsrs'
import { createSchedule, schedulerAdapter, schedulerVersion } from '../src/adapters/scheduler'

describe('FSRS adapter against the maintained library', () => {
  const now = new Date('2026-11-05T23:59:00.000Z')
  it('creates serializable state and uses the library’s schedule for all four ratings', async () => {
    const state = await createSchedule(now)
    const adapter = await schedulerAdapter()
    const official = await DefaultScheduler({ version: 'FSRS-7', desiredRetention: 0.9, enableFuzz: false, learningSteps: ['1m', '10m'], relearningSteps: ['10m'] })
    const newCard = official.newCard({ now })
    expect(state).toMatchObject({ stability: 0, stabilityFast: 0, difficulty: 0, dueAt: now.toISOString(), state: 0, reps: 0 })
    expect(schedulerVersion).toContain('FSRS-7')
    for (const rating of [1, 2, 3, 4] as const) {
      const actual = adapter.review(state, rating, now)
      const expected = official.review({ card: newCard, grade: rating, now })
      expect(actual.dueAt).toBe(expected.card.dueAt.toISOString())
      expect(actual.fsrsState.stability).toBe(expected.card.stability)
      expect(actual.log.rating).toBe(rating)
    }
    expect(state.reps).toBe(0)
  })
  it('restores dates from JSON and reviews again across midnight', async () => {
    const adapter = await schedulerAdapter()
    const first = adapter.review(await createSchedule(now), 1, now)
    expect(first.stage).toBe('learning')
    expect(Date.parse(first.dueAt)).toBeGreaterThan(now.getTime())
    const tomorrow = new Date('2026-11-06T23:59:00.000Z')
    expect(Date.parse(first.dueAt)).toBeLessThan(tomorrow.getTime())
    const restored = JSON.parse(JSON.stringify(first.fsrsState))
    const second = adapter.review(restored, 3, tomorrow)
    expect(second.fsrsState.reps).toBe(2)
    expect(Date.parse(second.dueAt)).toBeGreaterThan(tomorrow.getTime())
    expect(second.fsrsState.lastReviewAt).toBe(tomorrow.toISOString())
  })
  it('previews the same intervals that are committed', async () => {
    const adapter = await schedulerAdapter()
    const state = await createSchedule(now)
    const preview = adapter.preview(state, now)
    expect(preview).toHaveLength(4)
    for (const option of preview) expect(adapter.review(state, option.rating, now).dueAt).toBe(option.dueAt)
  })
})
