import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OxfordDataset } from '../src/domain/oxford'
import type { OxfordExamples } from '../src/domain/oxford-examples'

const dataset: OxfordDataset = JSON.parse(readFileSync(new URL('../public/data/oxford-5000.json', import.meta.url), 'utf8'))
dataset.words = dataset.words.slice(0, 2)
dataset.entryCount = dataset.words.reduce((count, word) => count + word.entries.length, 0)
const examples: OxfordExamples = JSON.parse(readFileSync(new URL('../public/data/oxford-5000-examples.json', import.meta.url), 'utf8'))
examples.words = examples.words.filter(word => dataset.words.some(entry => entry.lemma === word.lemma))
examples.wordCount = examples.coveredWordCount = dataset.words.length
examples.exampleCount = examples.words.reduce((count, word) => count + word.examples.length, 0)
examples.missingLemmas = []

function response(path: string) { return Response.json(path.endsWith('-examples.json') ? examples : dataset) }

beforeEach(() => vi.resetModules())
afterEach(() => vi.unstubAllGlobals())

describe('discovery snapshot loading', () => {
  it('reuses validated public data and reloads both files on an explicit retry', async () => {
    const fetcher = vi.fn(async (path: string) => response(path))
    vi.stubGlobal('fetch', fetcher)
    const { loadOxfordDiscovery } = await import('../src/adapters/oxford-discovery')
    const signal = new AbortController().signal
    const first = await loadOxfordDiscovery(signal)
    expect(first.examples.size).toBe(2)
    expect(await loadOxfordDiscovery(signal)).toBe(first)
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(await loadOxfordDiscovery(signal, true)).not.toBe(first)
    expect(fetcher).toHaveBeenCalledTimes(4)
    expect(fetcher.mock.calls.slice(2)).toEqual([
      ['/data/oxford-5000.json', { cache: 'reload', signal }],
      ['/data/oxford-5000-examples.json', { cache: 'reload', signal }],
    ])
  })

  it('never caches a mismatched pair, and a failed force reload clears the old snapshot', async () => {
    let corrupt = false
    const fetcher = vi.fn(async (path: string) => corrupt && path.endsWith('-examples.json')
      ? Response.json({ ...examples, oxfordSourceSha256: 'invalid' }) : response(path))
    vi.stubGlobal('fetch', fetcher)
    const { loadOxfordDiscovery } = await import('../src/adapters/oxford-discovery')
    const signal = new AbortController().signal
    await loadOxfordDiscovery(signal)
    corrupt = true
    await expect(loadOxfordDiscovery(signal, true)).rejects.toThrow('版本不匹配')
    await expect(loadOxfordDiscovery(signal)).rejects.toThrow('版本不匹配')
    corrupt = false
    await expect(loadOxfordDiscovery(signal)).resolves.toHaveProperty('examples')
    expect(fetcher).toHaveBeenCalledTimes(8)
  })

  it('does not cache late responses after leaving the page or poison the next visit', async () => {
    let release = () => {}
    const gate = new Promise<void>(resolve => { release = resolve })
    const controller = new AbortController()
    const fetcher = vi.fn(async (path: string) => { await gate; return response(path) })
    vi.stubGlobal('fetch', fetcher)
    const { loadOxfordDiscovery } = await import('../src/adapters/oxford-discovery')
    const abandoned = loadOxfordDiscovery(controller.signal)
    const rejected = expect(abandoned).rejects.toThrow('aborted')
    controller.abort()
    const next = loadOxfordDiscovery(new AbortController().signal)
    release()
    await rejected
    const snapshot = await next
    expect(await loadOxfordDiscovery(new AbortController().signal)).toBe(snapshot)
    expect(fetcher).toHaveBeenCalledTimes(4)
    await expect(loadOxfordDiscovery(controller.signal)).rejects.toThrow('aborted')
  })
})
