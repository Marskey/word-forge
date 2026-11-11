import { createClient } from '@supabase/supabase-js'
import { cloudConfig } from '../src/domain/cloud-config.ts'
import type { Fetcher } from './http.ts'

export interface AccountEnvironment { SUPABASE_URL?: string; SUPABASE_PUBLISHABLE_KEY?: string }
export class AccountAccessError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message) }
}
export function bearerToken(request: Request): string {
  const value = request.headers.get('Authorization') ?? ''
  const match = value.length <= 8192 && /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(value)
  if (!match) throw new AccountAccessError(401, 'auth-required', '请先登录后使用此功能。')
  return match[1]!
}
export async function requireAccount(request: Request, env: AccountEnvironment, fetcher: Fetcher = fetch) {
  const token = bearerToken(request)
  let config: ReturnType<typeof cloudConfig>
  try { config = cloudConfig(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY) } catch { config = null }
  if (!config) throw new AccountAccessError(503, 'auth-not-configured', '账号验证尚未配置，请联系管理员。')
  const client = createClient(config.url, config.key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetcher(input, { ...init, redirect: 'manual',
      signal: AbortSignal.any([AbortSignal.timeout(6000), request.signal, ...(init?.signal ? [init.signal] : [])]) }) },
  })
  try {
    const { data, error } = await client.auth.getUser(token)
    if (error) throw new AccountAccessError(error.status === 401 || error.status === 403 ? 401 : 503,
      error.status === 401 || error.status === 403 ? 'auth-required' : 'auth-unavailable',
      error.status === 401 || error.status === 403 ? '登录已失效，请重新登录。' : '账号验证暂不可用，请稍后重试。')
    const user = data.user
    if (!user?.id || user.role !== 'authenticated' || user.is_anonymous || !user.email_confirmed_at || !user.email) {
      throw new AccountAccessError(403, 'access-denied', '请使用已确认邮箱的账号登录。')
    }
    return user
  } catch (error) {
    if (error instanceof AccountAccessError) throw error
    throw new AccountAccessError(503, 'auth-unavailable', '账号验证暂不可用，请稍后重试。')
  }
}
export async function withAccount(request: Request, env: AccountEnvironment, work: () => Promise<Response>, fetcher: Fetcher = fetch): Promise<Response> {
  try { await requireAccount(request, env, fetcher) }
  catch (error) {
    return Response.json({ code: error instanceof AccountAccessError ? error.code : 'auth-unavailable',
      error: error instanceof AccountAccessError ? error.message : '账号验证暂不可用，请稍后重试。' },
    { status: error instanceof AccountAccessError ? error.status : 503, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } })
  }
  return work()
}
