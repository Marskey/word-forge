import type { CardType, Snapshot, StudyCard } from './models'
import { studyCards } from './learning'

export const siblingSpacingMinutes = 10

export function isLearningCard(card: StudyCard): boolean {
  return card.stage === 'learning' || card.stage === 'relearning'
}

export function compareStudyCards(a: StudyCard, b: StudyCard): number {
  const priority: Record<CardType, number> = { spelling: 0, listening: 1, recognition: 2 }
  return Number(isLearningCard(b)) - Number(isLearningCard(a)) || Date.parse(a.dueAt) - Date.parse(b.dueAt)
    || priority[a.cardType] - priority[b.cardType] || a.wordId.localeCompare(b.wordId) || a.id.localeCompare(b.id)
}

export function buildStudyQueue(snapshot: Snapshot, now: Date, mode: CardType | 'all' = 'all') {
  const eligible = studyCards(snapshot, mode === 'all' ? undefined : mode)
  const nowMs = now.getTime()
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
    const sibling = mode === 'all' && latest !== undefined && Date.parse(card.lastReviewAt ?? '') !== latest
    const unlock = sibling ? latest + siblingSpacingMinutes * 60000 : -Infinity
    // The most recently reviewed card itself remains eligible at its FSRS due
    // time, especially after Again's short learning step. Only siblings wait.
    const availableAt = Math.max(dueAt, unlock)
    if (availableAt > nowMs) {
      if (dueAt <= nowMs && unlock > nowMs) coolingCount++
      nextAvailable = Math.min(nextAvailable, availableAt)
      return false
    }
    return Number.isFinite(availableAt)
  }).sort(compareStudyCards)
  const seen = new Set<string>()
  const cards = candidates.filter(card => {
    if (mode !== 'all') return true
    if (seen.has(card.wordId)) return false
    seen.add(card.wordId)
    return true
  })
  return { cards, deferredCount: dueCount - cards.length, coolingCount, nextAvailableAt: Number.isFinite(nextAvailable) ? new Date(nextAvailable).toISOString() : null }
}
