import { mwProducts, type DictionaryWordForm, type HeadwordSuggestion, type LookupEntry, type MerriamWebsterProduct, type SourceCredit } from '../../src/domain/content.ts'
import { array, object, text } from '../http.ts'

// Convert the documented display tokens to plain text. Never render upstream HTML.
export function mwPlainText(value: unknown): string {
  return text(value)
    .replace(/^\{bc\}\s*/, '').replace(/\{bc\}/g, ': ')
    .replace(/\{dx\}[\s\S]*?\{\/dx\}/g, '')
    .replace(/\{(?:d_link|a_link|i_link|sx|dxt|et_link)\|([^|}]*)(?:\|[^}]*)?\}/g, '$1')
    .replace(/\{ldquo\}/g, '“').replace(/\{rdquo\}/g, '”')
    .replace(/\{[^}]*\}/g, '').replace(/\s+/g, ' ').trim()
}

function senses(value: unknown): Record<string, unknown>[] {
  const result: Record<string, unknown>[] = []
  function visit(node: unknown) {
    if (!Array.isArray(node)) return
    if (node[0] === 'sense') {
      const sense = object(node[1])
      result.push(sense)
      const divided = object(sense.sdsense)
      if (divided.dt) result.push(divided)
    } else if (node[0] === 'bs') visit(['sense', object(node[1]).sense])
    else for (const child of node) visit(child)
  }
  visit(value)
  return result
}

function mwCredit(lemma: string, product: MerriamWebsterProduct): SourceCredit {
  return { name: `Merriam-Webster ${mwProducts[product].label}`, exportable: false,
    url: product === 'collegiate' ? `https://www.merriam-webster.com/dictionary/${encodeURIComponent(lemma)}` : `https://dictionaryapi.com/products/api-${product === 'learners' ? 'learners' : 'intermediate'}-dictionary` }
}

