import { afterEach, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { LocalRepository } from '../src/adapters/database'
import { createBackup } from '../src/adapters/backup'
import { importData, prepareImport } from '../src/adapters/data-transfer'
import { fullBackupDraft, mwAudioCredit, mwPronunciation } from './fixtures/backup'
import { mp3 } from './fixtures/audio'

const connections: (LocalRepository)[] = []
function library() { const repo = new LocalRepository(`full-backup-${crypto.randomUUID()}`); connections.push(repo); return repo }
afterEach(async () => { vi.restoreAllMocks(); await Promise.all(connections.splice(0).map(repo => repo.close())) })

it.each([false, true])('round trips all saved MW/AI content and review state without network calls (include audio: %s)', async includeAudio => {
  const source = library(), target = library()
  const word = await source.saveWord(fullBackupDraft)
  const card = (await source.snapshot()).cards.find(card => card.cardType === 'spelling')!
  await source.review({ id: crypto.randomUUID(), cardId: card.id, expectedVersion: card.version, reviewedAt: new Date().toISOString(),
    isCorrect: true, answerText: 'meditate', rating: 3, responseMs: 123.5 })
  await source.archiveWord(word.id, true)
  const snapshot = await source.snapshot(), before = JSON.stringify(snapshot)
  const audio = { url: mwPronunciation.recordingUrl!, source: mwPronunciation.source, credit: mwAudioCredit, bytes: mp3.byteLength, savedAt: new Date().toISOString(), data: mp3.slice().buffer }
  const fetcher = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Backup and restore must stay offline'))
  const backup = includeAudio ? { ...createBackup(snapshot), schemaVersion: 3, audio: [{ ...audio, dataBase64: btoa(String.fromCharCode(...mp3)) }] } : createBackup(snapshot)
  expect(backup.words).toEqual(snapshot.words)
  expect(backup.cards).toEqual(snapshot.cards)
  expect(backup.events).toEqual(snapshot.events)
  expect(JSON.stringify(snapshot)).toBe(before)
  const data = await prepareImport(JSON.stringify(backup), 'backup.json')
  expect(await importData(data, target)).toMatchObject({ added: 1, events: 1 })
  const restored = await target.snapshot()
  expect(restored.words[0]).toEqual({ ...snapshot.words[0], id: restored.words[0]!.id })
  for (const original of snapshot.cards) {
    const restoredCard = restored.cards.find(value => value.cardType === original.cardType)!
    expect(restoredCard).toEqual({ ...original, id: restoredCard.id, wordId: restored.words[0]!.id, fsrsState: { ...original.fsrsState, cardId: restoredCard.id } })
    const event = snapshot.events.find(value => value.cardId === original.id)
    if (event) expect(restored.events[0]).toEqual({ ...event, id: restored.events[0]!.id, cardId: restoredCard.id, schedulerLog: { ...event.schedulerLog, cardId: restoredCard.id } })
  }
  expect(data).not.toHaveProperty('audio')
  expect(createBackup(await target.snapshot())).not.toHaveProperty('audio')
  expect(fetcher).not.toHaveBeenCalled()
})

it('captures an independent snapshot from Vue reactive data', async () => {
  const repo = library(); await repo.saveWord(fullBackupDraft)
  const source = reactive(await repo.snapshot())
  const backup = createBackup(source), expected = JSON.stringify(backup)
  source.words[0]!.enrichment!.pronunciation!.transcription = 'changed after export'
  source.words[0]!.senses![0]!.definition = 'changed after export'
  source.cards[0]!.fsrsState.extra = 'changed after export'
  expect(JSON.stringify(backup)).toBe(expected)
})
