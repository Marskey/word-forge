import type { Snapshot } from '../domain/models'
import { schedulerVersion } from './scheduler'

export function createBackup(snapshot: Snapshot, now = new Date()) {
  // A personal backup preserves every saved field and its source metadata.
  // JSON cloning also accepts Vue proxies and freezes the export's data in
  // time while optional audio is read asynchronously from its own database.
  const data = JSON.parse(JSON.stringify(snapshot)) as Snapshot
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
