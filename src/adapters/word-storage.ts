import type { DictionarySenseRef, SenseField, WordSense } from '../domain/content'
import type { Word, Snapshot } from '../domain/models'
import { senseFromEntry, sensesFor, senseTextFields, withPrimarySense } from '../domain/senses'
import { dictionaryEntries, prepareDictionary } from './dictionary'

// Strip only fields that can be recovered from the same source and sense.
// A manual field can have exactly the same text as a dictionary field.
export function storedWord(word: Word): Word {
  if (!word.enrichment || word.enrichment.dictionarySenses) return word
  const entries = dictionaryEntries(word.lemma)
  const senses = word.senses?.length ? word.senses : [{ ...sensesFor(word)[0]!, id: word.enrichment.entryId }]
  const primary = senses.find(s => s.isPrimary) ?? senses[0]!
  if (senseTextFields.some(field => primary[field] !== word[field])) return word
  const dictionarySenses: DictionarySenseRef[] = []
  const personal: WordSense[] = []
  const sources = { ...word.enrichment.sources }
  const stored = { ...word, senses: personal, enrichment: { ...word.enrichment, sources, dictionarySenses } }
  for (const [index, sense] of senses.entries()) {
    const entry = /^(mw-local|mw-content|wiktionary):/.test(sense.id) ? entries?.get(sense.id) : undefined
    const fields = senseTextFields.filter(field => {
      const credit = sense.sources[field]
      if (credit?.modified || (sense === primary && sources[field]?.modified)) return false
      if (sense.unavailableFields?.includes(field) && !sense[field]) return true
      return !!entry && !!credit && /Merriam-Webster|Wiktionary/.test(credit.name) && credit.name === entry.enrichment.sources[field]?.name &&
        credit.url === entry.enrichment.sources[field]?.url && !!sense[field] && sense[field] === entry[field].trim()
    })
    if (!fields.length) {
      const personalSense = { ...sense }
      delete personalSense.unavailableFields
      personal.push(personalSense)
      continue
    }
    dictionarySenses.push({ id: sense.id, index, partOfSpeech: sense.partOfSpeech, fields, ...(sense.isPrimary ? { isPrimary: true } : {}) })
    const override = { ...sense, sources: { ...sense.sources } }
    delete override.unavailableFields
    delete override.pronunciation
    delete override.sources.phonetic
    for (const field of fields) {
      override[field] = ''
      delete override.sources[field]
      if (sense === primary) {
        stored[field] = ''
        delete sources[field]
      }
    }
    if (override.personalExamples?.length || senseTextFields.some(field => override[field] || override.sources[field])) personal.push(override)
  }
  return dictionarySenses.length ? stored : word
}

// Old records may predate field-level edit tracking. Migrate only verified
// local matches, with no changes to the user's visible text or choices.
export function compactLegacyWord(word: Word) {
  if (!word.senses?.length || word.enrichment?.dictionarySenses || !word.senses.some(s => s.id.startsWith('mw-local:'))) return
  const compact = storedWord(word)
  if (compact === word || !compact.enrichment?.dictionarySenses?.every(ref => ref.id.startsWith('mw-local:'))) return
  const restored = displayWord(compact)
  if (word.senses.every((sense, index) => {
    const next = restored.senses?.[index]
    return next?.id === sense.id && next.partOfSpeech === sense.partOfSpeech &&
      senseTextFields.every(field => next[field] === sense[field])
  })) return compact
}

export function displayWord(word: Word): Word {
  const refs = word.enrichment?.dictionarySenses
  if (!refs || !word.enrichment) return word
  const entries = dictionaryEntries(word.lemma)
  const overrides = new Map(word.senses?.map(s => [s.id, s]))
  const resolved = new Map<number, WordSense>()
  for (const ref of refs) {
    const entry = entries?.get(ref.id)
    const base = entry && senseFromEntry(entry)
    const override = overrides.get(ref.id)
    overrides.delete(ref.id)
    const sense: WordSense = {
      id: ref.id, partOfSpeech: ref.partOfSpeech, meaningZh: '', definition: '', exampleText: '', exampleTranslation: '',
      ...override, sources: { ...override?.sources }, pronunciation: base?.pronunciation,
      ...(ref.isPrimary ? { isPrimary: true } : {}),
    }
    if (base?.sources.phonetic) sense.sources.phonetic = base.sources.phonetic
    const missing: SenseField[] = []
    for (const field of ref.fields) {
      if (base?.[field]) {
        sense[field] = base[field].trim()
        sense.sources[field] = base.sources[field]
      } else missing.push(field)
    }
    // Earlier packs had English examples only. Fill their new translation
    // without replacing a personal translation or a deliberately cleared one.
    if (ref.fields.includes('exampleText') && !sense.exampleTranslation &&
      !sense.sources.exampleTranslation && base?.exampleTranslation) {
      sense.exampleTranslation = base.exampleTranslation
      sense.sources.exampleTranslation = base.sources.exampleTranslation
    }
    if (missing.length) sense.unavailableFields = missing
    resolved.set(ref.index, sense)
  }
  const remaining = overrides.values()
  const senses = Array.from({ length: resolved.size + overrides.size }, (_, index) => resolved.get(index) ?? remaining.next().value!)
  const enrichment = { ...word.enrichment }
  delete enrichment.dictionarySenses
  return withPrimarySense({ ...word, enrichment, senses })
}

export async function displaySnapshot(snapshot: Snapshot, cachedOnly = false): Promise<Snapshot> {
  await prepareDictionary(snapshot.words, cachedOnly)
  return { ...snapshot, words: snapshot.words.map(displayWord) }
}
