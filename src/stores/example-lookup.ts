import { ref } from 'vue'
import { normalizeLemma } from '../domain/learning'

export const exampleLookupLemma = ref('')

export function openExampleLookup(lemma: string) {
  exampleLookupLemma.value = normalizeLemma(lemma)
}
