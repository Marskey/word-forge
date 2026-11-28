import type { CardType, ReviewEvent, Snapshot, StudyCard, WordDraft } from './models'
import type { WordEnrichment } from './content'
import { validateSenses } from './senses'
import { validateWordForms } from './word-forms'
import { validateWordFrequency } from './word-frequency'

export function normalizeLemma(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ')
}

export function isSpellingCorrect(answer: string, lemma: string): boolean {
  // Internal spaces, accents and punctuation must match exactly.
  return answer.trim().toLowerCase() === lemma.trim().toLowerCase()
}

export function validateWord(draft: WordDraft): WordDraft {
  const lemma = normalizeLemma(draft.lemma)
  if (!lemma || lemma.length > 100 || !/^[a-z][a-z '\-’.]*$/.test(lemma)) {
    throw new Error('请输入英文单词或短语（最多 100 个字符）。')
  }
  if (!draft.meaningZh.trim()) throw new Error('请填写中文核心释义。')
  if (draft.meaningZh.length > 500 || draft.definition.length > 1000 || draft.exampleText.length > 2000 || draft.exampleTranslation.length > 2000 || draft.phonetic.length > 200) {
    throw new Error('内容过长，请保留简短释义和例句。')
  }
  const tags = [...new Set(draft.tags.map(t => t.trim().toLowerCase()).filter(Boolean))]
  if (tags.length > 10 || tags.some(t => t.length > 30)) throw new Error('最多添加 10 个标签，每个不超过 30 个字符。')
  // Vue nested refs are proxies, which IndexedDB cannot structured-clone.
  // This JSON-only metadata boundary also detaches stored attribution from UI edits.
  const enrichment = draft.enrichment ? JSON.parse(JSON.stringify(draft.enrichment)) as WordEnrichment : undefined
  if (enrichment && enrichment.lemma !== lemma) throw new Error('词典结果对应的单词已改变，请重新查询。')
  if (enrichment?.wordForms !== undefined) enrichment.wordForms = validateWordForms(enrichment.wordForms)
  if (enrichment?.frequency !== undefined) enrichment.frequency = validateWordFrequency(enrichment.frequency)
  const senses = draft.senses ? validateSenses(draft.senses) : undefined
  return { ...draft, lemma, meaningZh: draft.meaningZh.trim(), definition: draft.definition.trim(), exampleText: draft.exampleText.trim(), exampleTranslation: draft.exampleTranslation.trim(), phonetic: draft.phonetic.trim(), tags, ...(enrichment ? { enrichment } : {}), ...(senses ? { senses } : {}) }
}

export function studyCards(snapshot: Snapshot, type?: CardType): StudyCard[] {
  const active = new Map(snapshot.words.filter(w => !w.archivedAt).map(w => [w.id, w]))
  return snapshot.cards
    .filter(c => {
      const word = active.get(c.wordId)
      const hasMeaning = word && (word.meaningZh.trim() || word.definition.trim() || word.senses?.some(sense => sense.meaningZh.trim() || sense.definition.trim()))
      return word && (c.cardType === 'listening' || hasMeaning) && (!type || c.cardType === type)
    })
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt) || a.id.localeCompare(b.id))
}

export function dueCards(snapshot: Snapshot, now: Date, type?: CardType): StudyCard[] {
  return studyCards(snapshot, type).filter(card => Date.parse(card.dueAt) <= now.getTime())
}

export function localDay(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function studyStats(snapshot: Snapshot, now: Date) {
  const today = localDay(now)
  const events: ReviewEvent[] = []
  const days = new Set<string>()
  for (const event of snapshot.events) {
    const day = localDay(new Date(event.reviewedAt))
    if (day <= today) days.add(day)
    if (day === today) events.push(event)
  }
  let streak = 0
  const cursor = new Date(now)
  if (!days.has(today)) cursor.setDate(cursor.getDate() - 1)
  while (days.has(localDay(cursor))) {
    streak++
    cursor.setDate(cursor.getDate() - 1)
  }
  const objective = events.filter(e => e.isCorrect !== null)
  return {
    due: dueCards(snapshot, now).length,
    added: snapshot.words.filter(w => localDay(new Date(w.createdAt)) === today).length,
    completed: events.length,
    streak,
    totalStudyDays: days.size,
    accuracy: objective.length ? Math.round(objective.filter(e => e.isCorrect).length / objective.length * 100) : null,
  }
}

export function recentDays(events: ReviewEvent[], now: Date) {
  return Array.from({ length: 7 }, (_, i) => {
    const day = new Date(now)
    day.setDate(day.getDate() - 6 + i)
    const key = localDay(day)
    return { key, label: ['日', '一', '二', '三', '四', '五', '六'][day.getDay()], count: events.filter(e => localDay(new Date(e.reviewedAt)) === key).length }
  })
}
