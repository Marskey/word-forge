import { withAccount, type AccountEnvironment } from './account-access.ts'
import { handleLookup, type LookupEnvironment } from './lookup.ts'
import { handlePronunciation } from './pronunciation.ts'
import { handleAudioDownload, type AudioDownloadEnvironment } from './audio-download.ts'
import { handleLearningContent, type DeepSeekEnvironment } from './learning-content.ts'
import type { Fetcher } from './http.ts'

export type ApiEnvironment = AccountEnvironment & LookupEnvironment & AudioDownloadEnvironment & DeepSeekEnvironment
export function handleApi(request: Request, env: ApiEnvironment, fetcher: Fetcher = fetch): Promise<Response> {
  const path = new URL(request.url).pathname
  // AI generation already verifies the session and its stricter email list.
  if (path === '/api/learning-content' && request.method === 'POST') return handleLearningContent(request, env, fetcher)
  return withAccount(request, env, () => {
    if (path === '/api/dictionary') return handleLookup(request, fetcher, env)
    if (path === '/api/pronunciation') return handlePronunciation(request, env, fetcher)
    if (path === '/api/audio-download') return handleAudioDownload(request, env, fetcher)
    if (path === '/api/learning-content') return handleLearningContent(request, env, fetcher)
    return Promise.resolve(Response.json({ error: '接口不存在。' }, { status: 404 }))
  }, fetcher)
}
