import type { LearningContentResult } from '../../server/learning-content'
import type { WordSense } from '../domain/content'
import type { Word } from '../domain/models'
import { sensePriorityFor, sensesFor, withPrimarySense } from '../domain/senses'
import { AiRequestError, mergeSensePriorities } from './learning-content'

export interface PriorityBatchProgress {
  total: number
  done: number
  saved: number
  skipped: number
  current: string
  failures: { wordId: string; lemma: string; message: string }[]
}
interface PriorityBatchOptions {
  getWord(id: string): Word | undefined
  assess(lemma: string, senses: WordSense[], signal: AbortSignal): Promise<LearningContentResult>
  save(word: Word, senses: WordSense[]): Promise<unknown>
  signal: AbortSignal
  onProgress?(progress: PriorityBatchProgress): void
}

export function needsPriorityAssessment(word: Word): boolean {
  return sensesFor(word).some(sense => !sensePriorityFor(sense))
}

export async function assessWordPriorities(words: Word[], options: PriorityBatchOptions) {
  const progress: PriorityBatchProgress = { total: words.length, done: 0, saved: 0, skipped: 0, current: '', failures: [] }
  const publish = () => options.onProgress?.({ ...progress, failures: [...progress.failures] })
  let stopError = ''
  publish()
  for (const target of words) {
    if (options.signal.aborted) break
    const current = options.getWord(target.id)
    if (!current || !needsPriorityAssessment(current)) {
      progress.skipped++; progress.done++; publish(); continue
    }
    // Detach from the reactive library before awaiting generation or syncing.
    const original = JSON.parse(JSON.stringify(current)) as Word
    const senses = sensesFor(original)
    const pending = senses.filter(sense => !sensePriorityFor(sense))
    progress.current = original.lemma
    publish()
    let saving = false
    try {
      const result = await options.assess(original.lemma, pending, options.signal)
      options.signal.throwIfAborted()
      const evaluated = mergeSensePriorities(pending, result)
      if (evaluated.some(sense => !sensePriorityFor(sense))) throw new Error('部分词义的学习优先级无效或与原释义不匹配，请重试。')
      const latest = options.getWord(original.id)
      if (!latest || JSON.stringify(latest) !== JSON.stringify(original)) throw new Error('此单词在评估期间已被修改或删除，已保留最新内容，请重试。')
      const byId = new Map(evaluated.map(sense => [sense.id, sense]))
      const next = senses.map(sense => byId.get(sense.id) ?? sense)
      options.signal.throwIfAborted()
      saving = true
      const word = withPrimarySense({ ...original, senses: next })
      await options.save(word, word.senses)
      // An already-started save may finish after cancellation; count its commit.
      progress.saved++
    } catch (error) {
      if (options.signal.aborted) break
      const message = error instanceof Error ? error.message : '评估或保存失败，请重试。'
      progress.failures.push({ wordId: original.id, lemma: original.lemma, message })
      if (saving || error instanceof TypeError || (error instanceof AiRequestError && ([401, 402, 403, 429, 503].includes(error.status)
        || ['ai-provider-auth', 'ai-provider-quota', 'ai-provider-unavailable', 'ai-request-failed'].includes(error.code ?? '')))) stopError = message
    }
    progress.done++
    publish()
    if (stopError) break
  }
  progress.current = ''
  publish()
  return { ...progress, cancelled: options.signal.aborted, stopError }
}
