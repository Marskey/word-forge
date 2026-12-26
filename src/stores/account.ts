import { computed, ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import type { Session, User } from '@supabase/supabase-js'
import { authMessage, getCloudClient, persistedSession } from '../adapters/supabase'

export const useAccount = defineStore('account', () => {
  const user = shallowRef<User | null>(null)
  const ready = ref(false)
  const busy = ref(false)
  const configured = ref(false)
  const error = ref('')
  const recovering = ref(false)
  const scope = computed(() => user.value?.id ?? 'local')
  let initialization: Promise<void> | undefined
  function sessionChanged(session: Session | null) {
    const candidate = session?.user
    user.value = candidate?.role === 'authenticated' && !candidate.is_anonymous && candidate.email_confirmed_at && candidate.email ? candidate : null
  }
  function initialize(): Promise<void> {
    return initialization ??= (async () => {
      try {
        // Offline access is limited to the last signed-in profile on this browser.
        // Defer token refresh until there is a connection.
        if (!navigator.onLine && persistedSession()) {
          configured.value = true
          sessionChanged(persistedSession())
          window.addEventListener('online', () => {
            initialization = undefined
            void initialize()
          }, { once: true })
          return
        }
        const client = getCloudClient()
        configured.value = Boolean(client)
        if (!client) return
        // Keep the callback synchronous: awaiting auth methods here deadlocks
        // the SDK's session lock. Consumers react outside this callback.
        client.auth.onAuthStateChange((event, session) => {
          sessionChanged(session)
          if (event === 'PASSWORD_RECOVERY') recovering.value = true
          if (event === 'SIGNED_OUT') recovering.value = false
        })
        const result = await client.auth.getSession()
        if (result.error) error.value = authMessage(result.error)
        sessionChanged(result.data.session)
        const url = new URL(location.href)
        if (url.searchParams.has('error') || url.hash.includes('error=')) {
          error.value = '登录或重置链接无法使用，请重新申请。'
          history.replaceState(null, '', '/account')
        }
      } catch (e) { error.value = e instanceof Error ? e.message : '云同步初始化失败。' }
      finally { ready.value = true }
    })()
  }
  async function perform(work: () => Promise<{ error: { code?: string; message?: string } | null }>) {
    if (busy.value) throw new Error('账号操作正在进行，请稍候。')
    busy.value = true; error.value = ''
    try {
      const result = await work()
      if (result.error) throw new Error(authMessage(result.error))
    } catch (e) { error.value = e instanceof Error ? e.message : '账号服务暂不可用。'; throw e }
    finally { busy.value = false }
  }
  function requiredClient() {
    const client = getCloudClient()
    if (!client) throw new Error('云同步尚未配置。')
    return client
  }
  async function signIn(email: string, password: string) {
    await perform(async () => {
      const result = await requiredClient().auth.signInWithPassword({ email: email.trim(), password })
      if (!result.error) sessionChanged(result.data.session)
      return result
    })
  }
  async function resetPassword(email: string) {
    await perform(() => requiredClient().auth.resetPasswordForEmail(email.trim(), { redirectTo: `${location.origin}/account?reset=1` }))
  }
  async function updatePassword(password: string) {
    await perform(() => requiredClient().auth.updateUser({ password }))
    recovering.value = false
  }
  async function signOut() {
    await perform(async () => {
      const result = await requiredClient().auth.signOut({ scope: 'local' })
      if (!result.error) { sessionChanged(null); recovering.value = false }
      return result
    })
  }
  return { user, ready, busy, configured, error, recovering, scope, initialize, signIn, resetPassword, updatePassword, signOut }
})
