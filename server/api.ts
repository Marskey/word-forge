import { withAccount, type AccountEnvironment } from './account-access.ts'
import { handleLookup, type LookupEnvironment } from './lookup.ts'
import { handlePronunciation } from './pronunciation.ts'
import { handleLocalDictionary, type DictionaryEnvironment } from './local-dictionary.ts'
import type { Fetcher } from './http.ts'

export type ApiEnvironment = AccountEnvironment & LookupEnvironment & DictionaryEnvironment
export function handleApi(request: Request, env: ApiEnvironment, fetcher: Fetcher = fetch): Promise<Response> {
  const path = new URL(request.url).pathname
  return withAccount(request, env, () => {
    if (path === '/api/dictionary') return handleLookup(request, fetcher, env)
    if (path === '/api/pronunciation') return handlePronunciation(request, env, fetcher)
    if (path === '/api/local-dictionary') return handleLocalDictionary(request, env)
    return Promise.resolve(Response.json({ error: '接口不存在。' }, { status: 404 }))
  }, fetcher)
}
