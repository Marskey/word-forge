import { cloudConfig } from '../src/domain/cloud-config.ts'
import type { Fetcher } from './http.ts'
import { AccountAccessError, bearerToken, requireAccount } from './account-access.ts'

export interface AiAccessEnvironment {
  SUPABASE_URL?: string
  SUPABASE_PUBLISHABLE_KEY?: string
  AI_ALLOWED_EMAILS?: string
}

export class AiAccessError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message) }
}

function configuration(env: AiAccessEnvironment) {
  try {
    const cloud = cloudConfig(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY)
    const emails = (env.AI_ALLOWED_EMAILS ?? '').split(/[,;\n]/).map(email => email.trim().toLowerCase()).filter(Boolean)
    if (!cloud || !emails.length || emails.some(email => email.includes('*') || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return null
    return { ...cloud, emails: new Set(emails) }
  } catch { return null }
}

export function aiAccessConfigured(env: AiAccessEnvironment): boolean { return Boolean(configuration(env)) }

export async function requireAiUser(request: Request, env: AiAccessEnvironment, fetcher: Fetcher = fetch) {
  try { bearerToken(request) } catch { throw new AiAccessError(401, 'ai-auth-required', '请先登录后使用 AI 补全。') }
  const config = configuration(env)
  if (!config) throw new AiAccessError(503, 'ai-access-not-configured', 'AI 访问权限尚未配置，请联系管理员。')
  try {
    const user = await requireAccount(request, env, fetcher)
    if (!config.emails.has(user.email!.toLowerCase())) {
      throw new AiAccessError(403, 'ai-access-denied', '当前账号没有 AI 使用权限，请联系管理员。')
    }
    return { id: user.id, email: user.email }
  } catch (e) {
    if (e instanceof AiAccessError) throw e
    if (e instanceof AccountAccessError) throw new AiAccessError(e.status, `ai-${e.code}`, e.message)
    throw new AiAccessError(503, 'ai-auth-unavailable', '账号验证暂不可用，请稍后重试。')
  }
}
