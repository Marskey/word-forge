import { expect, it } from 'vitest'
import { commonTags, parseTags, suggestedTags } from '../src/domain/tags'

it('normalizes typed and selected tags without losing Chinese or custom tags', () => {
  expect(parseTags(' Daily, work，DAILY; 自选；game , ')).toEqual(['daily', 'work', '自选', 'game'])
})

it('prioritizes personal frequently used tags, counts each word once and retains selections outside the suggested list', () => {
  const words = [{ tags: ['z-custom', 'z-custom', 'one-off'] }, { tags: ['z-custom', 'a-custom'] }, { tags: ['A-CUSTOM', 'a-custom'] }, { tags: ['a-custom'] }]
  const suggestions = suggestedTags(words, ['my selection', 'daily'])
  expect(suggestions.slice(0, 4)).toEqual(['my selection', 'daily', 'a-custom', 'z-custom'])
  expect(new Set(suggestions).size).toBe(suggestions.length)
  expect(suggestions).toEqual(expect.arrayContaining(commonTags))
  expect(suggestedTags([], [])).toEqual(commonTags)
})
