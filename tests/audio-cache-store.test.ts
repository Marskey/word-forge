import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useAudioCache } from '../src/stores/audio-cache'
import { audioCacheRepository, AudioStorageError } from '../src/adapters/audio-cache'
import { audio } from '../src/adapters/audio'
import type { Word } from '../src/domain/models'
import { lookupFixture } from './fixtures/dictionary'
import { audioCredit, mp3 } from './fixtures/audio'

const word = (id: string): Word => ({ ...structuredClone(lookupFixture.entries[0]!), id, tags: [], contentSource: 'dictionary', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), archivedAt: null })
const response = () => new Response(mp3, { headers: { 'Content-Type': 'audio/mpeg', 'X-WordForge-Audio-Credit': encodeURIComponent(JSON.stringify(audioCredit)) } })
beforeEach(async () => { setActivePinia(createPinia()); await audioCacheRepository.remove() })
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllGlobals(); audio.clearPrepared(); await audioCacheRepository.remove() })

describe('download orchestration', () => {
  it('deduplicates shared recordings, skips archived/missing/restricted sources and does not re-download saved files', async () => {
    const fetcher = vi.fn<typeof fetch>(async input => String(input).includes('capabilities') ? Response.json({ merriamWebster: false }) : response())
    vi.stubGlobal('fetch', fetcher)
    const missing = word('missing'); missing.enrichment = undefined
    const archived = word('archived'); archived.archivedAt = new Date().toISOString()
    const mw = word('mw'); mw.enrichment!.pronunciation = { ...mw.enrichment!.pronunciation!, source: 'merriam-webster', recordingUrl: 'https://media.merriam-webster.com/audio/prons/en/us/mp3/m/medita01.mp3' }
    const store = useAudioCache()
    await store.downloadAll([word('one'), word('shared'), archived, missing, mw])
    expect(store.progress).toMatchObject({ total: 1, downloaded: 1, skipped: 2 })
    expect(store.tracks).toHaveLength(1)
    expect(store.totalBytes).toBe(mp3.byteLength)
    expect(fetcher.mock.calls.filter(([input]) => !String(input).includes('capabilities'))).toHaveLength(1)
    await store.downloadAll([word('one')])
    expect(store.progress.existing).toBe(1)
    expect(fetcher.mock.calls.filter(([input]) => !String(input).includes('capabilities'))).toHaveLength(1)
  })
  it('reports failed downloads, retains no partial file and can retry successfully', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ error: '网络故障' }, { status: 502 })).mockImplementation(async () => response())
    vi.stubGlobal('fetch', fetcher)
    const store = useAudioCache()
    await store.downloadAll([word('one')])
    expect(store.failures).toEqual([{ word: 'meditate', reason: '网络故障' }])
    expect(store.tracks).toHaveLength(0)
    await store.downloadAll([word('one')])
    expect(store.failures).toHaveLength(0)
    expect(store.tracks).toHaveLength(1)
  })
  it('aborts an in-flight download without persisting partial data', async () => {
    const fetcher = vi.fn<typeof fetch>(async (_input, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
    }))
    vi.stubGlobal('fetch', fetcher)
    const store = useAudioCache()
    const pending = store.downloadAll([word('one')])
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1))
    store.cancel()
    await pending
    expect(store.message).toContain('下载已停止')
    expect(store.tracks).toHaveLength(0)
    expect(store.busy).toBe(false)
  })
  it('stops the batch when storage is exhausted instead of downloading every remaining file', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => response())
    vi.stubGlobal('fetch', fetcher)
    vi.spyOn(audioCacheRepository, 'put').mockRejectedValue(new AudioStorageError('本机存储空间不足'))
    const other = word('two')
    other.enrichment!.pronunciation!.recordingUrl = 'https://upload.wikimedia.org/wikipedia/commons/other.mp3'
    const store = useAudioCache()
    await store.downloadAll([word('one'), other])
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(store.message).toContain('下载已停止')
    expect(store.error).toContain('空间不足')
    expect(store.progress.done).toBe(1)
  })
})

vi.mock('../src/adapters/supabase', () => ({ getCloudClient: () => ({ auth: { getSession: async () => ({ data: { session: { access_token: 'test-user-token' } }, error: null }) } }) }))
