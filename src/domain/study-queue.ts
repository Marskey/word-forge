import type { CardType, Snapshot } from './models'
import { dueCards } from './learning'

export const siblingSpacingMinutes = 10

export function buildStudyQueue(snapshot: Snapshot, now: Date, mode: CardType | 'all' = 'all') {
  const due = dueCards(snapshot, now, mode === 'all' ? undefined : mode)
  if (mode !== 'all') return { cards: due, deferredCount: 0, coolingCount: 0, nextUnlockAt: null as string | null }
  const nowMs = now.getTime()
  const recent = new Map<string, number>()
  for (const card of snapshot.cards) {
    const reviewed = Date.parse(card.lastReviewAt ?? '')
    if (Number.isFinite(reviewed) && reviewed <= nowMs && reviewed > (recent.get(card.wordId) ?? -Infinity)) recent.set(card.wordId, reviewed)
  }
  let coolingCount = 0
  let nextUnlock = Infinity
  const priority: Record<CardType, number> = { spelling: 0, listening: 1, recognition: 2 }
  const candidates = due.filter(card => {
    const latest = recent.get(card.wordId)
    const unlock = latest === undefined ? 0 : latest + siblingSpacingMinutes * 60000
    // The most recently reviewed card itself remains eligible at its FSRS due
    // time, especially after Again's short learning step. Only siblings wait.
    if (latest !== undefined && nowMs < unlock && Date.parse(card.lastReviewAt ?? '') !== latest) {
      coolingCount++
      nextUnlock = Math.min(nextUnlock, unlock)
      return false
    }
    return true
  }).sort((a, b) => a.dueAt.localeCompare(b.dueAt) || priority[a.cardType] - priority[b.cardType] || a.wordId.localeCompare(b.wordId) || a.id.localeCompare(b.id))
  const seen = new Set<string>()
  const cards = candidates.filter(card => {
    if (seen.has(card.wordId)) return false
    seen.add(card.wordId)
    return true
  })
  return { cards, deferredCount: due.length - cards.length, coolingCount, nextUnlockAt: Number.isFinite(nextUnlock) ? new Date(nextUnlock).toISOString() : null }
}
