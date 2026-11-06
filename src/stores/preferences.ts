import { ref } from 'vue'

export type PronunciationSource = 'wiktionary' | 'merriam-webster'
export type AudioMode = 'prefer-recording' | 'recording-only' | 'tts'
export interface Preferences { pronunciationSource: PronunciationSource; audioMode: AudioMode; showEnglishDefinitions: boolean; showExampleTranslations: boolean }
const key = 'wordforge-preferences-v1'
const defaults: Preferences = { pronunciationSource: 'wiktionary', audioMode: 'prefer-recording', showEnglishDefinitions: false, showExampleTranslations: false }

function load(): Preferences {
  if (typeof window === 'undefined') return { ...defaults }
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? '{}') as Partial<Preferences>
    return {
      pronunciationSource: raw.pronunciationSource === 'merriam-webster' ? raw.pronunciationSource : defaults.pronunciationSource,
      audioMode: raw.audioMode === 'recording-only' || raw.audioMode === 'tts' ? raw.audioMode : defaults.audioMode,
      // Previous Chinese-visibility preferences no longer hide the primary
      // meaning. Preserve audio/translation choices and default English closed.
      showEnglishDefinitions: raw.showEnglishDefinitions === true,
      showExampleTranslations: raw.showExampleTranslations === true,
    }
  } catch { return { ...defaults } }
}

export const preferences = ref(load())
export function savePreferences(value: Preferences): boolean {
  preferences.value = { ...value }
  try { localStorage.setItem(key, JSON.stringify(value)); return true }
  catch { return false }
}
