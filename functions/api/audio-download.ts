import { handleAudioDownload, type AudioDownloadEnvironment } from '../../server/audio-download.ts'

export function onRequest(context: { request: Request; env: AudioDownloadEnvironment }): Promise<Response> {
  return handleAudioDownload(context.request, context.env)
}
