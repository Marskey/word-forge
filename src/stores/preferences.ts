import { ref } from 'vue'
import { defaultAudioLeadInMs, normalizeAudioLeadInMs } from '../domain/audio-playback'

export type PronunciationSource = 'wiktionary' | 'merriam-webster'
export type AudioMode = 'prefer-recording' | 'recording-only' | 'tts'
export type InterfaceLanguage = 'zh-CN' | 'en'
export interface Preferences { language: InterfaceLanguage; pronunciationSource: PronunciationSource; audioMode: AudioMode; audioLeadInMs: number; showExampleTranslations: boolean }
const key = 'wordforge-preferences-v1'
const defaults: Preferences = { language: 'zh-CN', pronunciationSource: 'wiktionary', audioMode: 'prefer-recording', audioLeadInMs: defaultAudioLeadInMs, showExampleTranslations: false }

function load(): Preferences {
  if (typeof window === 'undefined') return { ...defaults }
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? '{}') as Partial<Preferences>
    return {
      language: raw.language === 'en' ? 'en' : defaults.language,
      pronunciationSource: raw.pronunciationSource === 'merriam-webster' ? raw.pronunciationSource : defaults.pronunciationSource,
      audioMode: raw.audioMode === 'recording-only' || raw.audioMode === 'tts' ? raw.audioMode : defaults.audioMode,
      audioLeadInMs: normalizeAudioLeadInMs(raw.audioLeadInMs),
      // Legacy definition-visibility preferences no longer hide either language.
      showExampleTranslations: raw.showExampleTranslations === true,
    }
  } catch { return { ...defaults } }
}

export const preferences = ref(load())
export function savePreferences(value: Preferences): boolean {
  preferences.value = { ...value, audioLeadInMs: normalizeAudioLeadInMs(value.audioLeadInMs) }
  try { localStorage.setItem(key, JSON.stringify(preferences.value)); return true }
  catch { return false }
}
