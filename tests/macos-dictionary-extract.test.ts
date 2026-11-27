import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'

function uint32(value: number) { const data = Buffer.alloc(4); data.writeUInt32LE(value); return data }
function bodyData(blocks: string[][]) {
  const frames = blocks.map(entries => {
    const decoded = Buffer.concat(entries.flatMap(xml => { const data = Buffer.from(xml); return [uint32(data.length), data] }))
    const compressed = deflateSync(decoded)
    const block = Buffer.concat([uint32(compressed.length + 4), uint32(decoded.length), compressed])
    return Buffer.concat([uint32(block.length), block])
  })
  const payload = Buffer.concat(frames), header = Buffer.alloc(0x60)
  header.writeUInt32LE(0x20 + payload.length, 0x40)
  header.writeUInt32LE(blocks.length, 0x54)
  return Buffer.concat([header, payload, Buffer.alloc(32)])
}
function packageFixture(directory: string, id: string, blocks: string[][]) {
  const path = join(directory, `${id}.dictionary`)
  mkdirSync(join(path, 'Contents/Resources'), { recursive: true })
  writeFileSync(join(path, 'Contents/Info.plist'), `<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}</string><key>CFBundleDisplayName</key><string>Test dictionary ${id}</string><key>CFBundleShortVersionString</key><string>1.2</string><key>DCSDictionaryCopyright</key><string>Test source attribution</string></dict></plist>`)
  const body = join(path, 'Contents/Resources/Body.data')
  writeFileSync(body, bodyData(blocks))
  return { path, body }
}
const entry = (id: string, word: string, text: string) => `<d:entry xmlns:d="http://www.apple.com/DTDs/DictionaryService-1.0.rng" id="${id}" d:title="${word}"><p>${text}</p></d:entry>\n`
function runExport(sources: string[], output: string) {
  return spawnSync('python3', ['scripts/extract-macos-dictionaries.py', ...sources.flatMap(source => ['--source', source]), '--output', output], { encoding: 'utf8' })
}
function query(database: string, word: string, extra: string[] = []) {
  const result = spawnSync('python3', ['scripts/query-macos-dictionary.py', word, '--database', database, ...extra], { encoding: 'utf8' })
  expect(result.status, result.stderr).toBe(0)
  return JSON.parse(result.stdout)
}

describe('authorized macOS dictionary export', () => {
  it('imports system keyword records and safely supplements existing dictionaries', () => {
    const result = spawnSync('python3', ['tests/test_macos_dictionary_index.py'], { encoding: 'utf8' })
    expect(result.status, result.stdout + result.stderr).toBe(0)
  })

  it('preserves exact Unicode XML, separate homonyms, attribution and indexed aliases in a portable database', () => {
    const directory = mkdtempSync(join(tmpdir(), 'wordforge-macos-dict-'))
    try {
      const original = '<d:entry xmlns:d="http://www.apple.com/DTDs/DictionaryService-1.0.rng" id="cafe" d:title="Café" lang="en"><d:index d:value="cafés"/><style>hidden style</style><p>A café &amp; coffee shop. 咖啡馆。</p><script>hidden script</script></d:entry>\n'
      const source = packageFixture(directory, 'test.english', [[entry('read-1', 'read', 'Read a book.'), entry('read-2', 'read', 'A good read.')], [original]])
      const originalBody = readFileSync(source.body)
      const output = join(directory, 'dictionary.sqlite3')
      const result = runExport([source.path], output)
      expect(result.status, result.stderr).toBe(0)
      const manifest = JSON.parse(readFileSync(join(directory, 'dictionary.manifest.json'), 'utf8'))
      expect(manifest.entryCount).toBe(3)
      expect(manifest.aliasCount).toBe(4)
      expect(manifest.dictionaries[0].copyright).toBe('Test source attribution')
      expect(manifest.databaseSha256).toBe(createHash('sha256').update(readFileSync(output)).digest('hex'))
      const cafe = query(output, '  CAFE\u0301  ', ['--xml'])
      expect(cafe).toHaveLength(1)
      expect(cafe[0].xml).toBe(original)
      expect(cafe[0].plain_text).toContain('A café & coffee shop. 咖啡馆。')
      expect(cafe[0].plain_text).not.toContain('hidden')
      expect(query(output, 'cafés')[0].source_entry_id).toBe('cafe')
      expect(query(output, 'READ').map((row: { source_entry_id: string }) => row.source_entry_id)).toEqual(['read-1', 'read-2'])
      expect(query(output, "read'; DROP TABLE entries;--")).toEqual([])
      expect(query(output, 'read')).toHaveLength(2)
      expect(readFileSync(source.body)).toEqual(originalBody)
      const plan = spawnSync('python3', ['-c', "import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); print(c.execute('EXPLAIN QUERY PLAN SELECT entry_id FROM aliases WHERE normalized=?',('read',)).fetchall())", output], { encoding: 'utf8' })
      expect(plan.stdout).toContain('PRIMARY KEY')
    } finally { rmSync(directory, { recursive: true, force: true }) }
  })

  it('retains both dictionaries and can restrict a lookup to a specific source', () => {
    const directory = mkdtempSync(join(tmpdir(), 'wordforge-macos-dict-'))
    try {
      const english = packageFixture(directory, 'test.english', [[entry('same-id', 'sunscreen', 'A protective cream.')]])
      const chinese = packageFixture(directory, 'test.chinese', [[entry('same-id', 'sunscreen', '防晒霜。')]])
      const output = join(directory, 'dictionary.sqlite3')
      const result = runExport([english.path, chinese.path], output)
      expect(result.status, result.stderr).toBe(0)
      expect(query(output, 'sunscreen')).toHaveLength(2)
      expect(query(output, 'sunscreen', ['--dictionary', 'test.chinese'])[0].plain_text).toBe('防晒霜。')
      const missing = join(directory, 'missing.sqlite3')
      expect(spawnSync('python3', ['scripts/query-macos-dictionary.py', 'sunscreen', '--database', missing]).status).not.toBe(0)
      expect(readdirSync(directory)).not.toContain('missing.sqlite3')
    } finally { rmSync(directory, { recursive: true, force: true }) }
  })

  it('rejects truncated or corrupt frames without replacing a previous successful export', () => {
    const directory = mkdtempSync(join(tmpdir(), 'wordforge-macos-dict-'))
    try {
      const source = packageFixture(directory, 'test.english', [[entry('read', 'read', 'Read a book.')]])
      const output = join(directory, 'dictionary.sqlite3')
      expect(runExport([source.path], output).status).toBe(0)
      const previous = readFileSync(output), report = readFileSync(join(directory, 'dictionary.manifest.json'))
      const original = readFileSync(source.body)
      const badChecksum = Buffer.from(original); badChecksum[badChecksum.length - 33]! ^= 0xff
      const badLength = Buffer.from(original); badLength.writeUInt32LE(2, 0x54)
      for (const broken of [original.subarray(0, original.length - 40), badChecksum, badLength]) {
        writeFileSync(source.body, broken)
        const result = runExport([source.path], output)
        expect(result.status).not.toBe(0)
        expect(readFileSync(output)).toEqual(previous)
        expect(readFileSync(join(directory, 'dictionary.manifest.json'))).toEqual(report)
        expect(readdirSync(directory).some(name => name.endsWith('.tmp'))).toBe(false)
      }
    } finally { rmSync(directory, { recursive: true, force: true }) }
  })
})
