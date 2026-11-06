import { mwProducts, type MerriamWebsterProduct, type PronunciationChoice } from '../../src/domain/content.ts'
import { array, object, text } from '../http.ts'

export function mwRecordingUrl(filename: string): string | undefined {
  if (!/^[a-z0-9_-]+$/i.test(filename)) return
  const folder = filename.startsWith('bix') ? 'bix' : filename.startsWith('gg') ? 'gg' : /^[a-z]/i.test(filename) ? filename[0]!.toLowerCase() : 'number'
  return `https://media.merriam-webster.com/audio/prons/en/us/mp3/${folder}/${filename}.mp3`
}

// Read only main-entry pronunciation objects. Never pair a transcription with
// audio from a different prs, variant, inflection, or homograph.
export function parseMerriamWebster(value: unknown, lemma: string, product: MerriamWebsterProduct = 'collegiate'): PronunciationChoice[] {
  const choices: PronunciationChoice[] = []
  for (const entry of array(value).map(object)) {
    const entryId = text(object(entry.meta).id)
    const headword = text(object(entry.hwi).hw).replaceAll('*', '').toLowerCase()
    if (entryId.replace(/:\d+$/, '').toLowerCase() !== lemma && headword !== lemma) continue
    for (const [index, raw] of array(object(entry.hwi).prs).entries()) {
      const prs = object(raw)
      const notation = mwProducts[product].notation
      const transcription = text(prs[notation])
      const region = `${text(prs.l)} ${text(prs.l2)}`
      if (!transcription || /brit|uk|canad|austral|scot/i.test(region)) continue
      const recordingUrl = mwRecordingUrl(text(object(prs.sound).audio))
      const url = product === 'collegiate' ? `https://www.merriam-webster.com/dictionary/${encodeURIComponent(lemma)}` : `https://dictionaryapi.com/products/api-${product === 'learners' ? 'learners' : 'intermediate'}-dictionary`
      choices.push({
        id: `mw:${product}:${entryId}:${index}`,
        label: `${entryId} · ${text(entry.fl)} · ${transcription}${recordingUrl ? ' · 真人录音' : ' · 无录音'}`,
        pronunciation: { source: 'merriam-webster', product, entryId, dialect: 'en-US', notation, transcription, ...(recordingUrl ? { recordingUrl, recordingSourceUrl: url } : {}) },
        credit: { name: 'Merriam-Webster', url },
      })
    }
  }
  return choices.slice(0, 20)
}
