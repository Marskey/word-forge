import type { DictionaryPronunciation } from './content.ts'

export function mwRecordingUrl(filename: string): string | undefined {
  if (!/^[a-z0-9_-]+$/i.test(filename)) return
  const folder = filename.startsWith('bix') ? 'bix' : filename.startsWith('gg') ? 'gg' : /^[a-z]/i.test(filename) ? filename[0]!.toLowerCase() : 'number'
  return `https://media.merriam-webster.com/audio/prons/en/us/mp3/${folder}/${filename}.mp3`
}

export function recordingUrl(pronunciation?: DictionaryPronunciation): string | undefined {
  if (!pronunciation?.recordingUrl || pronunciation.dialect !== 'en-US') return
  try {
    const url = new URL(pronunciation.recordingUrl)
    const host = pronunciation.source === 'wiktionary' ? 'upload.wikimedia.org' : 'media.merriam-webster.com'
    if (url.protocol === 'https:' && url.hostname === host && !url.username && !url.password && !url.port && !url.search && !url.hash) return url.href
  } catch { /* Invalid URLs never identify a playable recording. */ }
}
