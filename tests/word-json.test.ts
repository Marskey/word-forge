import { describe, expect, it } from 'vitest'
import { formatWordJson, parseWordJson, type EditorWord } from '../src/domain/word-json'
import { fullBackupDraft } from './fixtures/backup'

const empty: EditorWord = { lemma: '', phonetic: '', tags: [], senses: [] }
const current = { ...fullBackupDraft, senses: fullBackupDraft.senses!.map(sense => ({
  ...sense, personalExamples: [{ id: 'mine', text: 'I meditate.', translation: '我冥想。' }],
})) }

describe('word editor JSON', () => {
  it('accepts a fenced single sense and normalizes the lemma and tags', () => {
    const word = parseWordJson('```json\n{"lemma":" Roll  Back ","definition":"undo a change","tags":["Work","work"]}\n```', empty)
    expect(word).toMatchObject({ lemma: 'roll back', senses: [{ definition: 'undo a change' }], tags: ['work'] })
  })

  it('round trips editable data without exposing IDs, sources or recordings', () => {
    const text = formatWordJson(current)
    expect(text).not.toMatch(/"id"|sources|recordingUrl|pronunciation/)
    expect(parseWordJson(text, current)).toEqual({
      lemma: current.lemma, phonetic: current.phonetic, tags: current.tags, senses: current.senses,
    })
  })

  it('merges by sense, marking only changed text and keeping omitted senses and examples', () => {
    const word = parseWordJson('{"senses":[{"meaningZh":"静思"}]}', current)
    expect(word.senses[0]!.sources.meaningZh?.modified).toBe(true)
    expect(current.senses[0]!.sources.meaningZh?.modified).toBeUndefined()
    expect(word.senses[0]!.personalExamples).toEqual(current.senses[0]!.personalExamples)
    expect(word.senses[1]).toEqual(current.senses[1])
    expect(word.tags).toEqual(current.tags)
  })

  it('does not carry another word’s fields or metadata into a new lemma', () => {
    const word = parseWordJson('{"lemma":"defer","meaningZh":"推迟"}', current)
    expect(word).toMatchObject({ phonetic: '', tags: [], senses: [{ meaningZh: '推迟', definition: '', sources: {} }] })
    expect(word.senses[0]!.id).not.toBe(current.senses[0]!.id)
    expect(word.senses[0]!.personalExamples).toBeUndefined()
  })

  it.each([
    ['{oops', 'JSON 格式'], ['[]', '对象'], ['{}', 'JSON 数据'], ['{"lemma":"123"}', '英文单词'],
    ['{"tags":["ok",1]}', 'tags[1]'], ['{"senses":[]}', '非空数组'], ['{"senses":[null]}', 'senses[0]'],
    ['{"senses":[{"definition":false}]}', 'senses[0].definition'], ['{"senses":[{"id":"mw-local:x"}]}', 'senses[0].id'],
    ['{"personalExamples":[{"translation":"译文"}]}', 'personalExamples[0].text'], ['{"sources":{}}', 'sources'],
    ['{"definition":"one","senses":[{}]}', '词义字段'], [JSON.stringify({ phonetic: 'a'.repeat(201) }), '内容过长'],
  ])('rejects %s', (input, message) => {
    expect(() => parseWordJson(input, current)).toThrow(message)
  })
})
