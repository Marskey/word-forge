import type { Snapshot, Word } from '../domain/models'
import { t } from '../i18n'
import type { PendingChange } from './database'
import { displayWord } from './word-storage'

export type WordChange = Extract<PendingChange, { type: 'word' }>
export type WordSyncConflict = {
  change: WordChange
  remote?: Word
  keys: number[]
}

export function remoteWord(change: WordChange, snapshot: Snapshot) {
  return snapshot.words.find(w => w.id === change.word.id) ??
    snapshot.words.find(w => w.lemma === change.word.lemma)
}

// One decision covers the entire local edit history displayed for this word.
export function wordConflict(changes: PendingChange[], id: string, remote?: Word): WordSyncConflict | undefined {
  const related = changes.filter(item => item.word.id === id)
  const edits = related.filter((item): item is WordChange => item.type === 'word')
  const last = edits.at(-1)
  if (!last) return
  return {
    change: { ...edits[0]!, word: displayWord(last.word) },
    remote: remote && displayWord(remote),
    keys: related.map(item => item.key),
  }
}

export function sameQueue(conflict: WordSyncConflict, changes: PendingChange[]) {
  const keys = changes.filter(item => item.word.id === conflict.change.word.id).map(item => item.key)
  return keys.length === conflict.keys.length && keys.every((key, i) => key === conflict.keys[i])
}

export class WordSyncConflictError extends Error {
  constructor(readonly conflict: WordSyncConflict) {
    super(t('“{0}”与云端的修改冲突，请选择保留哪一方。', conflict.change.word.lemma))
    this.name = 'WordSyncConflictError'
  }
}
