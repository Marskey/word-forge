import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { cloudConfig } from '../domain/cloud-config'

export function persistedSession() {
  const config = cloudConfig(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY)
  if (!config) return null
  try {
    const value = localStorage.getItem(`wordforge-auth-v1:${new URL(config.url).host}`)
    const session = value && JSON.parse(value)
    return session?.access_token && session.refresh_token && session.user?.id ? session : null
  } catch { return null }
}

let client: SupabaseClient | null | undefined
export function getCloudClient(): SupabaseClient | null {
  if (client !== undefined) return client
  const config = cloudConfig(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY)
  client = config ? createClient(config.url, config.key, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce', storageKey: `wordforge-auth-v1:${new URL(config.url).host}` },
    global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.any([AbortSignal.timeout(20000), ...(init?.signal ? [init.signal] : [])]) }) },
  }) : null
  return client
}

export function authMessage(error: { code?: string; message?: string }): string {
  switch (error.code) {
    case 'invalid_credentials': return '邮箱或密码不正确。'
    case 'email_not_confirmed': return '请先通过邮件确认邮箱，再登录。'
    case 'email_address_not_authorized': return '此邮箱暂不能接收验证邮件，请联系站点管理员。'
    case 'user_already_exists': return '此邮箱已注册，请登录或重置密码。'
    case 'weak_password': return '密码强度不足，请设置更长的密码。'
    case 'over_email_send_rate_limit': case 'over_request_rate_limit': return '请求过于频繁，请稍后重试。'
    case 'otp_expired': case 'flow_state_expired': case 'flow_state_not_found': return '邮件链接已失效，请在发起操作的浏览器重新申请。'
    default: return '账号服务暂不可用，请检查网络后重试。'
  }
}
