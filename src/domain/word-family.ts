import type { DictionaryWordForm } from './content'
import type { Word } from './models'
import { normalizeLemma } from './learning'

// A reverse `base` link proves a family relationship, but cannot tell us
// whether the other word is an inflection or a separately used derivative.
export type FamilyWordForm = Omit<DictionaryWordForm, 'relation'> & {
  relation: DictionaryWordForm['relation'] | 'related'
}

export function familyFormsFor(word: Word, words: Word[]): FamilyWordForm[] {
  const lemma = normalizeLemma(word.lemma)
  const direct = word.enrichment?.lemma === lemma ? word.enrichment.wordForms ?? [] : []
  const result: FamilyWordForm[] = direct.filter(form => form.lemma !== lemma).map(form => ({ ...form }))
  const known = new Set(result.map(form => form.lemma))
  for (const other of words) {
    if (other.id === word.id || other.lemma === lemma || known.has(other.lemma) || other.enrichment?.lemma !== other.lemma) continue
    const link = other.enrichment.wordForms?.find(form => form.lemma === lemma)
    if (!link) continue
    result.push({ lemma: other.lemma, relation: link.relation === 'base' ? 'related' : 'base',
      partOfSpeech: other.partOfSpeech ?? other.senses?.[0]?.partOfSpeech ?? '', label: '', source: link.source })
    known.add(other.lemma)
  }
  return result
}