function formText(value: unknown): string {
  const result = mwPlainText(value).replaceAll('*', '').toLowerCase()
  return result.length <= 100 && /^[a-z][a-z '\-’.]*$/.test(result) ? result : ''
}

// `stems` is a search index, not a list of typed family relationships.
// Only fully spelled-out `if` and `ure` fields identify usable words.
export function parseMwWordForms(value: unknown, lemma: string, product: MerriamWebsterProduct): DictionaryWordForm[] {
  const result: DictionaryWordForm[] = []
  const seen = new Set<string>()
  function add(form: DictionaryWordForm) {
    const key = `${form.relation}:${form.lemma}:${form.partOfSpeech}`
    if (form.lemma && form.lemma !== lemma && !seen.has(key) && result.length < 40) { seen.add(key); result.push(form) }
  }
  for (const entry of array(value).map(object)) {
    const headword = formText(object(entry.hwi).hw) || formText(text(object(entry.meta).id).replace(/:\d+$/, ''))
    if (!headword) continue
    const inflections = [...array(entry.ins), ...array(entry.def).flatMap(def => senses(object(def).sseq)).flatMap(sense => array(sense.ins))].map(object)
    const derived = array(entry.uros).map(object)
    const matches = headword === lemma || inflections.some(form => formText(form.if) === lemma) || derived.some(form => formText(form.ure) === lemma || array(form.ins).map(object).some(inflection => formText(inflection.if) === lemma))
    if (!matches) continue
    const source = mwCredit(headword, product)
    if (headword !== lemma) add({ lemma: headword, relation: 'base', label: '', partOfSpeech: text(entry.fl).slice(0, 80), source })
    if (headword === lemma || inflections.some(form => formText(form.if) === lemma)) for (const form of inflections) add({ lemma: formText(form.if), relation: 'inflection', label: mwPlainText(form.il).slice(0, 120), partOfSpeech: text(entry.fl).slice(0, 80), source })
    for (const form of derived) {
      const word = formText(form.ure)
      if (!word) continue
      add({ lemma: word, relation: 'derived', label: '', partOfSpeech: text(form.fl).slice(0, 80), source })
      if (word === lemma) for (const inflection of array(form.ins).map(object)) add({ lemma: formText(inflection.if), relation: 'inflection', label: mwPlainText(inflection.il).slice(0, 120), partOfSpeech: text(form.fl).slice(0, 80), source })
    }
  }
  return result
}

export function parseMwHeadwords(value: unknown, lemma: string, product: MerriamWebsterProduct): HeadwordSuggestion[] {
  const knownHeads = new Set(parseMwWordForms(value, lemma, product).filter(form => form.relation === 'base').map(form => form.lemma))
  const derivativeHeads = new Set(array(value).map(object)
    .filter(entry => array(entry.uros).map(object).some(form => formText(form.ure) === lemma))
    .map(entry => formText(object(entry.hwi).hw) || formText(text(object(entry.meta).id).replace(/:\d+$/, ''))))
  const result = new Map<string, HeadwordSuggestion>()
  for (const raw of array(value)) {
    const entry = object(raw)
    const headword = typeof raw === 'string' ? formText(raw) : formText(object(entry.hwi).hw) || formText(text(object(entry.meta).id).replace(/:\d+$/, ''))
    if (!headword || headword === lemma || result.has(headword)) continue
    // An exact derivative (e.g. commuter under commute) is a word to learn
    // in its own right. Keep its family link without suggesting replacement.
    if (derivativeHeads.has(headword)) continue
    // `stems` can locate the containing headword, but cannot establish a typed
    // grammatical relation. Offer a new lookup, never borrow its pronunciation.
    if (typeof raw !== 'string' && !knownHeads.has(headword) && !array(object(entry.meta).stems).some(stem => formText(stem) === lemma)) continue
    result.set(headword, { lemma: headword, source: mwCredit(headword, product) })
    if (result.size === 6) break
  }
  return [...result.values()]
}

export function parseMwContent(value: unknown, lemma: string, product: MerriamWebsterProduct): LookupEntry[] {
  const result: LookupEntry[] = []
  for (const entry of array(value).map(object)) {
    const headword = text(object(entry.hwi).hw).replaceAll('*', '').toLowerCase()
    const entryId = text(object(entry.meta).id)
    if (headword !== lemma && entryId.replace(/:\d+$/, '').toLowerCase() !== lemma) continue
    const credit = mwCredit(lemma, product)
    const candidates = array(entry.def).flatMap(def => senses(object(def).sseq)).map((sense, index) => {
      const dt = array(sense.dt).map(array)
      const definition = dt.filter(item => item[0] === 'text').map(item => mwPlainText(item[1])).filter(Boolean).join(' ').slice(0, 1000)
      // Only the illustration attached to this exact sense is eligible.
      const exampleText = dt.filter(item => item[0] === 'vis').flatMap(item => array(item[1])).map(item => mwPlainText(object(item).t)).find(Boolean)?.slice(0, 1000) ?? ''
      return { definition, exampleText, index }
    }).filter(sense => sense.definition)
    if (!candidates.length) {
      for (const [index, raw] of array(entry.shortdef).entries()) {
        const definition = mwPlainText(raw).slice(0, 1000)
        if (definition) candidates.push({ definition, exampleText: '', index })
      }
    }
    for (const sense of candidates) {
      const id = `mw-content:${product}:${entryId}:${sense.index}`
      result.push({
        id, lemma, partOfSpeech: text(entry.fl), meaningZh: '', phonetic: '', exampleTranslation: '', definition: sense.definition, exampleText: sense.exampleText,
        enrichment: { lemma, entryId: id, sources: { definition: credit, ...(sense.exampleText ? { exampleText: credit } : {}) } },
      })
    }
  }
  // Prefer a complete sense, retaining sense/example pairing and limiting excerpts.
  return result.slice(0, 6).sort((a, b) => Number(Boolean(b.exampleText)) - Number(Boolean(a.exampleText)))
}
