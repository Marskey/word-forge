import { describe, expect, it } from 'vitest'
import { ignoreOxfordWord, oxfordIgnoredKey, readIgnoredOxford } from '../src/adapters/oxford-ignored'

function storage() {
  const values = new Map<string, string>()
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) } }
}

describe('persistent Oxford ignores', () => {
  it('keeps ignored words across reads, normalizing and deduplicating spellings', () => {
    const local = storage()
    expect(readIgnoredOxford('one', local)).toEqual(new Set())
    ignoreOxfordWord('one', ' MEDITATE ', local)
    ignoreOxfordWord('one', 'meditate', local)
    expect(readIgnoredOxford('one', local)).toEqual(new Set(['meditate']))
  })
  it('isolates accounts and merges changes made by other tabs', () => {
    const local = storage()
    ignoreOxfordWord('one', 'meditate', local)
    ignoreOxfordWord('two', 'commute', local)
    local.setItem(oxfordIgnoredKey('one'), JSON.stringify(['meditate', 'dedicate']))
    expect(ignoreOxfordWord('one', 'ability', local)).toEqual(new Set(['meditate', 'dedicate', 'ability']))
    expect(readIgnoredOxford('two', local)).toEqual(new Set(['commute']))
  })
  it('does not silently replace existing ignores after corrupt data or a failed write', () => {
    const local = storage()
    ignoreOxfordWord('one', 'meditate', local)
    const fail = { getItem: local.getItem, setItem: () => { throw new Error('quota') } }
    expect(() => ignoreOxfordWord('one', 'commute', fail)).toThrow('未能保存忽略记录')
    expect(readIgnoredOxford('one', local)).toEqual(new Set(['meditate']))
    for (const raw of ['broken', '{}', '[1]', '[""]']) {
      local.setItem(oxfordIgnoredKey('one'), raw)
      expect(() => ignoreOxfordWord('one', 'commute', local)).toThrow('未能保存忽略记录')
      expect(local.getItem(oxfordIgnoredKey('one'))).toBe(raw)
    }
  })
})
