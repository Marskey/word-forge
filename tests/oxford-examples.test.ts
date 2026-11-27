import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { validateOxfordDataset } from '../src/domain/oxford'
import { bundledSentence, validateOxfordExamples } from '../src/domain/oxford-examples'

const pool = validateOxfordDataset(JSON.parse(readFileSync(new URL('../public/data/oxford-5000.json', import.meta.url), 'utf8')))
const snapshot = () => JSON.parse(readFileSync(new URL('../public/data/oxford-5000-examples.json', import.meta.url), 'utf8'))

describe('bundled Oxford examples', () => {
  it('partitions the full word pool into covered and missing words and preserves real, attributed target sentences', () => {
    const pack = validateOxfordExamples(snapshot(), pool)
    expect(pack.coveredWordCount).toBe(4957)
    expect(pack.missingLemmas).toEqual([])
    expect(pack.coveredWordCount + pack.missingLemmas.length).toBe(4957)
    expect(pack.exampleCount).toBe(pack.words.reduce((count, word) => count + word.examples.length, 0))
    for (const word of pack.words.filter((_, index) => index % 100 === 0)) for (const example of word.examples) {
      const sentence = bundledSentence(word.lemma, example)
      expect(sentence.parts.map(part => part.text).join('')).toBe(example.text)
      expect(sentence.parts.some(part => part.target && part.lookup === word.lemma)).toBe(true)
      if (sentence.source?.name !== 'WordForge 自编例句（AI 生成）') expect(sentence.source?.licenseName).toMatch(/^(CC BY-SA 4\.0|CC BY 2\.0 FR|CC0 1\.0)$/)
    }
  }, 15000) // This artifact check parses and validates all 12,000+ bundled sentences.

  it('rejects stale pools, repeated words, invented target matches, missing credits and incorrect coverage', () => {
    const original = snapshot()
    const selected = original.words.slice(0, 4)
    const fixturePool = { ...pool, words: pool.words.filter(word => selected.some((row: { lemma: string }) => row.lemma === word.lemma)) }
    const base = { ...original, words: selected.slice(0, 3), wordCount: 4, coveredWordCount: 3,
      exampleCount: selected.slice(0, 3).reduce((count: number, word: { examples: unknown[] }) => count + word.examples.length, 0), missingLemmas: [selected[3].lemma] }
    for (const corrupt of [
      (pack: ReturnType<typeof snapshot>) => { pack.oxfordSourceSha256 = 'a'.repeat(64) },
      (pack: ReturnType<typeof snapshot>) => { pack.words.push(pack.words[0]) },
      (pack: ReturnType<typeof snapshot>) => { pack.words[0].examples[0].text = 'No target appears here.' },
      (pack: ReturnType<typeof snapshot>) => { pack.words[0].examples[0].source.licenseName = '' },
      (pack: ReturnType<typeof snapshot>) => { pack.missingLemmas.pop() },
      (pack: ReturnType<typeof snapshot>) => { pack.exampleCount++ },
    ]) {
      const pack = structuredClone(base)
      corrupt(pack)
      expect(() => validateOxfordExamples(pack, fixturePool)).toThrow('例句包')
    }
  })
})

