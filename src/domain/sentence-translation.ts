export const sentenceTranslationVersion = 'discovery-translation-v1'
export interface SentenceTranslation { text: string; translation: string; model: string; promptVersion: string }

export function validSentenceTranslation(value: unknown, sentence: string): value is SentenceTranslation {
  if (!value || typeof value !== 'object') return false
  const result = value as Partial<SentenceTranslation>
  return result.text === sentence && typeof result.translation === 'string' && result.translation.length <= 4000
    && /[\u3400-\u9fff]/.test(result.translation) && typeof result.model === 'string' && Boolean(result.model.trim())
    && result.promptVersion === sentenceTranslationVersion
}
