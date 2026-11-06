import { ref } from 'vue'

export type PronunciationSource = 'wiktionary' | 'merriam-webster'
export type AudioMode = 'prefer-recording' | 'recording-only' | 'tts'
export interface Preferences { pronunciationSource: PronunciationSource; audioMode: AudioMode }
const key = 'wordforge-preferences-v1'
const defaults: Preferences = { pronunciationSource: 'wiktionary', audioMode: 'prefer-recording' }

function load(): Preferences {
  if (typeof window === 'undefined') return { ...defaults }
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? '{}') as Partial<Preferences>
    return {
      pronunciationSource: raw.pronunciationSource === 'merriam-webster' ? raw.pronunciationSource : defaults.pronunciationSource,
      audioMode: raw.audioMode === 'recording-only' || raw.audioMode === 'tts' ? raw.audioMode : defaults.audioMode,
    }
  } catch { return { ...defaults } }
}

export const preferences = ref(load())
export function savePreferences(value: Preferences): boolean {
  preferences.value = { ...value }
  try { localStorage.setItem(key, JSON.stringify(value)); return true }
  catch { return false }
}
