import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AudioCacheRepository } from '../src/adapters/audio-cache'
import type { CachedAudio } from '../src/domain/audio-cache'
import { audioCredit, mp3, pronunciation } from './fixtures/audio'

let repository: AudioCacheRepository
let name: string
const sample = (): CachedAudio => ({ url: pronunciation.recordingUrl!, source: 'wiktionary', bytes: mp3.byteLength, data: mp3.slice().buffer, savedAt: new Date().toISOString(), credit: audioCredit })
beforeEach(() => { name = `audio-${crypto.randomUUID()}`; repository = new AudioCacheRepository(name) })
afterEach(async () => { vi.restoreAllMocks(); await repository.close() })

describe('local binary audio storage', () => {
  it('persists bytes and per-file attribution after reopening, listing metadata without loading audio buffers', async () => {
    const recording = sample()
    await repository.put(recording)
    await repository.close()
    repository = new AudioCacheRepository(name)
    expect(await repository.get(recording.url)).toEqual(recording)
    const metadata = await repository.list()
    expect(metadata[0]).toMatchObject({ bytes: recording.bytes, credit: audioCredit })
    expect(metadata[0]).not.toHaveProperty('data')
  })
  it('deduplicates the same URL across cards, retries and concurrent tabs', async () => {
    const other = new AudioCacheRepository(name)
    await Promise.all([repository.put(sample()), other.put(sample()), repository.put(sample())])
    expect(await repository.list()).toHaveLength(1)
    await other.close()
  })
  it('atomically enforces the total cache limit for concurrent writers', async () => {
    await repository.close()
    repository = new AudioCacheRepository(name, mp3.byteLength)
    const other = new AudioCacheRepository(name, mp3.byteLength)
    const two = { ...sample(), url: 'https://upload.wikimedia.org/other.mp3' }
    const results = await Promise.allSettled([repository.put(sample()), other.put(two)])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(await repository.list()).toHaveLength(1)
    await other.close()
  })
  it('rolls back audio bytes if the metadata write fails from a full device', async () => {
    const original = IDBObjectStore.prototype.put
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
      if (this.name === 'tracks') throw new DOMException('full', 'QuotaExceededError')
      return original.apply(this, args)
    })
    await expect(repository.put(sample())).rejects.toThrow('空间不足')
    expect(await repository.list()).toEqual([])
    expect(await repository.get(sample().url)).toBeUndefined()
  })
  it('removes one recording or all recordings without leaving metadata behind', async () => {
    const one = sample()
    const two = { ...sample(), url: 'https://upload.wikimedia.org/other.mp3' }
    await repository.put(one)
    await repository.put(two)
    await repository.remove(one.url)
    expect(await repository.get(one.url)).toBeUndefined()
    expect(await repository.get(two.url)).toEqual(two)
    await repository.remove()
    expect(await repository.list()).toEqual([])
    expect(await repository.get(two.url)).toBeUndefined()
  })
})
