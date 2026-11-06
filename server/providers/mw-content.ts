import { mwProducts, type LookupEntry, type MerriamWebsterProduct, type SourceCredit } from '../../src/domain/content.ts'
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

export function parseMwContent(value: unknown, lemma: string, product: MerriamWebsterProduct): LookupEntry[] {
  const result: LookupEntry[] = []
  for (const entry of array(value).map(object)) {
    const headword = text(object(entry.hwi).hw).replaceAll('*', '').toLowerCase()
    const entryId = text(object(entry.meta).id)
    if (headword !== lemma && entryId.replace(/:\d+$/, '').toLowerCase() !== lemma) continue
    const credit: SourceCredit = {
      name: `Merriam-Webster ${mwProducts[product].label}`,
      exportable: false,
      url: product === 'collegiate' ? `https://www.merriam-webster.com/dictionary/${encodeURIComponent(lemma)}` : `https://dictionaryapi.com/products/api-${product === 'learners' ? 'learners' : 'intermediate'}-dictionary`,
    }
    const candidates = array(entry.def).flatMap(def => senses(object(def).sseq)).map((sense, index) => {
      const dt = array(sense.dt).map(array)
      const definition = dt.filter(item => item[0] === 'text').map(item => mwPlainText(item[1])).filter(Boolean).join(' ').slice(0, 1000)
      // Only the illustration attached to this exact sense is eligible.
      const exampleText = dt.filter(item => item[0] === 'vis').flatMap(item => array(item[1])).map(item => mwPlainText(object(item).t)).find(Boolean)?.slice(0, 1000) ?? ''
      return { definition, exampleText, index }
    }).filter(sense => sense.definition)
    if (!candidates.length) {
      const definition = mwPlainText(array(entry.shortdef)[0]).slice(0, 1000)
      if (definition) candidates.push({ definition, exampleText: '', index: 0 })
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
  return result.slice(0, 3).sort((a, b) => Number(Boolean(b.exampleText)) - Number(Boolean(a.exampleText)))
}
