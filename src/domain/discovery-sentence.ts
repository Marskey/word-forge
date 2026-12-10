import type { LookupResult, SourceCredit } from './content'
import type { Word } from './models'
import { normalizeLemma } from './learning'
import { examplesFor, groupSenses, senseFromEntry, sensesFor, withPrimarySense } from './senses'

export interface SentencePart { text: string; lookup: string | null; target: boolean }
export interface DiscoverySentence { text: string; translation: string; source?: SourceCredit; parts: SentencePart[] }

const canonical = (value: string) => normalizeLemma(value).replace(/[’‘]/g, "'")
const wordPattern = /(?:\p{Script=Latin}\.){2,}|\p{Script=Latin}[\p{Script=Latin}\p{M}]*(?:['’‘-][\p{Script=Latin}\p{M}]+)*/gu
// Compile the Unicode boundary classes once, rather than for every word/form.
const beforeTarget = /[\p{Script=Latin}\p{M}\p{N}_'’‘-]$/u
const afterTarget = /^[\p{Script=Latin}\p{M}\p{N}_'’‘-]/u

export function sentenceParts(text: string, lemma: string, forms: string[] = []): SentencePart[] {
  const matches = [...text.matchAll(wordPattern)]
  const targetRanges: { start: number; end: number }[] = []
  for (const form of [lemma, ...forms]) {
    const escaped = form.trim().split(/\s+/).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[’‘']/g, "['’‘]")).join('\\s+')
    if (!escaped) continue
    const pattern = new RegExp(escaped, 'giu')
    for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
      const start = match.index, end = start + match[0].length
      if (beforeTarget.test(text.slice(0, start)) || afterTarget.test(text.slice(end))) {
        // A rejected substring may overlap a valid phrase ("every very very").
        pattern.lastIndex = start + (text.codePointAt(start)! > 0xffff ? 2 : 1)
        continue
      }
      targetRanges.push({ start, end })
    }
  }
  const result: SentencePart[] = []
  let offset = 0
  for (const match of matches) {
    const start = match.index, end = start + match[0].length
    if (start > offset) result.push({ text: text.slice(offset, start), lookup: null, target: false })
    const target = targetRanges.some(range => start >= range.start && end <= range.end)
    result.push({ text: match[0], lookup: target ? canonical(lemma) : canonical(match[0]), target })
    offset = end
  }
  if (offset < text.length) result.push({ text: text.slice(offset), lookup: null, target: false })
  return result
}

export function discoverySentence(word: Word): DiscoverySentence | undefined {
  const grouped = groupSenses(sensesFor(word))
  const forms = word.enrichment?.wordForms?.filter(form => form.relation === 'inflection').map(form => form.lemma) ?? []
  for (const { sense } of [...grouped.visible, ...grouped.other]) {
    for (const example of examplesFor(sense)) {
      const text = example.text.trim()
      const parts = sentenceParts(text, word.lemma, forms)
      if (parts.some(part => part.target)) return { text, parts, translation: example.translation, source: example.source }
    }
  }
}

export function wordFromLookup(lemma: string, result: LookupResult): Word | undefined {
  const normalized = normalizeLemma(lemma)
  const entries = result.entries.filter(entry => normalizeLemma(entry.lemma) === normalized)
  const entry = entries[0]
  if (!entry) return
  const now = new Date().toISOString()
  return withPrimarySense({ ...entry, lemma: normalized, id: `lookup:${normalized}`, tags: [], contentSource: 'dictionary' as const,
    senses: entries.map(senseFromEntry), createdAt: now, updatedAt: now, archivedAt: null,
    enrichment: { ...entry.enrichment, ...(result.frequency ? { frequency: result.frequency } : {}), ...(result.wordForms ? { wordForms: result.wordForms } : {}) } })
}
