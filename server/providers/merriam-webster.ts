import { mwProducts, type MerriamWebsterProduct, type PronunciationChoice } from '../../src/domain/content.ts'
import { array, object, text } from '../http.ts'

export function mwRecordingUrl(filename: string): string | undefined {
  if (!/^[a-z0-9_-]+$/i.test(filename)) return
  const folder = filename.startsWith('bix') ? 'bix' : filename.startsWith('gg') ? 'gg' : /^[a-z]/i.test(filename) ? filename[0]!.toLowerCase() : 'number'
  return `https://media.merriam-webster.com/audio/prons/en/us/mp3/${folder}/${filename}.mp3`
}

// Read only pronunciation objects belonging to the exact spelling, including
// fully spelled derived run-ons. Never borrow a parent or sibling's recording.
export function parseMerriamWebster(value: unknown, lemma: string, product: MerriamWebsterProduct = 'collegiate'): PronunciationChoice[] {
  const choices: PronunciationChoice[] = []
  const spelling = (value: unknown) => text(value).replaceAll('*', '').toLowerCase()
  function add(pronunciations: unknown, entryId: string, partOfSpeech: string, sourceLemma: string) {
    for (const [index, raw] of array(pronunciations).entries()) {
      const prs = object(raw)
      const notation = mwProducts[product].notation
      const rawTranscription = text(prs[notation])
      // A run-on may contain only a suffix such as -tər. It is not a complete
      // transcription; its own full-word recording can still be used.
      const transcription = /^[-–—]|[-–—]$/.test(rawTranscription) ? '' : rawTranscription
      const region = `${text(prs.l)} ${text(prs.l2)}`
      if (/brit|uk|canad|austral|scot/i.test(region)) continue
      const recordingUrl = mwRecordingUrl(text(object(prs.sound).audio))
      if (!transcription && !recordingUrl) continue
      const url = product === 'collegiate' ? `https://www.merriam-webster.com/dictionary/${encodeURIComponent(sourceLemma)}` : `https://dictionaryapi.com/products/api-${product === 'learners' ? 'learners' : 'intermediate'}-dictionary`
      choices.push({
        id: `mw:${product}:${entryId}:${index}`,
        label: `${lemma} · ${partOfSpeech} · ${transcription || '暂无完整标注'}${recordingUrl ? ' · 真人录音' : ' · 无录音'}`,
        pronunciation: { source: 'merriam-webster', product, entryId, dialect: 'en-US', notation, transcription, ...(recordingUrl ? { recordingUrl, recordingSourceUrl: url } : {}) },
        credit: { name: 'Merriam-Webster', url },
      })
    }
  }
  for (const entry of array(value).map(object)) {
    const entryId = text(object(entry.meta).id)
    const headword = spelling(object(entry.hwi).hw)
    if (entryId.replace(/:\d+$/, '').toLowerCase() === lemma || headword === lemma) add(object(entry.hwi).prs, entryId, text(entry.fl), lemma)
    for (const [index, raw] of array(entry.uros).entries()) {
      const runOn = object(raw)
      if (spelling(runOn.ure) === lemma) add(runOn.prs, `${entryId}:uro:${index}:${lemma}`, text(runOn.fl), headword || lemma)
    }
  }
  return choices.slice(0, 20)
}
