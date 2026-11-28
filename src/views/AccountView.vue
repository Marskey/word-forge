<script setup lang="ts">
import { t } from '../i18n'
import LanguageSelect from '../components/LanguageSelect.vue'
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAccount } from '../stores/account'

const account = useAccount(), route = useRoute(), router = useRouter()
type Mode = 'login' | 'forgot' | 'reset'
const mode = ref<Mode>(route.query.reset === '1' || account.recovering ? 'reset' : 'login')
const email = ref(''), password = ref(''), confirmation = ref(''), message = ref(''), error = ref('')
const title = computed(() => ({ login: '登录', forgot: '重置密码', reset: '设置新密码' })[mode.value])
function destination() {
  const next = route.query.next
  return typeof next === 'string' && /^\/(?!\/)/.test(next) && !next.includes('\\') && next.split(/[?#]/)[0] !== '/account' ? next : '/settings#cloud-sync'
}
watch(() => account.recovering, value => { if (value) mode.value = 'reset' })
watch([() => account.ready, () => route.query.code], ([ready, code]) => {
  if (!ready || !code) return
  // Auth initializes while Vue Router resolves this route. Synchronize
  // the router as well as history so it cannot restore the consumed code.
  const query = { ...route.query }; delete query.code; delete query.sb_flow_id
  if (!account.user && !account.error) account.error = '邮件链接无法验证，请在发起操作的浏览器重新申请。'
  void router.replace({ path: '/account', query, hash: '' })
}, { immediate: true })
watch([() => account.user, mode], ([user, current]) => {
  if (user && current === 'login' && !account.error) void router.replace(destination())
}, { immediate: true })
function change(next: Mode) { mode.value = next; password.value = ''; confirmation.value = ''; message.value = ''; error.value = ''; account.error = '' }
async function submit() {
  error.value = ''; message.value = ''
  if (mode.value === 'reset' && password.value !== confirmation.value) { error.value = '两次输入的密码不一致。'; return }
  try {
    if (mode.value === 'login') { const target = destination(); await account.signIn(email.value, password.value); await router.replace(target) }
    else if (mode.value === 'forgot') {
      await account.resetPassword(email.value)
      message.value = '如果邮箱已注册，将收到重置邮件。请在当前浏览器打开邮件链接。'
    } else {
      if (!account.user) { error.value = '请先打开重置邮件中的链接，或登录后修改密码。'; return }
      await account.updatePassword(password.value); password.value = ''; confirmation.value = ''; message.value = '密码已更新。'
    }
  } catch { /* Account store exposes a readable error. */ }
}
</script>

<template>
  <div class="page-heading"><h1>{{ t(title) }}</h1><RouterLink v-if="account.user" to="/settings" class="text-link">{{ t('返回设置') }}</RouterLink><LanguageSelect v-else /></div>
  <section class="panel account-panel">
    <p v-if="!account.configured" class="settings-hint">{{ t('账号服务尚未配置，请联系管理员。') }}</p>
    <form v-else @submit.prevent="submit">
      <label v-if="mode !== 'reset'">{{ t('邮箱') }}<input v-model="email" type="email" autocomplete="email" maxlength="254" required :disabled="account.busy" /></label>
      <label v-if="mode !== 'forgot'">{{ mode === 'reset' ? t('新密码') : t('密码') }}<input v-model="password" type="password" :autocomplete="mode === 'login' ? 'current-password' : 'new-password'" :minlength="mode === 'login' ? 1 : 8" maxlength="128" required :disabled="account.busy" /></label>
      <label v-if="mode === 'reset'">{{ t('确认密码') }}<input v-model="confirmation" type="password" autocomplete="new-password" minlength="8" maxlength="128" required :disabled="account.busy" /></label>
      <button class="btn btn-primary" :disabled="account.busy" type="submit">{{ account.busy ? t('请稍候…') : t(title) }}</button>
      <div v-if="mode !== 'reset'" class="account-links"><button v-if="mode !== 'login'" class="text-link" type="button" @click="change('login')">{{ t('返回登录') }}</button><span v-else class="settings-hint">{{ t('账号由管理员创建') }}</span><button v-if="mode === 'login'" class="text-link" type="button" @click="change('forgot')">{{ t('忘记密码') }}</button></div>
    </form>
    <p v-if="message" role="status" class="success-text">{{ t(message) }}</p>
    <p v-if="error || account.error" role="alert" class="error-text">{{ t(error) || t(account.error) }}</p>
  </section>
</template>

<style scoped>
.account-panel { max-width: 480px; padding: 30px; }
.account-panel form { display: grid; gap: 22px; }
.account-panel label { display: block; }
.account-links { display: flex; align-items: center; justify-content: space-between; gap: 20px; flex-wrap: wrap; }
.account-links .settings-hint { margin: 0; }
.account-panel > [role] { margin-top: 20px; font-size: 13px; line-height: 1.8; }
</style>
