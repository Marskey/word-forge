import { DefaultScheduler, State, type DefaultSchedulerCard } from 'ts-fsrs'
import type { CardStage, Rating, SchedulerState } from '../domain/models'

export const schedulerVersion = 'ts-fsrs@6.0.0/FSRS-7/retention-0.9/steps-1m-10m/v1'
let instance: ReturnType<typeof DefaultScheduler> | undefined

export function schedulerReady() {
  instance ??= DefaultScheduler({ version: 'FSRS-7', desiredRetention: 0.9, enableFuzz: false, learningSteps: ['1m', '10m'], relearningSteps: ['10m'] })
  return instance
}

function serialize(value: object): SchedulerState {
  return JSON.parse(JSON.stringify(value)) as SchedulerState
}

function hydrate(value: SchedulerState): DefaultSchedulerCard {
  // The only type boundary for the library's version-specific JSON state.
  return { ...value, dueAt: new Date(String(value.dueAt)), lastReviewAt: value.lastReviewAt ? new Date(String(value.lastReviewAt)) : null } as DefaultSchedulerCard
}

function stage(state: State): CardStage {
  switch (state) {
    case State.New: return 'new'
    case State.Learning: return 'learning'
    case State.Review: return 'review'
    case State.Relearning: return 'relearning'
  }
}

export async function createSchedule(now: Date) {
  const scheduler = await schedulerReady()
  return serialize(scheduler.newCard({ now }))
}

export async function schedulerAdapter() {
  const scheduler = await schedulerReady()
  return {
    review(state: SchedulerState, rating: Rating, now: Date) {
      const result = scheduler.review({ card: hydrate(state), grade: rating, now })
      return {
        fsrsState: serialize(result.card),
        dueAt: result.card.dueAt.toISOString(),
        stage: stage(result.card.state),
        log: serialize(result.revlog),
      }
    },
    preview(state: SchedulerState, now: Date) {
      return Array.from(scheduler.preview({ card: hydrate(state), now }), item => ({ rating: item.grade as Rating, dueAt: item.card.dueAt.toISOString() }))
    },
  }
}
