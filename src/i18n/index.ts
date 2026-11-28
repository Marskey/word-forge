import english from './en.json'
import { computed } from 'vue'
import { preferences } from '../stores/preferences'

const messages: Readonly<Record<string, string>> = english
export const locale = computed(() => preferences.value.language)

/** The original Chinese UI copy is also the fallback for unmapped service messages. */
export function t(message: string | undefined | null, ...values: (string | number)[]): string {
  if (!message) return ''
  const text = locale.value === 'en' && Object.hasOwn(messages, message)
    ? messages[message]!
    : message
  return values.length ? text.replace(/\{(\d+)\}/g, (placeholder, index) => String(values[Number(index)] ?? placeholder)) : text
}
