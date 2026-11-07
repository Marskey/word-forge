export interface CloudConfig { url: string; key: string }

export function cloudConfig(url = '', key = ''): CloudConfig | null {
  url = url.trim(); key = key.trim()
  if (!url && !key) return null
  if (!url || !key) throw new Error('请同时配置 VITE_SUPABASE_URL 和 VITE_SUPABASE_PUBLISHABLE_KEY。')
  let target: URL
  try { target = new URL(url) } catch { throw new Error('Supabase Project URL 无效。') }
  if (target.protocol !== 'https:' && !(target.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname))) throw new Error('Supabase Project URL 必须使用 HTTPS。')
  if (target.username || target.password || target.search || target.hash || !['', '/'].includes(target.pathname)) throw new Error('请填写 Supabase Project URL，不包含路径、参数或账号。')
  let anonymous = false
  if (key.split('.').length === 3) {
    try { anonymous = JSON.parse(atob(key.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/'))).role === 'anon' } catch { /* Not a public legacy key. */ }
  }
  if (!key.startsWith('sb_publishable_') && !anonymous) throw new Error('只允许 Supabase publishable key 或旧版 anon key，禁止使用 secret / service-role key。')
  return { url: target.origin, key }
}
