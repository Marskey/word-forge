import type { DictionaryPronunciation, SourceCredit } from './content.ts'

export const maxAudioBytes = 2 * 1024 * 1024
export const maxAudioCacheBytes = 200 * 1024 * 1024
export interface CachedAudioMetadata {
  url: string
  source: DictionaryPronunciation['source']
  credit: SourceCredit
  bytes: number
  savedAt: string
}
export interface CachedAudio extends CachedAudioMetadata { data: ArrayBuffer }

export function recordingUrl(pronunciation?: DictionaryPronunciation): string | undefined {
  if (!pronunciation?.recordingUrl || pronunciation.dialect !== 'en-US') return
  try {
    const url = new URL(pronunciation.recordingUrl)
    const host = pronunciation.source === 'wiktionary' ? 'upload.wikimedia.org' : 'media.merriam-webster.com'
    if (url.protocol === 'https:' && url.hostname === host && !url.username && !url.password && !url.port && !url.search && !url.hash) return url.href
  } catch { /* Invalid URLs never identify a playable/downloadable recording. */ }
}

export function commonsFilename(sourceUrl?: string): string | undefined {
  try {
    const url = new URL(sourceUrl ?? '')
    if (url.protocol !== 'https:' || url.hostname !== 'commons.wikimedia.org' || !url.pathname.startsWith('/wiki/File:')) return
    const file = decodeURIComponent(url.pathname.slice('/wiki/File:'.length))
    if (file && file.length <= 240 && !file.includes('/') && !file.includes('\\') && !Array.from(file).some(character => character.charCodeAt(0) < 32)) return file
  } catch { /* Old entries without a source page can still stream online. */ }
}

export function audioSize(bytes: number): string {
  if (!bytes) return '0 KB'
  return bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
