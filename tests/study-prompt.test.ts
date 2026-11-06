import { describe, expect, it } from 'vitest'
import { maskStudyAnswer } from '../src/domain/study-prompt'

describe('spelling prompt answer masking', () => {
  it('masks repeated answers regardless of case without hiding unrelated substrings', () => {
    expect(maskStudyAnswer('Dedicated: a DEDICATED server is dedicated to a task; undedicated.', 'dedicated')).toBe('____: a ____ server is ____ to a task; undedicated.')
  })
  it('handles phrases, punctuation, Chinese surroundings and literal regex characters', () => {
    expect(maskStudyAnswer('To give  up; GIVE UP.', 'give up')).toBe('To ____; ____.')
    expect(maskStudyAnswer('意为dedicated专用的', 'dedicated')).toBe('意为____专用的')
    expect(maskStudyAnswer("The word a.b isn't axb.", 'a.b')).toBe("The word ____ isn't axb.")
  })
  it('preserves ordinary hints and tolerates missing legacy content', () => {
    expect(maskStudyAnswer('To think quietly and deeply.', 'meditate')).toBe('To think quietly and deeply.')
    expect(maskStudyAnswer('', 'meditate')).toBe('')
    expect(maskStudyAnswer('Keep this text.', '')).toBe('Keep this text.')
  })
})
