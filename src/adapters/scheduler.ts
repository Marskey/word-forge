import { DefaultScheduler, State, type DefaultSchedulerCard } from 'ts-fsrs'
import type { CardStage, Rating, SchedulerState, StudyCard } from '../domain/models'

// The cloud import RPC identifies the unchanged FSRS-7 state format by its original version.
export const schedulerStateVersion = 'ts-fsrs@6.0.0/FSRS-7/retention-0.9/steps-1m-10m/v1'
const desiredRetention = 0.92
const firstEasyDays = 14
export const schedulerVersion = `ts-fsrs@6.0.0/FSRS-7/retention-${desiredRetention}/steps-1m-10m/first-easy-${firstEasyDays}d/v2`

function createScheduler(maximumInterval?: number) {
  return DefaultScheduler({ version: 'FSRS-7', desiredRetention, maximumInterval, enableFuzz: false, learningSteps: ['1m', '10m'], relearningSteps: ['10m'] })
}

let instance: ReturnType<typeof createScheduler> | undefined
let initial: ReturnType<typeof createScheduler> | undefined

export function schedulerReady() {
  instance ??= createScheduler()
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

export function validateImportedSchedule(card: StudyCard): void {
  const state = card.fsrsState
  if (state.cardId !== card.id || typeof state.dueAt !== 'string' || Date.parse(state.dueAt) !== Date.parse(card.dueAt) ||
    state.lastReviewAt !== card.lastReviewAt || typeof state.state !== 'number' || ![0, 1, 2, 3].includes(state.state) ||
    stage(state.state as State) !== card.stage || state.scheduleStatus !== (card.stage === 'relearning' ? 'learning' : card.stage)) throw new Error('FSRS 状态与卡片不一致。')
  for (const key of ['stability', 'stabilityFast', 'difficulty', 'scheduledDays']) {
    if (typeof state[key] !== 'number' || !Number.isFinite(state[key]) || state[key] < 0) throw new Error('FSRS 调度数值无效。')
  }
  for (const key of ['reps', 'lapses', 'learningStep']) {
    if (typeof state[key] !== 'number' || !Number.isSafeInteger(state[key]) || state[key] < 0) throw new Error('FSRS 复习次数无效。')
  }
  if (state.reps !== card.reviewCount || card.version !== card.reviewCount || Number(state.difficulty) > 10) throw new Error('卡片复习次数不一致。')
}

export async function createSchedule(now: Date) {
  const scheduler = await schedulerReady()
  return serialize(scheduler.newCard({ now }))
}

export async function schedulerAdapter() {
  const scheduler = await schedulerReady()
  // Use FSRS's own cap so dueAt, scheduledDays and previews stay consistent.
  const firstReview = await (initial ??= createScheduler(firstEasyDays))
  const forCard = (state: SchedulerState) => state.state === State.New ? firstReview : scheduler
  return {
    review(state: SchedulerState, rating: Rating, now: Date) {
      const result = forCard(state).review({ card: hydrate(state), grade: rating, now })
      return {
        fsrsState: serialize(result.card),
        dueAt: result.card.dueAt.toISOString(),
        stage: stage(result.card.state),
        log: serialize(result.revlog),
      }
    },
    preview(state: SchedulerState, now: Date) {
      return Array.from(forCard(state).preview({ card: hydrate(state), now }), item => ({ rating: item.grade as Rating, dueAt: item.card.dueAt.toISOString() }))
    },
  }
}
