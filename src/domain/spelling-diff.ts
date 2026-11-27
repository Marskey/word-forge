export interface SpellingPart {
  kind: 'match' | 'replace' | 'extra' | 'missing'
  answer: string
  expected: string
}

export function spellingDiff(answer: string, expected: string): SpellingPart[] {
  const typed = Array.from(answer.trim())
  const target = Array.from(expected.trim())
  const typedLower = typed.map(char => char.toLowerCase())
  const targetLower = target.map(char => char.toLowerCase())
  const distance = Array.from({ length: typed.length + 1 }, () => new Uint16Array(target.length + 1))
  const matches = (i: number, j: number) => typedLower[i] === targetLower[j]
  const canSwap = (i: number, j: number) => i + 1 < typed.length && j + 1 < target.length &&
    matches(i, j + 1) && matches(i + 1, j)

  // Compare suffixes so one missing or extra character doesn't shift the remaining matches.
  for (let i = typed.length; i >= 0; i--) {
    const row = distance[i]!
    const next = distance[i + 1]
    for (let j = target.length; j >= 0; j--) {
      if (!next) row[j] = target.length - j
      else if (j === target.length) row[j] = typed.length - i
      else if (matches(i, j)) row[j] = next[j + 1]!
      else {
        row[j] = 1 + Math.min(next[j + 1]!, next[j]!, row[j + 1]!)
        if (canSwap(i, j)) row[j] = Math.min(row[j]!, 1 + distance[i + 2]![j + 2]!)
      }
    }
  }

  const parts: SpellingPart[] = []
  let i = 0
  let j = 0
  function append(kind: SpellingPart['kind'], answerCount: number, expectedCount: number) {
    const answer = typed.slice(i, i + answerCount).join('')
    const expected = target.slice(j, j + expectedCount).join('')
    const previous = parts.at(-1)
    if (previous?.kind === kind) {
      previous.answer += answer
      previous.expected += expected
    } else {
      parts.push({ kind, answer, expected })
    }
    i += answerCount
    j += expectedCount
  }

  while (i < typed.length || j < target.length) {
    const cost = distance[i]![j]!
    if (i < typed.length && j < target.length && matches(i, j)) append('match', 1, 1)
    else if (canSwap(i, j) && cost === 1 + distance[i + 2]![j + 2]!) append('replace', 2, 2)
    else if (i < typed.length && j < target.length && cost === 1 + distance[i + 1]![j + 1]!) append('replace', 1, 1)
    else if (i < typed.length && cost === 1 + distance[i + 1]![j]!) append('extra', 1, 0)
    else append('missing', 0, 1)
  }
  return parts
}
