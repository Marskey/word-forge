<script setup lang="ts">
import { t } from '../i18n'
import AppIcon from '../components/AppIcon.vue'
import LanguageSelect from '../components/LanguageSelect.vue'
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAccount } from '../stores/account'

const account = useAccount(), route = useRoute(), router = useRouter()
type Mode = 'login' | 'forgot' | 'reset'
const mode = ref<Mode>(route.query.reset === '1' || account.recovering ? 'reset' : 'login')
const email = ref(''), password = ref(''), confirmation = ref(''), message = ref(''), error = ref('')
const showPassword = ref(false)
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
function change(next: Mode) { mode.value = next; showPassword.value = false; password.value = ''; confirmation.value = ''; message.value = ''; error.value = ''; account.error = '' }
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
  <header v-if="!account.user" class="account-header">
    <div class="brand"><img src="/favicon.svg" alt="" width="40" height="40" />WordForge</div>
    <LanguageSelect compact />
  </header>
  <section class="account-panel">
    <div class="page-heading">
      <h1>{{ t(title) }}</h1>
      <RouterLink v-if="account.user" to="/settings" class="text-link">
        <AppIcon name="back" :size="16" />{{ t('返回设置') }}
      </RouterLink>
    </div>
    <p v-if="!account.configured" class="settings-hint">{{ t('账号服务尚未配置，请联系管理员。') }}</p>
    <form v-else @submit.prevent="submit">
      <label v-if="mode !== 'reset'">
        {{ t('邮箱') }}
        <span class="credential">
          <AppIcon name="mail" />
          <input v-model="email" type="email" autocomplete="email" maxlength="254" required :disabled="account.busy" />
        </span>
      </label>
      <div v-if="mode !== 'forgot'">
        <div class="password-heading">
          <label for="account-password">{{ mode === 'reset' ? t('新密码') : t('密码') }}</label>
          <button v-if="mode === 'login'" class="text-link" type="button" @click="change('forgot')">{{ t('忘记密码') }}</button>
        </div>
        <div class="credential">
          <AppIcon name="lock" />
          <input id="account-password" v-model="password" :type="showPassword ? 'text' : 'password'"
            :autocomplete="mode === 'login' ? 'current-password' : 'new-password'" :minlength="mode === 'login' ? 1 : 8"
            maxlength="128" required :disabled="account.busy" />
          <button type="button" class="icon-btn" :aria-label="t(showPassword ? '隐藏密码' : '显示密码')"
            :title="t(showPassword ? '隐藏密码' : '显示密码')" @click="showPassword = !showPassword">
            <AppIcon :name="showPassword ? 'eyeOff' : 'eye'" />
          </button>
        </div>
      </div>
      <label v-if="mode === 'reset'">
        {{ t('确认密码') }}
        <span class="credential">
          <AppIcon name="lock" />
          <input v-model="confirmation" type="password" autocomplete="new-password" minlength="8" maxlength="128" required :disabled="account.busy" />
        </span>
      </label>
      <button class="btn btn-primary" :disabled="account.busy" type="submit">
        {{ account.busy ? t('请稍候…') : t(title) }}<AppIcon name="arrow" :size="19" />
      </button>
      <button v-if="mode === 'forgot'" class="text-link" type="button" @click="change('login')">
        <AppIcon name="back" :size="16" />{{ t('返回登录') }}
      </button>
      <span v-if="mode === 'login'" class="settings-hint">{{ t('账号由管理员创建') }}</span>
    </form>
    <p v-if="message" role="status" class="success-text">{{ t(message) }}</p>
    <p v-if="error || account.error" role="alert" class="error-text">{{ t(error) || t(account.error) }}</p>
  </section>
</template>

<style scoped>
.account-header { position: absolute; inset: max(28px, env(safe-area-inset-top)) 5% auto; display: flex; align-items: center; justify-content: space-between; }
.account-header .brand { font-size: 25px; }
.account-panel { width: min(100%, 390px); margin: 48px auto; }
.auth-shell .account-panel { margin: 0; width: min(36vw, 390px); }
.account-panel h1 { font-size: 34px; }
.account-panel form { display: grid; gap: 22px; }
.account-panel label { color: var(--ink); font-size: 14px; font-weight: 600; }
.password-heading { display: flex; justify-content: space-between; align-items: center; }
.password-heading button { margin-block: -8px; }
.credential { margin-top: 9px; display: flex; align-items: center; position: relative; }
.credential > svg { position: absolute; left: 16px; color: var(--muted); pointer-events: none; }
.credential input { height: 52px; padding-inline: 46px; font-weight: 400; background-color: #ffffffdb; box-shadow: 0 2px 4px #153b3005; }
.credential input:focus { box-shadow: var(--focus-ring); background: white; }
.credential button { position: absolute; right: 6px; }
.account-panel .btn { height: 52px; font-size: 16px; margin-top: 6px; }
.account-panel form > :last-child { justify-self: center; margin: -5px 0 0; }
.account-panel > [role] { margin-top: 20px; font-size: 14px; line-height: 1.7; }
@media (max-width: 800px), (max-aspect-ratio: 1/1) {
  .account-header { inset: max(env(safe-area-inset-top), 18px) 5% auto; }
  .account-header .brand { font-size: 19px; gap: 7px; }
  .account-header .brand img { width: 32px; }
  .account-panel, .auth-shell .account-panel { width: min(100%, 390px); margin: 0 auto; }
  .account-panel h1 { font-size: 28px; }
  .account-panel form { gap: 18px; }
}
</style>
