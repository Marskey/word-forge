import { getCloudClient } from './supabase'

export class AccountAccessError extends Error {}

export async function accountFetch(input: string, init: RequestInit = {}, fetcher: typeof fetch = fetch): Promise<Response> {
  const client = getCloudClient()
  const result = client ? await client.auth.getSession() : null
  const token = result?.data.session?.access_token
  if (result?.error || !token) throw new AccountAccessError('请先登录后使用此功能。')
  const headers = new Headers(init.headers)
  headers.set('Authorization', `Bearer ${token}`)
  return fetcher(input, { ...init, headers })
}
