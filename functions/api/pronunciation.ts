import { handlePronunciation, type PronunciationEnvironment } from '../../server/pronunciation.ts'

export function onRequest(context: { request: Request; env: PronunciationEnvironment }): Promise<Response> {
  return handlePronunciation(context.request, context.env)
}
