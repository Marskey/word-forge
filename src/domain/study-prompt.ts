// Definitions occasionally repeat the answer (for example, “past tense of …”).
// Keep that spelling out of the prompt, including accessible text.
export function maskStudyAnswer(text: string, lemma: string): string {
  const escaped = lemma.trim().split(/\s+/).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+')
  if (!escaped) return text
  return text.replace(new RegExp(`(^|[^\\p{Script=Latin}\\p{N}_])${escaped}(?=$|[^\\p{Script=Latin}\\p{N}_])`, 'giu'), '$1____')
}
