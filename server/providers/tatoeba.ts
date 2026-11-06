import type { SourceCredit } from '../../src/domain/content.ts'
import { array, object, text } from '../http.ts'

function credit(sentence: Record<string, unknown>): SourceCredit | undefined {
  const licenseName = text(sentence.license)
  const licenseUrl = ({ 'CC BY 2.0 FR': 'https://creativecommons.org/licenses/by/2.0/fr/', 'CC0 1.0': 'https://creativecommons.org/publicdomain/zero/1.0/', 'CC BY 4.0': 'https://creativecommons.org/licenses/by/4.0/' } as Record<string, string>)[licenseName]
  if (!licenseUrl || !Number.isSafeInteger(sentence.id) || !text(sentence.owner)) return undefined
  return { name: 'Tatoeba', url: `https://tatoeba.org/en/sentences/show/${Number(sentence.id)}`, author: text(sentence.owner), licenseName, licenseUrl }
}

export function selectExample(value: unknown, lemma: string) {
  const escaped = lemma.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const exact = new RegExp(`(?:^|[^a-z])${escaped}(?:$|[^a-z])`, 'i')
  const sentences = array(object(value).data).map(object).filter(s => s.lang === 'eng' && s.is_unapproved === false && text(s.text).length <= 250 && exact.test(text(s.text)) && credit(s))
  const sentence = sentences.sort((a, b) => text(a.text).length - text(b.text).length)[0]
  if (!sentence) return undefined
  const translations = array(sentence.translations).map(object)
    .filter(t => t.lang === 'cmn' && t.is_unapproved === false && credit(t) && text(t.text).length <= 500)
    .sort((a, b) => Number(b.script === 'Hans') - Number(a.script === 'Hans') || Number(b.is_direct === true) - Number(a.is_direct === true))
  const translation = translations[0]
  return { text: text(sentence.text), translation: text(translation?.text), credit: credit(sentence)!, translationCredit: translation ? credit(translation) : undefined }
}

export function tatoebaUrl(lemma: string): URL {
  const url = new URL('https://api.tatoeba.org/v1/sentences')
  url.search = new URLSearchParams({ lang: 'eng', q: `"${lemma}"`, sort: 'words', limit: '10', 'trans:lang': 'cmn' }).toString()
  return url
}
