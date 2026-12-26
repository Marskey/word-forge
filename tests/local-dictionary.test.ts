import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it, vi } from 'vitest'
import { handleLocalDictionary } from '../server/local-dictionary'
import { accountFetch } from '../src/adapters/api'

vi.mock('../src/adapters/api', () => ({ accountFetch: vi.fn() }))
afterEach(() => vi.clearAllMocks())

it('restricts private bucket reads to the manifest and compressed, content-addressed shards', async () => {
  const get = vi.fn(async () => ({ body: 'test' }))
  for (const file of ['../dictionary.sqlite', 'manifest.json/other', '123.gz', 'a'.repeat(64) + '.json']) {
    const response = await handleLocalDictionary(new Request('https://test/?file=' + file), { MW_DICTIONARY: { get } })
    expect(response.status).toBe(400)
  }
  expect(get).not.toHaveBeenCalled()
  const request = new Request('https://test/?file=manifest.json')
  expect((await handleLocalDictionary(request, {})).status).toBe(404)
  const response = await handleLocalDictionary(request, { MW_DICTIONARY: { get } })
  expect(response.headers.get('Cache-Control')).toBe('private, no-store')
  expect(get).toHaveBeenCalledWith('manifest.json')
})

it.each([false, true])('round trips SQLite definitions, forms and examples (bilingual: %s)', async bilingual => {
  vi.resetModules()
  const { lookupLocalDictionary } = await import('../src/adapters/local-dictionary')
  const directory = mkdtempSync(join(tmpdir(), 'wordforge-mw-'))
  try {
    const db = new DatabaseSync(join(directory, 'dictionary.sqlite'))
    db.exec(`CREATE TABLE entries(id INTEGER PRIMARY KEY, word TEXT, html TEXT);
      CREATE TABLE forms(word TEXT,entry_id INTEGER,is_headword INTEGER);
      CREATE TABLE parts(entry_id INTEGER,section TEXT,pos TEXT,kind TEXT,seq INTEGER,text TEXT);
      INSERT INTO entries VALUES (1,'run',''),(2,'ran',''),(3,'run','');
      INSERT INTO forms VALUES ('ran',1,0),('runs',1,0),('runs',1,0);
      INSERT INTO parts VALUES
        (1,'collegiate','verb','vi',1,'I run.'),(1,'collegiate','verb','dt',1,'move quickly'),
        (1,'collegiate','verb','dt',2,'operate'),(1,'collegiate','verb','vi',1,'I run fast.'),
        (2,'collegiate','','cxs',1,'past tense of run'),(3,'thesaurus','noun','dt',1,'a trip');`)
    db.close()
    const args = ['scripts/export-merriam-webster.py', directory, '--output', directory]
    if (bilingual) {
      const path = join(directory, 'zh.sqlite')
      const zh = new DatabaseSync(path)
      zh.exec(`CREATE TABLE translations(entry_id INTEGER,section TEXT,seq INTEGER,word TEXT,pos TEXT,definition TEXT,zh TEXT);
        INSERT INTO translations VALUES
          (1,'collegiate',1,'run','verb','move quickly','跑'),
          (1,'collegiate',2,'run','verb','old definition','旧译文'),
          (3,'collegiate',1,'run','noun','a trip','错误分区');
        CREATE TABLE part_translations(part_id INTEGER PRIMARY KEY,section TEXT,seq INTEGER,word TEXT,pos TEXT,
          original TEXT,context TEXT,kind TEXT,zh TEXT,model TEXT);
        INSERT INTO part_translations VALUES
          (1,'collegiate',1,'run','verb','I run.','move quickly','vi','我跑步。','test'),
          (4,'collegiate',1,'run','verb','I run fast.','move quickly','vi','我跑得快。','test'),
          (5,'collegiate',1,'ran','','past tense of run',NULL,'cxs','run 的过去式','test');`)
      zh.close()
      args.push('--translations', path)
    }
    execFileSync('python3', args)
    const manifest = JSON.parse(readFileSync(join(directory, 'manifest.json'), 'utf8'))
    expect(manifest.translatedDefinitions ?? 0).toBe(bilingual ? 1 : 0)
    expect(manifest.translatedExamples ?? 0).toBe(bilingual ? 2 : 0)
    expect(manifest.translatedReferences ?? 0).toBe(bilingual ? 1 : 0)
    if (bilingual) {
      expect(() => execFileSync('python3', [...args, '--require-complete'], { stdio: 'pipe' })).toThrow()
      expect(JSON.parse(readFileSync(join(directory, 'manifest.json'), 'utf8'))).toEqual(manifest)
    }
    vi.mocked(accountFetch).mockImplementation(async path => {
      return handleLocalDictionary(new Request('https://test' + path), {
        MW_DICTIONARY: { get: async file => ({ body: readFileSync(join(directory, file)) }) },
      })
    })
    const entries = await lookupLocalDictionary('  ＲＵＮ  ')
    expect(entries).toHaveLength(2)
    expect(entries[0]?.collegiate).toEqual([['pos', 'verb'], bilingual ? ['dt', 'move quickly', '跑'] : ['dt', 'move quickly'],
      bilingual ? ['vi', 'I run.', '我跑步。'] : ['vi', 'I run.'],
      bilingual ? ['vi', 'I run fast.', '我跑得快。'] : ['vi', 'I run fast.'], ['dt', 'operate']])
    expect(entries[1]?.thesaurus).toContainEqual(['dt', 'a trip'])
    expect(await lookupLocalDictionary('runs')).toEqual([entries[0]])
    expect(await lookupLocalDictionary('ran')).toMatchObject([{ id: 2,
      collegiate: [bilingual ? ['cxs', 'past tense of run', 'run 的过去式'] : ['cxs', 'past tense of run']] }])
    expect(await lookupLocalDictionary('constructor')).toEqual([])
    const controller = new AbortController()
    controller.abort()
    await expect(lookupLocalDictionary('run', controller.signal)).rejects.toThrow()
  } finally { rmSync(directory, { recursive: true, force: true }) }
})