describe('streamed example import', () => {
  it('filters quotations, unrelated and obsolete senses, keeps explicit inflections and reports uncovered words', () => {
    const directory = mkdtempSync(join(tmpdir(), 'wordforge-examples-'))
    try {
      const fixturePool = { ...pool, words: [{ lemma: 'meditate', entries: [{ partOfSpeech: 'verb' }] }, { lemma: 'absent', entries: [{ partOfSpeech: 'adjective' }] }] }
      const entry = { word: 'meditate', lang_code: 'en', pos: 'verb', forms: [{ form: 'meditated', tags: ['past'] }, { form: 'meditation', tags: ['derived'] }], senses: [
        { glosses: ['To think quietly.'], examples: [
          { type: 'example', text: 'She meditated yesterday.' },
          { type: 'example', text: 'I meditate every morning.' },
          { type: 'quotation', text: 'They meditate after work.' },
          { type: 'example', ref: 'A copyrighted book', text: 'They meditate at home.' },
          { type: 'example', text: 'Meditation helps me think.' },
          { type: 'example', text: 'Meditate-related work is useful.' },
        ] },
        { glosses: ['Old sense.'], tags: ['obsolete'], examples: [{ type: 'example', text: 'We meditate in this obsolete example.' }] },
      ] }
      const input = join(directory, 'input.jsonl.gz'), poolPath = join(directory, 'pool.json')
      const output = join(directory, 'pack.json'), report = join(directory, 'report.json')
      writeFileSync(input, gzipSync([entry, { ...entry, lang_code: 'fr' }].map(value => JSON.stringify(value)).join('\n')))
      writeFileSync(poolPath, JSON.stringify(fixturePool))
      const args = ['scripts/import-oxford-examples.py', input, '--pool', poolPath, '--output', output, '--report', report]
      const result = spawnSync('python3', args, { encoding: 'utf8' })
      expect(result.status, result.stderr).toBe(0)
      const pack = JSON.parse(readFileSync(output, 'utf8'))
      expect(pack.coveredWordCount).toBe(1)
      expect(pack.exampleCount).toBe(2)
      expect(pack.words[0].examples.map((example: { text: string }) => example.text)).toEqual(['I meditate every morning.', 'She meditated yesterday.'])
      expect(pack.words[0].examples[1].forms).toEqual(['meditated'])
      expect(pack.missingLemmas).toEqual(['absent'])
      expect(JSON.parse(readFileSync(report, 'utf8')).missingLemmas).toEqual(['absent'])
      const previous = readFileSync(output, 'utf8')
      writeFileSync(input, gzipSync('invalid JSON'))
      expect(spawnSync('python3', args).status).not.toBe(0)
      expect(readFileSync(output, 'utf8')).toBe(previous)
      const compressed = gzipSync(JSON.stringify(entry))
      writeFileSync(input, compressed.subarray(0, compressed.length - 8))
      expect(spawnSync('python3', args).status).not.toBe(0)
      expect(readFileSync(output, 'utf8')).toBe(previous)
    } finally { rmSync(directory, { recursive: true, force: true }) }
  })

  it('fills only missing words from the attributed corpus, recognizes phrases and preserves individual licenses', () => {
    const directory = mkdtempSync(join(tmpdir(), 'wordforge-corpus-'))
    try {
      const input = join(directory, 'sentences.tsv.bz2'), cc0 = join(directory, 'cc0.tsv.bz2')
      const bundle = join(directory, 'pack.json'), report = join(directory, 'report.json')
      const fixture = {
        [input]: [
          ['11', 'eng', 'She was absent from school all last week.', 'Alice', '2020-01-01', '2020-01-01'],
          ['42', 'eng', 'They were absent from the meeting yesterday morning.', 'Bob', '2020-01-01', '2020-01-01'],
          ['43', 'eng', 'That price includes a five per cent discount.', 'Alice', '2020-01-01', '2020-01-01'],
          ['44', 'eng', 'Absent-related tasks are handled by another team.', 'Alice', '2020-01-01', '2020-01-01'],
          ['45', 'eng', 'She was absent yesterday.', '\\N', '2020-01-01', '2020-01-01'],
          ['46', 'eng', 'I meditate every morning.', 'Alice', '2020-01-01', '2020-01-01'],
        ].map(fields => fields.join('\t')).join('\n'),
        [cc0]: ['42', 'eng', 'They were absent from the meeting yesterday morning.', '2020-01-01'].join('\t'),
      }
      const prepare = spawnSync('python3', ['-c', 'import bz2,json,sys; from pathlib import Path; data=json.load(sys.stdin); [Path(path).write_bytes(bz2.compress(text.encode())) for path,text in data.items()]'], { input: JSON.stringify(fixture), encoding: 'utf8' })
      expect(prepare.status, prepare.stderr).toBe(0)
      const original = { lemma: 'meditate', examples: [{ text: 'Existing sentence kept unchanged.' }] }
      writeFileSync(bundle, JSON.stringify({ version: 1, words: [original], wordCount: 3, coveredWordCount: 1, exampleCount: 1, missingLemmas: ['absent', 'per cent'] }))
      const args = ['scripts/fill-oxford-examples.py', input, '--cc0', cc0, '--snapshot-date', '2026-11-07', '--bundle', bundle, '--report', report]
      const result = spawnSync('python3', args, { encoding: 'utf8' })
      expect(result.status, result.stderr).toBe(0)
      const pack = JSON.parse(readFileSync(bundle, 'utf8'))
      expect(pack.missingLemmas).toEqual([])
      expect(pack.coveredWordCount).toBe(3)
      expect(pack.words.find((word: { lemma: string }) => word.lemma === 'meditate')).toEqual(original)
      const absent = pack.words.find((word: { lemma: string }) => word.lemma === 'absent')
      expect(absent.examples).toHaveLength(2)
      expect(absent.examples.map((example: { source: { author: string; licenseName: string } }) => [example.source.author, example.source.licenseName])).toEqual([['Alice', 'CC BY 2.0 FR'], ['Bob', 'CC0 1.0']])
      expect(absent.examples[0].source.url).toBe('https://tatoeba.org/en/sentences/show/11')
      expect(pack.words.find((word: { lemma: string }) => word.lemma === 'per cent').examples[0].text).toContain('per cent')
      expect(pack.supplements[0].coveredWordCount).toBe(2)
      expect(pack.supplements[0].sha256).toMatch(/^[a-f0-9]{64}$/)
      const previous = readFileSync(bundle, 'utf8')
      expect(spawnSync('python3', args).status).toBe(0)
      expect(readFileSync(bundle, 'utf8')).toBe(previous)
    } finally { rmSync(directory, { recursive: true, force: true }) }
  })
})
