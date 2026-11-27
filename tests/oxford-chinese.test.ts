import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules() })

function mockDictionary(entries: { headword: string; blocks: string[] }[]) {
  const aliases = Object.fromEntries(entries.map((entry, index) => [entry.headword.toLowerCase(), [String(index + 1)]]))
  const shards = Object.fromEntries(entries.map((entry, index) => [String(index + 1), entry]))
  const fetcher = vi.fn(async (url: string) => {
    if (url.endsWith('manifest.json')) return Response.json({ format: 1, version: 'c'.repeat(20) })
    return Response.json(url.includes('/aliases/') ? aliases : shards)
  })
  vi.stubGlobal('fetch', fetcher)
  return fetcher
}

describe('local Oxford dictionary', () => {
  it.each([
    ['works', 'work', 'A. noun'],
    ['  ＷＯＲＫＳ  ', 'work', 'intransitive verb'],
    ['studies', 'study', 'A. noun'],
    ['watches', 'watch', 'transitive verb'],
    ['glasses', 'glass', 'noun'],
    ['boxes', 'box', 'noun'],
    ['potatoes', 'potato', 'noun'],
    ['ties', 'tie', 'verb'],
    ['movies', 'movie', 'noun'],
  ])('looks up missing regular inflection %s under %s', async (word, headword, partOfSpeech) => {
    const entry = { headword, blocks: [headword, partOfSpeech, '测试释义'] }
    const fetcher = mockDictionary([entry])
    const { lookupLocalDictionary } = await import('../src/adapters/oxford-chinese')
    expect(await lookupLocalDictionary(word)).toEqual([entry])
    expect(fetcher.mock.calls.every(([url]) => url.startsWith('/data/oxford-chinese/'))).toBe(true)
  })

  it('keeps exact entries ahead of base words', async () => {
    const entry = { headword: 'glasses', blocks: ['glasses', 'plural noun', '眼镜'] }
    mockDictionary([entry, { headword: 'glass', blocks: ['glass', 'noun', '玻璃'] }])
    const { lookupLocalDictionary } = await import('../src/adapters/oxford-chinese')
    expect(await lookupLocalDictionary('glasses')).toEqual([entry])
  })

  it('only uses noun or verb headwords for suffix fallback', async () => {
    mockDictionary([
      { headword: 'seriou', blocks: ['seriou', 'noun', '不应匹配'] },
      { headword: 'thi', blocks: ['thi', 'noun', '不应匹配'] },
      { headword: 'alway', blocks: ['alway', 'adverb', '总是'] },
      { headword: 'work', blocks: ['work', 'noun', '工作'] },
    ])
    const { lookupLocalDictionary } = await import('../src/adapters/oxford-chinese')
    for (const word of ['serious', 'this', 'always', 'workss', 'no-such-word', 'a works']) {
      expect(await lookupLocalDictionary(word), word).toEqual([])
    }
  })

  it('exports indexed homographs and aliases without markup or scripts, and reads them through the browser adapter', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'oxford-quick-'))
    try {
      const database = join(directory, 'source.sqlite3'), output = join(directory, 'static')
      const create = spawnSync('python3', ['-c', `
import sqlite3,sys
c=sqlite3.connect(sys.argv[1])
c.executescript('CREATE TABLE dictionaries(id,name,copyright); CREATE TABLE entries(id,headword,xml,ordinal); CREATE TABLE aliases(normalized,entry_id);')
c.execute('INSERT INTO dictionaries VALUES (?,?,?)', ('test','Test Oxford','Test attribution'))
c.executemany('INSERT INTO entries VALUES (?,?,?,?)', [(1,'lead','<entry><span class="hwg">NOAD | lēd | IPA lid</span><span class="semb">带领 &amp; 引导<script>hidden</script><span class="exg">lead us 带领我们</span></span></entry>',1),(2,'lead','<entry><span class="semb">铅</span></entry>',2)])
c.executemany('INSERT INTO aliases VALUES (?,?)', [('lead',1),('lead',2),('leads',1)])
c.commit()
`, database], { encoding: 'utf8' })
      expect(create.status, create.stderr).toBe(0)
      const run = spawnSync('python3', ['scripts/export-oxford-quick-lookup.py', '--database', database, '--output', output], { encoding: 'utf8' })
      expect(run.status, run.stderr).toBe(0)
      const manifest = JSON.parse(readFileSync(join(output, 'manifest.json'), 'utf8'))
      expect(manifest.entryCount).toBe(2)
      expect(manifest.aliasCount).toBe(2)
      expect(manifest.sources[0].copyright).toBe('Test attribution')
      const fetcher = vi.fn(async (url: string) => new Response(readFileSync(join(output, url.split('/oxford-chinese/')[1]!)), { status: 200 }))
      vi.stubGlobal('fetch', fetcher)
      const { lookupLocalDictionary } = await import('../src/adapters/oxford-chinese')
      expect(await lookupLocalDictionary('  ＬＥＡＤ  ')).toEqual([
        { headword: 'lead', blocks: ['NOAD | lēd | IPA lid', '带领 & 引导', 'lead us 带领我们'] },
        { headword: 'lead', blocks: ['铅'] },
      ])
      const requests = fetcher.mock.calls.length
      await lookupLocalDictionary('lead')
      expect(fetcher).toHaveBeenCalledTimes(requests)
      expect(await lookupLocalDictionary('leads')).toHaveLength(1)
      expect(await lookupLocalDictionary('missing')).toEqual([])
      const aborted = new AbortController(); aborted.abort()
      await expect(lookupLocalDictionary('lead', aborted.signal)).rejects.toThrow()
      // A malformed source cannot replace an already working manifest.
      const before = readFileSync(join(output, 'manifest.json'), 'utf8')
      spawnSync('python3', ['-c', "import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.execute(\"UPDATE entries SET xml='<broken'\"); c.commit()", database])
      expect(spawnSync('python3', ['scripts/export-oxford-quick-lookup.py', '--database', database, '--output', output]).status).not.toBe(0)
      expect(readFileSync(join(output, 'manifest.json'), 'utf8')).toBe(before)
    } finally { rmSync(directory, { recursive: true, force: true }) }
  })

  it('rejects corrupt shards and recovers on retry without calling an API', async () => {
    const fetcher = vi.fn(async (url: string) => {
      if (url.endsWith('manifest.json')) return Response.json({ format: 1, version: 'b'.repeat(20) })
      if (url.includes('/aliases/')) return Response.json({ apple: ['1'] })
      return Response.json({ '1': { headword: 'apple', blocks: [42] } })
    })
    vi.stubGlobal('fetch', fetcher)
    const { lookupLocalDictionary } = await import('../src/adapters/oxford-chinese')
    await expect(lookupLocalDictionary('apple')).rejects.toThrow('词条无效')
    fetcher.mockImplementation(async (url: string) => {
      if (url.endsWith('manifest.json')) return Response.json({ format: 1, version: 'b'.repeat(20) })
      if (url.includes('/aliases/')) return Response.json({ apple: ['1'] })
      return Response.json({ '1': { headword: 'apple', blocks: ['苹果'] } })
    })
    expect(await lookupLocalDictionary('apple')).toEqual([{ headword: 'apple', blocks: ['苹果'] }])
    expect(fetcher.mock.calls.every(([url]) => url.includes('/data/oxford-chinese/'))).toBe(true)
  })
})
