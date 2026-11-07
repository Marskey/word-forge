export interface MwPhoneticReference { lemma: string; notation: 'mw'; transcription: string }

// This validates the notation/shape, not linguistic correctness. AI output
// must always remain labelled as a reference, never an official MW entry.
export function validMwReference(value: unknown, lemma: string): value is MwPhoneticReference {
  if (!value || typeof value !== 'object') return false
  const result = value as MwPhoneticReference
  return result.lemma === lemma && result.notation === 'mw' && typeof result.transcription === 'string' &&
    result.transcription.length >= 2 && result.transcription.length <= 150 &&
    /^(?:[a-zāēīōȯüäəŋˈˌ() -]|u\u0307|t\u035fh)+$/u.test(result.transcription) &&
    /[a-z]/.test(result.transcription) && /[aeiouāēīōȯüäə]/.test(result.transcription) &&
    !/^[- ]|[- ]$/.test(result.transcription)
}
