import { describe, expect, it, vi } from 'vitest'
import type { LearningContentResult } from '../server/learning-content'
import { AiRequestError, mergeSensePriorities } from '../src/adapters/learning-content'
import { assessWordPriorities, needsPriorityAssessment } from '../src/adapters/priority-batch'
import { LocalRepository } from '../src/adapters/database'
import type { WordSense } from '../src/domain/content'
import type { Word } from '../src/domain/models'
import { sensePriorityFor, sensesFor } from '../src/domain/senses'

function word(lemma: string): Word {
  return { id: lemma, lemma, meaningZh: '自己的中文', definition: 'An existing meaning.', partOfSpeech: 'noun',
    exampleText: 'A personal example.', exampleTranslation: '自己的例句译文', phonetic: '', tags: ['personal'], contentSource: 'user',
    createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z', archivedAt: null,
    senses: [{ id: `${lemma}-one`, partOfSpeech: 'noun', definition: 'An existing meaning.', meaningZh: '自己的中文',
      exampleText: 'A personal example.', exampleTranslation: '自己的例句译文', sources: { meaningZh: { name: 'MyMemory 自动翻译', url: 'https://mymemory.translated.net/', modified: true } } }] }
}
function output(_lemma: string, senses: WordSense[]): LearningContentResult {
  return { senses: senses.map(sense => ({ ...sense, definition: sense.definition || 'A supplied English meaning.',
    partOfSpeech: sense.partOfSpeech || 'noun', exampleText: sense.exampleText || 'A supplied example.', priority: 'core' })), model: 'bulk-test', promptVersion: 'priority-v1' }
}
function harness(words: Word[]) {
  const data = new Map(words.map(item => [item.id, item]))
  const controller = new AbortController()
  const assess = vi.fn(async (lemma: string, senses: WordSense[]) => output(lemma, senses))
  const save = vi.fn(async (original: Word, senses: WordSense[]) => {
    data.set(original.id, { ...original, senses, updatedAt: '2026-11-02T00:00:00.000Z' })
  })
  const options = { getWord: (id: string) => data.get(id), assess, save, signal: controller.signal }
  return { data, controller, assess, save, options }
}

