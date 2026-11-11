export const commonTags = ['daily', 'work', 'game', 'backend', 'debugging', 'network', 'database', 'performance', 'reading', 'travel']

export function parseTags(value: string): string[] {
  return [...new Set(value.split(/[,，;；]/).map(tag => tag.trim().toLowerCase()).filter(Boolean))]
}

export function suggestedTags(words: readonly { tags: string[] }[], selected: string[]): string[] {
  const counts = new Map<string, number>()
  for (const word of words) for (const tag of new Set(word.tags.map(tag => tag.trim().toLowerCase()).filter(Boolean))) {
    counts.set(tag, (counts.get(tag) ?? 0) + 1)
  }
  const frequent = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([tag]) => tag)
  return [...new Set([...selected, ...frequent.slice(0, 8), ...commonTags])]
}
