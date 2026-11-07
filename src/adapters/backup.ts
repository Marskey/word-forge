import type { Snapshot } from '../domain/models'
import { schedulerVersion } from './scheduler'
import type { ContentField } from '../domain/content'
import { senseTextFields } from '../domain/senses'

export function createBackup(snapshot: Snapshot, now = new Date()) {
  const words = snapshot.words.map(word => {
    const sources = { ...word.enrichment?.sources }
    const clean = { ...word, ...(word.enrichment ? { enrichment: { ...word.enrichment, sources } } : {}) }
    // MW export permission has not been established, including short excerpts,
    // modified excerpts and translations derived from its definitions.
    for (const field of Object.keys(sources) as ContentField[]) {
      const credit = sources[field]
      if (credit?.exportable === false || credit?.name.startsWith('Merriam-Webster')) {
        clean[field] = ''
        delete sources[field]
        if (field === 'phonetic' && clean.enrichment) clean.enrichment.pronunciation = undefined
      }
    }
    if (word.enrichment?.pronunciation?.source === 'merriam-webster' && clean.enrichment) {
      clean.enrichment.pronunciation = undefined
      // An independently generated AI reference is separate from the
      // audio-only MW object; removing the recording must not erase it.
      if (sources.phonetic?.name !== 'DeepSeek AI 生成') { clean.phonetic = ''; delete sources.phonetic }
    }
    if (clean.enrichment?.wordForms) clean.enrichment.wordForms = clean.enrichment.wordForms.filter(form => form.source.exportable !== false && !form.source.name.startsWith('Merriam-Webster'))
    if (word.senses) clean.senses = word.senses.map(sense => {
      const copy = { ...sense, sources: { ...sense.sources } }
      for (const field of senseTextFields) if (copy.sources[field]?.exportable === false || copy.sources[field]?.name.startsWith('Merriam-Webster')) {
        copy[field] = ''
        delete copy.sources[field]
      }
      if (copy.pronunciation?.source === 'merriam-webster') {
        copy.pronunciation = undefined
        if (copy.sources.phonetic?.name !== 'DeepSeek AI 生成' || copy.sources.phonetic.exportable === false) delete copy.sources.phonetic
      }
      return copy
    })
    return clean
  })
  return {
    format: 'wordforge-backup',
    schemaVersion: 2,
    exportedAt: now.toISOString(),
    schedulerVersion,
    // Open-licensed excerpts retain their field-level author/source/license
    // credits. Audio bytes and proprietary dictionary articles are not stored.
    ...snapshot,
    words,
  }
}

export function downloadBackup(snapshot: Snapshot): void {
  const backup = createBackup(snapshot)
  const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `wordforge-${backup.exportedAt.slice(0, 10)}.json`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
