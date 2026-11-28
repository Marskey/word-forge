import { cardTypes, type CardType, type ReviewEvent, type Snapshot, type StudyCard, type Word } from './models'
import { normalizeLemma } from './learning'

const dayMs = 86400000
export const masteryPolicy = { successes: 3, spacingDays: 1, intervalDays: 21, required: ['recognition', 'spelling'] as const }

export interface VocabularyProgress {
  word: Word
  learned: boolean
  mastered: boolean
  abilities: Record<CardType, boolean>
}
export interface VocabularyFamily {
  key: string
  members: VocabularyProgress[]
  learned: number
  mastered: number
}

function masteredCard(card: StudyCard, events: ReviewEvent[], now: number): boolean {
  const lastReview = Date.parse(card.lastReviewAt ?? '')
  if (card.stage !== 'review' || !Number.isFinite(lastReview) || lastReview > now ||
    Date.parse(card.dueAt) - lastReview < masteryPolicy.intervalDays * dayMs || !Number.isFinite(Date.parse(card.dueAt))) return false
  let successes = 0
  let previousSuccess: number | undefined
  for (const event of events) {
    const time = Date.parse(event.reviewedAt)
    const correct = card.cardType === 'recognition' ? event.isCorrect === null : event.isCorrect === true
    if (!correct || event.rating < 3) { successes = 0; previousSuccess = undefined; continue }
    // Rapid repeats cannot increase the spaced-success count. Any intervening
    // failure still resets it, including a same-day spelling failure.
    if (previousSuccess === undefined || time - previousSuccess >= masteryPolicy.spacingDays * dayMs) {
      successes++
      previousSuccess = time
    }
  }
  // The event trail must describe the current schedule, not an older success.
  const latest = events.at(-1)
  return successes >= masteryPolicy.successes && latest !== undefined && Date.parse(latest.reviewedAt) === lastReview
}

export function vocabularyStats(snapshot: Snapshot, now: Date) {
  const nowMs = now.getTime()
  const cardsById = new Map(snapshot.cards.map(card => [card.id, card]))
  const eventsByCard = new Map<string, ReviewEvent[]>()
  const seen = new Set<string>()
  for (const event of snapshot.events) {
    const card = cardsById.get(event.cardId)
    const time = Date.parse(event.reviewedAt)
    if (seen.has(event.id) || !card || event.mode !== card.cardType || !Number.isFinite(time) || time > nowMs) continue
    seen.add(event.id)
    const events = eventsByCard.get(card.id) ?? []
    events.push(event)
    eventsByCard.set(card.id, events)
  }
  for (const events of eventsByCard.values()) events.sort((a, b) => Date.parse(a.reviewedAt) - Date.parse(b.reviewedAt) || a.id.localeCompare(b.id))
  const cardsByWord = new Map<string, StudyCard[]>()
  for (const card of snapshot.cards) {
    const cards = cardsByWord.get(card.wordId) ?? []
    cards.push(card)
    cardsByWord.set(card.wordId, cards)
  }
  const words: VocabularyProgress[] = snapshot.words.map(word => {
    const cards = cardsByWord.get(word.id) ?? []
    const abilities = Object.fromEntries(cardTypes.map(type => [type, cards.some(card => card.cardType === type && masteredCard(card, eventsByCard.get(card.id) ?? [], nowMs))])) as Record<CardType, boolean>
    return { word, learned: cards.some(card => card.reviewCount > 0 || (eventsByCard.get(card.id)?.length ?? 0) > 0),
      mastered: masteryPolicy.required.every(type => abilities[type]), abilities }
  })

  // Include unsaved base forms as graph nodes: dedicated and dedication can
  // share the known base dedicate even when dedicate has not been collected.
  const parent = new Map<string, string>()
  function root(lemma: string): string {
    const value = normalizeLemma(lemma)
    if (!parent.has(value)) parent.set(value, value)
    let result = value
    while (parent.get(result) !== result) result = parent.get(result)!
    let cursor = value
    while (cursor !== result) {
      const next = parent.get(cursor)!
      parent.set(cursor, result)
      cursor = next
    }
    return result
  }
  function join(left: string, right: string) {
    const a = root(left), b = root(right)
    if (a !== b) parent.set(a > b ? a : b, a > b ? b : a)
  }
  for (const { word } of words) {
    root(word.lemma)
    if (word.enrichment?.lemma !== normalizeLemma(word.lemma)) continue
    for (const form of word.enrichment.wordForms ?? []) if (['base', 'inflection', 'derived'].includes(form.relation)) join(word.lemma, form.lemma)
  }
  const groups = new Map<string, VocabularyProgress[]>()
  for (const progress of words) {
    const key = root(progress.word.lemma)
    const members = groups.get(key) ?? []
    members.push(progress)
    groups.set(key, members)
  }
  const families: VocabularyFamily[] = [...groups].map(([key, members]) => ({ key,
    members: members.sort((a, b) => a.word.lemma.localeCompare(b.word.lemma)),
    learned: members.filter(member => member.learned).length, mastered: members.filter(member => member.mastered).length,
  })).sort((a, b) => a.key.localeCompare(b.key))
  const masteredWords = words.filter(progress => progress.mastered).map(progress => progress.word)
    .sort((a, b) => a.lemma.localeCompare(b.lemma))
  return { learned: words.filter(word => word.learned).length, mastered: masteredWords.length, masteredWords,
    familyCount: families.length, families,
    byAbility: Object.fromEntries(cardTypes.map(type => [type, words.filter(word => word.abilities[type]).length])) as Record<CardType, number> }
}