describe('one-click assessment of existing words', () => {
  it('saves the preferred sense as the primary meaning and retains every original sense', async () => {
    const original = word('flat')
    original.senses!.push({ id: 'apartment', partOfSpeech: 'noun', definition: 'An apartment.', meaningZh: '公寓',
      exampleText: 'She rents a flat.', exampleTranslation: '她租了一套公寓。', sources: {} })
    const before = structuredClone(original)
    const state = harness([original])
    state.assess.mockImplementationOnce(async (lemma, senses) => ({ ...output(lemma, senses), senses: senses.map(sense => ({ ...sense,
      priority: sense.id === 'apartment' ? 'core' : 'specialized' })) }))
    expect(await assessWordPriorities([original], state.options)).toMatchObject({ saved: 1, failures: [] })
    const saved = state.data.get(original.id)!
    expect(saved).toMatchObject({ meaningZh: '公寓', definition: 'An apartment.', exampleText: 'She rents a flat.', exampleTranslation: '她租了一套公寓。' })
    expect(saved.senses!.map(sense => sense.id)).toEqual(['apartment', 'flat-one'])
    expect(saved.senses!.find(sense => sense.id === 'flat-one')).toMatchObject(before.senses![0]!)
    expect(original).toEqual(before)
  })

  it('updates only missing priorities, including archived words, without changing saved text', async () => {
    const first = word('flat'), archived = { ...word('meditate'), archivedAt: '2026-11-01T01:00:00.000Z' }
    const already = word('guard')
    already.senses = mergeSensePriorities(already.senses!, output(already.lemma, already.senses!))
    first.senses!.push({ ...already.senses![0]!, id: 'already-ranked' })
    const state = harness([first, archived, already])
    const progress = vi.fn()
    const result = await assessWordPriorities([first, archived, already], { ...state.options, onProgress: progress })
    expect(result).toMatchObject({ total: 3, done: 3, saved: 2, skipped: 1, failures: [], cancelled: false })
    expect(state.assess.mock.calls.map(([lemma]) => lemma)).toEqual(['flat', 'meditate'])
    expect(state.assess.mock.calls[0]![1]).toHaveLength(1)
    expect(state.data.get('flat')).toMatchObject({ ...first, updatedAt: expect.any(String) })
    expect(state.data.get('meditate')).toMatchObject({ ...archived, updatedAt: expect.any(String) })
    expect(needsPriorityAssessment(state.data.get('flat')!)).toBe(false)
    expect(state.data.get('flat')!.senses![1]).toEqual(first.senses![1])
    expect(progress.mock.lastCall?.[0]).toMatchObject({ done: 3, saved: 2, current: '' })
    const again = await assessWordPriorities([...state.data.values()], state.options)
    expect(again).toMatchObject({ saved: 0, skipped: 3 })
    expect(state.assess).toHaveBeenCalledTimes(2)
  })

  it('retains the manually chosen primary sense when AI recommends a different one', async () => {
    const original = word('flat')
    original.senses![0]!.isPrimary = true
    original.senses!.push({ ...original.senses![0]!, id: 'apartment', isPrimary: false, meaningZh: '公寓' })
    const state = harness([original])
    state.assess.mockImplementationOnce(async (lemma, senses) => ({ ...output(lemma, senses), senses: senses.map(sense => ({ ...sense,
      priority: sense.id === 'apartment' ? 'core' : 'specialized' })) }))
    expect(await assessWordPriorities([original], state.options)).toMatchObject({ saved: 1, failures: [] })
    expect(state.data.get(original.id)).toMatchObject({ meaningZh: '自己的中文', senses: [{ id: 'flat-one', isPrimary: true }, { id: 'apartment' }] })
  })

  it('can assess Chinese-only legacy words without filling or rewriting any text', async () => {
    const legacy = { ...word('flat'), senses: undefined, definition: '', partOfSpeech: '', exampleText: '', exampleTranslation: '' }
    const state = harness([legacy])
    const result = await assessWordPriorities([legacy], state.options)
    expect(result.saved).toBe(1)
    const saved = state.data.get('flat')!
    expect(saved).toMatchObject({ ...legacy, senses: expect.any(Array), updatedAt: expect.any(String) })
    expect(saved.senses![0]).toMatchObject({ id: 'legacy', definition: '', partOfSpeech: '', meaningZh: '自己的中文', exampleText: '', exampleTranslation: '',
      learningPriority: { level: 'core', definition: '', partOfSpeech: '', meaningZh: '自己的中文' } })
    expect(sensePriorityFor({ ...saved.senses![0]!, meaningZh: '改成另一个意思' })).toBeUndefined()
  })

  it('continues after a word fails and retries only the unfinished word', async () => {
    const words = [word('flat'), word('meditate')]
    const state = harness(words)
    state.assess.mockRejectedValueOnce(new Error('这个词的返回格式错误'))
    expect(await assessWordPriorities(words, state.options)).toMatchObject({ saved: 1, done: 2, failures: [{ lemma: 'flat' }] })
    expect(await assessWordPriorities([...state.data.values()], state.options)).toMatchObject({ saved: 1, skipped: 1, failures: [] })
    expect(state.assess.mock.calls.map(([lemma]) => lemma)).toEqual(['flat', 'meditate', 'flat'])
  })

  it.each([401, 402, 403, 429, 503])('stops after an authorization, quota or configuration error: %s', async status => {
    const words = [word('flat'), word('meditate')]
    const state = harness(words)
    state.assess.mockRejectedValueOnce(new AiRequestError('账号或配置需要处理', status))
    expect(await assessWordPriorities(words, state.options)).toMatchObject({ saved: 0, done: 1, stopError: '账号或配置需要处理' })
    expect(state.assess).toHaveBeenCalledTimes(1)
    expect(state.save).not.toHaveBeenCalled()
  })

  it('does not save an in-flight response after cancellation or account-change cancellation', async () => {
    const words = [word('flat'), word('meditate')]
    const state = harness(words)
    state.assess.mockImplementationOnce(async (lemma, senses) => { state.controller.abort(); return output(lemma, senses) })
    expect(await assessWordPriorities(words, state.options)).toMatchObject({ saved: 0, cancelled: true, failures: [] })
    expect(state.save).not.toHaveBeenCalled()
    expect(state.assess).toHaveBeenCalledTimes(1)
  })

  it.each(['ai-provider-auth', 'ai-provider-quota', 'ai-provider-unavailable', 'ai-request-failed'])('stops global upstream failures returned as 502: %s', async code => {
    const words = [word('flat'), word('meditate')], state = harness(words)
    state.assess.mockRejectedValueOnce(new AiRequestError('DeepSeek 暂不可用', 502, code))
    expect(await assessWordPriorities(words, state.options)).toMatchObject({ saved: 0, done: 1, stopError: 'DeepSeek 暂不可用' })
    expect(state.assess).toHaveBeenCalledTimes(1)
  })

  it('stops when saving fails so it does not spend AI requests on further unsavable words', async () => {
    const words = [word('flat'), word('meditate')], state = harness(words)
    state.save.mockRejectedValueOnce(new Error('云端保存失败'))
    expect(await assessWordPriorities(words, state.options)).toMatchObject({ saved: 0, stopError: '云端保存失败' })
    expect(state.assess).toHaveBeenCalledTimes(1)
    expect(needsPriorityAssessment(state.data.get('flat')!)).toBe(true)
  })

  it('counts a save that commits while stopping and does not start another word', async () => {
    const words = [word('flat'), word('meditate')]
    const state = harness(words)
    state.save.mockImplementationOnce(async (original, senses) => {
      state.data.set(original.id, { ...original, senses })
      state.controller.abort()
    })
    expect(await assessWordPriorities(words, state.options)).toMatchObject({ saved: 1, done: 1, cancelled: true })
    expect(state.assess).toHaveBeenCalledTimes(1)
    expect(needsPriorityAssessment(state.data.get('flat')!)).toBe(false)
  })

  it('protects edits made during generation even if their timestamp has not changed', async () => {
    const original = word('flat'), state = harness([original])
    state.assess.mockImplementationOnce(async (lemma, senses) => {
      state.data.set(original.id, { ...original, meaningZh: '另一个设备的新修改' })
      return output(lemma, senses)
    })
    const result = await assessWordPriorities([original], state.options)
    expect(result.failures[0]?.message).toContain('已被修改或删除')
    expect(state.data.get('flat')?.meaningZh).toBe('另一个设备的新修改')
    expect(state.save).not.toHaveBeenCalled()
  })

  it('does not save a partially assessed word or a rewritten source definition', async () => {
    for (const corrupt of ['missing', 'rewrite']) {
      const original = word('flat'), state = harness([original])
      state.assess.mockImplementationOnce(async (lemma, senses) => {
        const result = output(lemma, senses)
        if (corrupt === 'missing') result.senses = []
        else result.senses[0]!.definition = 'A different meaning.'
        return result
      })
      expect(await assessWordPriorities([original], state.options)).toMatchObject({ saved: 0, failures: [{ lemma: 'flat' }] })
      expect(state.save).not.toHaveBeenCalled()
    }
  })

  it('persists priorities without changing IDs, card schedules, review history or provenance', async () => {
    const repository = new LocalRepository(`batch-priority-${crypto.randomUUID()}`)
    try {
      const original = await repository.saveWord(word('flat'))
      const first = await repository.snapshot()
      const card = first.cards.find(card => card.cardType === 'spelling')!
      await repository.review({ id: crypto.randomUUID(), cardId: card.id, expectedVersion: 0, rating: 3, isCorrect: true,
        answerText: 'flat', responseMs: 100, reviewedAt: new Date().toISOString() })
      const before = await repository.snapshot()
      const state = harness([original])
      const result = await assessWordPriorities([original], { ...state.options, save: (word, senses) => repository.saveWord({ ...word, senses }, word.id, word.updatedAt) })
      expect(result.saved).toBe(1)
      const after = await repository.snapshot()
      expect(after.cards).toEqual(before.cards)
      expect(after.events).toEqual(before.events)
      expect(after.words[0]?.senses).toMatchObject(sensesFor(original))
      expect(after.words[0]?.id).toBe(original.id)
      expect(needsPriorityAssessment(after.words[0]!)).toBe(false)
    } finally { await repository.close() }
  })
})
