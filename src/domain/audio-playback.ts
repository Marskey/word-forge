export const defaultAudioLeadInMs = 300
export const maxAudioLeadInMs = 1000

export function normalizeAudioLeadInMs(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(maxAudioLeadInMs, Math.max(0, Math.round(value)))
    : defaultAudioLeadInMs
}
