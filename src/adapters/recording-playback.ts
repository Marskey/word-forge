import { defaultAudioLeadInMs, normalizeAudioLeadInMs } from '../domain/audio-playback'

// Keep the lead-in inside the recording's media stream. A separate activation
// clip (or a delay before play()) does not protect a consonant at sample zero
// when the browser opens a new output stream for the real recording.
export async function prepareRecordingPlayback(data: ArrayBuffer, leadInMs = defaultAudioLeadInMs): Promise<Blob> {
  if (typeof OfflineAudioContext !== 'undefined') {
    try {
      // Decode only: native Audio still handles output and Safari permissions.
      // Copy because decodeAudioData may detach its input; storage keeps the MP3.
      const decoder = new OfflineAudioContext(1, 1, 44100)
      const audio = await decoder.decodeAudioData(data.slice(0))
      const leadingFrames = Math.round(audio.sampleRate * normalizeAudioLeadInMs(leadInMs) / 1000)
      const channels = Array.from({ length: audio.numberOfChannels }, (_, channel) => audio.getChannelData(channel))
      const frameBytes = channels.length * 2
      const pcmBytes = (leadingFrames + audio.length) * frameBytes
      const wav = new ArrayBuffer(44 + pcmBytes)
      const view = new DataView(wav)
      function text(offset: number, value: string) {
        for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i))
      }
      text(0, 'RIFF'); view.setUint32(4, 36 + pcmBytes, true); text(8, 'WAVE')
      text(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true)
      view.setUint16(22, channels.length, true); view.setUint32(24, audio.sampleRate, true)
      view.setUint32(28, audio.sampleRate * frameBytes, true); view.setUint16(32, frameBytes, true)
      view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, pcmBytes, true)
      // ArrayBuffer starts at zero: leave the prefix silent, then copy the whole
      // clip without seeking, trimming, fading, or changing its gain.
      for (let frame = 0; frame < audio.length; frame++) for (let channel = 0; channel < channels.length; channel++) {
        const sample = Math.max(-1, Math.min(1, channels[channel]![frame]!))
        view.setInt16(44 + (leadingFrames + frame) * frameBytes + channel * 2, Math.round(sample * (sample < 0 ? 0x8000 : 0x7fff)), true)
      }
      return new Blob([wav], { type: 'audio/wav' })
    } catch { /* A decoder failure must not disable an otherwise playable MP3. */ }
  }
  return new Blob([data], { type: 'audio/mpeg' })
}
