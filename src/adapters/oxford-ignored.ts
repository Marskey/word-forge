import { normalizeLemma } from '../domain/learning'

type IgnoreStorage = Pick<Storage, 'getItem' | 'setItem'>

export function oxfordIgnoredKey(scope: string): string {
  if (!scope.trim()) throw new Error('忽略记录缺少账号。')
  return `wordforge-oxford-ignored-v1:${scope}`
}

export function readIgnoredOxford(scope: string, storage: Pick<Storage, 'getItem'> = localStorage): Set<string> {
  try {
    const raw = storage.getItem(oxfordIgnoredKey(scope))
    if (raw === null) return new Set()
    const words: unknown = JSON.parse(raw)
    if (!Array.isArray(words) || words.some(word => typeof word !== 'string' || !word.trim() || word.length > 100)) throw new Error('Invalid ignored words')
    return new Set(words.map(normalizeLemma))
  } catch (cause) { throw new Error('无法读取忽略记录，请检查浏览器存储。', { cause }) }
}

export function ignoreOxfordWord(scope: string, lemma: string, storage: IgnoreStorage = localStorage): Set<string> {
  try {
    const word = normalizeLemma(lemma)
    if (!word || word.length > 100) throw new Error('Invalid ignored word')
    // Merge the latest saved ignores before adding this word.
    const words = readIgnoredOxford(scope, storage)
    words.add(word)
    storage.setItem(oxfordIgnoredKey(scope), JSON.stringify([...words].sort()))
    return words
  } catch (cause) { throw new Error('未能保存忽略记录，请检查浏览器存储后重试。', { cause }) }
}
