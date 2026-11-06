import type { DictionaryPronunciation, LookupEntry, SourceCredit } from '../../src/domain/content.ts'
import { array, object, text } from '../http.ts'

const isUS = (value: Record<string, unknown>) => array(value.tags).some(tag => ['US', 'General-American', 'American'].includes(text(tag)))
const regionTags = new Set(['UK', 'US', 'RP', 'General-American', 'Australia', 'Canada', 'New-Zealand', 'British', 'American'])

function usageExample(sense: Record<string, unknown>): string {
  // Quotations may have a different copyright owner from Wiktionary prose.
  const example = array(sense.examples).map(object).find(example => example.type === 'example' && !text(example.ref) && text(example.text).length <= 1000)
  return text(example?.text)
}

function recording(sound: Record<string, unknown>): string | undefined {
  const value = text(sound.mp3_url)
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && url.hostname === 'upload.wikimedia.org' && url.pathname.startsWith('/wikipedia/commons/') && url.pathname.endsWith('.mp3')) return url.href
  } catch { /* Missing or untrusted URLs are never playable assets. */ }
}

export function selectPronunciation(soundsValue: unknown, entryId: string): DictionaryPronunciation | undefined {
  const sounds = array(soundsValue).map(object)
  const american = sounds.filter(s => isUS(s) && text(s.ipa))
  const common = sounds.filter(s => text(s.ipa) && !array(s.tags).some(t => regionTags.has(text(t))))
  const allIpa = sounds.filter(s => text(s.ipa))
  const audio = sounds.filter(s => isUS(s) && recording(s))
  const direct = american.find(s => recording(s))
  // An unqualified transcription can accompany US audio only when this entry
  // has exactly one transcription. Ambiguous accents/variants stay unpaired.
  const ipa = direct ?? american[0] ?? common[0]
  const paired = direct ?? (american.length === 1 && audio.length === 1 ? audio[0]
    : !american.length && allIpa.length === 1 && common.length === 1 && audio.length === 1 ? audio[0] : undefined)
  const sound = paired ?? (!ipa && audio.length === 1 ? audio[0] : undefined)
  if (!ipa && !sound) return undefined
  const filename = sound ? text(sound.audio) : ''
  return {
    source: 'wiktionary', entryId, notation: 'ipa', dialect: sound || american.length ? 'en-US' : 'unspecified',
    transcription: text(ipa?.ipa).slice(0, 200),
    ...(sound ? { recordingUrl: recording(sound), recordingSourceUrl: filename ? `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(filename)}` : undefined } : {}),
  }
}

export function wiktionaryCredit(lemma: string): SourceCredit {
  return { name: 'Wiktionary（经 Kaikki）', url: `https://en.wiktionary.org/wiki/${encodeURIComponent(lemma)}#English`, author: 'Wiktionary contributors', licenseName: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/' }
}

export function parseKaikki(body: string, lemma: string): LookupEntry[] {
  return body.split('\n').filter(line => line.trim()).flatMap((line, index): LookupEntry[] => {
    const entry = object(JSON.parse(line))
    if (entry.lang_code !== 'en' || text(entry.word).toLowerCase() !== lemma) return []
    const usable = array(entry.senses).map(object).filter(sense =>
      !array(sense.tags).some(tag => ['obsolete', 'archaic', 'form-of'].includes(text(tag))) && array(sense.glosses).some(gloss => text(gloss)))
    const credit = wiktionaryCredit(lemma)
    return usable.map((sense, senseIndex): LookupEntry => {
      const definition = array(sense.glosses).map(text).filter(Boolean).at(-1)?.slice(0, 1000) ?? ''
      // Entry-wide translations may combine unrelated senses. Only use them
      // for a single-sense entry; otherwise translate each definition separately.
      const translations = array(sense.translations).length ? array(sense.translations) : usable.length === 1 ? array(entry.translations) : []
      const meanings = translations.map(object).filter(t => ['zh', 'cmn'].includes(text(t.lang_code)) && /[\u3400-\u9fff]/.test(text(t.word)))
        .map(t => text(t.word).split('/').at(-1)?.trim() ?? '').filter(Boolean)
      const meaningZh = [...new Set(meanings)].slice(0, 5).join('；').slice(0, 500)
      const id = `wiktionary:${lemma}:${text(entry.pos)}:${index}${senseIndex ? `:sense:${senseIndex}` : ''}`
      const pronunciation = selectPronunciation(entry.sounds, id)
      const phonetic = pronunciation?.transcription ?? ''
      const exampleText = usageExample(sense)
      return { id, lemma, partOfSpeech: text(entry.pos), meaningZh, definition, phonetic, exampleText, exampleTranslation: '',
        enrichment: { lemma, entryId: id, pronunciation, sources: { definition: credit, ...(exampleText ? { exampleText: credit } : {}),
          ...(meaningZh ? { meaningZh: credit } : {}), ...(phonetic ? { phonetic: credit } : {}) } } }
    }).sort((a, b) => Number(Boolean(b.exampleText)) - Number(Boolean(a.exampleText)))
  }).slice(0, 8)
}

export function kaikkiUrl(lemma: string): URL {
  return new URL(`https://kaikki.org/dictionary/English/meaning/${encodeURIComponent(lemma.slice(0, 1))}/${encodeURIComponent(lemma.slice(0, 2))}/${encodeURIComponent(lemma)}.jsonl`)
}
