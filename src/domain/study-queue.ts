import type { CardType, Snapshot, StudyCard } from './models'
import { studyCards } from './learning'

export const siblingSpacingMinutes = 10

export function isLearningCard(card: StudyCard): boolean {
  return card.stage === 'learning' || card.stage === 'relearning'
}

function compareDuePriority(a: StudyCard, b: StudyCard): number {
  return Number(isLearningCard(b)) - Number(isLearningCard(a)) || Date.parse(a.dueAt) - Date.parse(b.dueAt)
}

function compareStudyCards(a: StudyCard, b: StudyCard): number {
  const priority: Record<CardType, number> = { spelling: 0, listening: 1, recognition: 2 }
  return compareDuePriority(a, b)
    || priority[a.cardType] - priority[b.cardType] || a.wordId.localeCompare(b.wordId) || a.id.localeCompare(b.id)
}

export interface StudyGroup {
  card: StudyCard
  recognition?: StudyCard
}

function priorityCard({ card, recognition }: StudyGroup) {
  return recognition && compareStudyCards(recognition, card) < 0 ? recognition : card
}

export function compareStudyGroups(a: StudyGroup, b: StudyGroup): number {
  return compareStudyCards(priorityCard(a), priorityCard(b))
}

function mixedGroups(candidates: StudyCard[], now: Date): StudyGroup[] {
  // A card due before yesterday has waited at least two local calendar days.
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  const startOfYesterday = yesterday.setHours(0, 0, 0, 0)
  const byWord = new Map<string, StudyCard[]>()
  for (const card of candidates) {
    const siblings = byWord.get(card.wordId)
    if (siblings) siblings.push(card)
    else byWord.set(card.wordId, [card])
  }
  return Array.from(byWord.values(), siblings => {
    const oldest = siblings.reduce((a, b) => Date.parse(a.dueAt) <= Date.parse(b.dueAt) ? a : b)
    const first = Date.parse(oldest.dueAt) < startOfYesterday ? oldest : siblings[0]!
    const listening = siblings.find(card => card.cardType === 'listening')
    const recognition = siblings.find(card => card.cardType === 'recognition')
    // Either half can win the slot for the pair, including by overdue age.
    if (listening && recognition) {
      const pair = { card: listening, recognition }
      if (first.cardType !== 'spelling' || compareDuePriority(first, priorityCard(pair)) === 0) return pair
    }
    return { card: first }
  }).sort(compareStudyGroups)
}

export function buildStudyQueue(snapshot: Snapshot, now: Date, mode: CardType | 'all' = 'all') {
  const eligible = studyCards(snapshot, mode === 'all' ? undefined : mode)
  const nowMs = now.getTime()
  const today = new Date(now).setHours(0, 0, 0, 0)
  const tomorrow = new Date(now).setHours(24, 0, 0, 0)
  const recent = new Map<string, number>()
  for (const card of snapshot.cards) {
    const reviewed = Date.parse(card.lastReviewAt ?? '')
    if (Number.isFinite(reviewed) && reviewed <= nowMs && reviewed > (recent.get(card.wordId) ?? -Infinity)) recent.set(card.wordId, reviewed)
  }
  let coolingCount = 0
  let nextAvailable = Infinity
  let dueCount = 0
  const candidates = eligible.filter(card => {
    const dueAt = Date.parse(card.dueAt)
    if (dueAt <= nowMs) dueCount++
    const latest = recent.get(card.wordId)
    const reviewed = Date.parse(card.lastReviewAt ?? '')
    // Either half of a completed pair can have its own short FSRS step.
    const shortStep = isLearningCard(card) && dueAt <= reviewed + siblingSpacingMinutes * 60000
    const sibling = mode === 'all' && latest !== undefined && reviewed !== latest && !shortStep
    // A saved grade in any mode retires this word from new mixed rounds
    // for the local day. Keep sibling spacing across midnight.
    const nextDay = mode === 'all' && latest !== undefined && latest >= today ? tomorrow : -Infinity
    const unlock = Math.max(nextDay, sibling ? latest + siblingSpacingMinutes * 60000 : -Infinity)
    const availableAt = Math.max(dueAt, unlock)
    if (availableAt > nowMs) {
      if (dueAt <= nowMs && unlock > nowMs) coolingCount++
      nextAvailable = Math.min(nextAvailable, availableAt)
      return false
    }
    return Number.isFinite(availableAt)
  }).sort(compareStudyCards)
  const groups: StudyGroup[] = mode === 'all' ? mixedGroups(candidates, now) : candidates.map(card => ({ card }))
  const cards = groups.flatMap(({ card, recognition }) => recognition ? [card, recognition] : [card])
  return { groups, cards, deferredCount: dueCount - cards.length, coolingCount, nextAvailableAt: Number.isFinite(nextAvailable) ? new Date(nextAvailable).toISOString() : null }
}
