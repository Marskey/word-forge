import type { Snapshot } from '../domain/models'
import { schedulerVersion } from './scheduler'
import { storedWord } from './word-storage'

export function createBackup(snapshot: Snapshot, now = new Date()) {
  const data = JSON.parse(JSON.stringify({ ...snapshot, words: snapshot.words.map(storedWord) })) as Snapshot
  return {
    format: 'wordforge-backup',
    schemaVersion: 2,
    exportedAt: now.toISOString(),
    schedulerVersion,
    ...data,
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
