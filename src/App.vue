<script setup lang="ts">
import { t } from './i18n'
import { onBeforeUnmount, onMounted, ref, watch, watchEffect } from 'vue'
import { preferences } from './stores/preferences'
import { useRoute, useRouter } from 'vue-router'
import { useLibrary } from './stores/library'
import AppIcon from './components/AppIcon.vue'
import PronunciationHelp from './components/PronunciationHelp.vue'
import ExampleLookupHost from './components/ExampleLookupHost.vue'
import SyncConflictDialog from './components/SyncConflictDialog.vue'
import { useAccount } from './stores/account'

const store = useLibrary()
const account = useAccount()
const route = useRoute()
const router = useRouter()
watchEffect(() => {
  document.documentElement.lang = preferences.value.language
  document.title = `${t(String(route.meta.title ?? '单词学习'))} · WordForge`
})
const pendingRoute = ref<{ path: string; fullPath: string } | null>(null)
const navigationError = ref('')
const failedPath = ref('')
const removeBeforeGuard = router.beforeEach(to => {
  pendingRoute.value = { path: to.path, fullPath: to.fullPath }
  navigationError.value = ''; failedPath.value = ''
})
const removeAfterGuard = router.afterEach(to => {
  if (pendingRoute.value?.fullPath === to.fullPath) pendingRoute.value = null
})
const removeErrorHandler = router.onError((_error, to) => {
  if (pendingRoute.value?.fullPath !== to.fullPath) return
  pendingRoute.value = null
  navigationError.value = '页面加载失败，请重试。'; failedPath.value = to.fullPath
})
watch(() => account.user, (user, previous) => {
  if (previous && !user && route.path !== '/account') void router.replace('/account')
})
const online = ref(navigator.onLine)
const nav = [
  { to: '/', icon: 'home', title: '学习概览' },
  { to: '/words', icon: 'book', title: '我的词库' },
  { to: '/discover', icon: 'compass', title: '发现单词' },
  { to: '/study', icon: 'study', title: '专注复习' },
  { to: '/settings', icon: 'settings', title: '数据与设置' },
]
async function refresh() { await store.refresh().catch(() => undefined) }
function updateNetwork() { online.value = navigator.onLine; if (online.value) void refresh() }
function onVisible() { if (document.visibilityState === 'visible') void refresh() }
let timer: ReturnType<typeof setInterval>
onMounted(() => {
  void refresh()
  timer = setInterval(() => {
    store.now = new Date()
    if (store.cloud && document.visibilityState === 'visible' && online.value && store.pending && !store.saving && !store.syncing) void refresh()
  }, 1000)
  window.addEventListener('focus', refresh)
  window.addEventListener('online', updateNetwork)
  window.addEventListener('offline', updateNetwork)
  document.addEventListener('visibilitychange', onVisible)
})
onBeforeUnmount(() => {
  removeBeforeGuard(); removeAfterGuard(); removeErrorHandler()
  clearInterval(timer)
  window.removeEventListener('focus', refresh)
  window.removeEventListener('online', updateNetwork)
  window.removeEventListener('offline', updateNetwork)
  document.removeEventListener('visibilitychange', onVisible)
})
</script>

<template>
  <main v-if="!account.user" id="main">
    <div v-if="account.ready && route.path === '/account'" class="auth-shell">
      <RouterView />
    </div>
    <p v-else class="startup" role="status">
      <img src="/favicon.svg" height="44" width="44" alt="" />{{ t('正在验证登录…') }}
    </p>
  </main>
  <template v-else>
  <div v-if="pendingRoute" class="navigation-progress" role="status" :aria-label="t('正在打开页面')" />
  <a href="#main" class="skip-link">{{ t('跳到主要内容') }}</a>
  <div class="app-shell">
    <header class="topbar">
      <div class="topbar-inner">
        <div class="brand-row">
          <RouterLink to="/" class="brand" :aria-label="t('WordForge 首页')">
            <img src="/favicon.svg" alt="" width="36" height="36" />WordForge
          </RouterLink>
          <PronunciationHelp />
        </div>
        <nav class="sidebar" :aria-label="t('主导航')">
          <RouterLink v-for="item in nav" :key="item.to" :to="item.to"
            :class="{ 'nav-active': item.to === '/' ? route.path === '/' : route.path.startsWith(item.to) }">
            <AppIcon :name="item.icon" />
            <template v-if="item.to === '/settings' && preferences.language === 'en'">
              <span class="full-nav-label">{{ t(item.title) }}</span>
              <span class="short-nav-label">{{ t('设置') }}</span>
            </template>
            <span v-else>{{ t(item.title) }}</span>
            <span v-if="item.to === '/study' && store.due.length" class="nav-count">{{ store.due.length }}</span>
          </RouterLink>
        </nav>
        <div class="account-tools">
          <RouterLink to="/settings#cloud-sync" class="save-status"><i :class="{ saving: store.saving || store.syncing }" />{{ store.saving ? t('正在保存…') : store.pending ? t('待同步 {0} 条', store.pending) : !online ? t('已离线保存') : store.cloud ? store.syncing ? t('正在同步…') : store.syncError ? t('同步未完成') : store.lastSyncedAt ? t('云端已同步') : t('等待同步') : t('数据保存在此设备') }}</RouterLink>
          <RouterLink to="/settings#cloud-sync" class="local-profile" :aria-label="account.user.email || t('本机词库')" :title="account.user.email || t('本机词库')">
            <span v-if="account.user.email" aria-hidden="true">{{ account.user.email.charAt(0).toUpperCase() }}</span>
            <AppIcon v-else name="user" :size="18" />
          </RouterLink>
        </div>
      </div>
    </header>
    <div class="main-shell">
      <main id="main" class="main-content" :aria-busy="Boolean(pendingRoute)">
        <div v-if="navigationError" class="alert alert-error" role="alert"><span>{{ t(navigationError) }}</span><a :href="failedPath" class="btn btn-soft">{{ t('重新打开') }}</a></div>
        <div v-if="!online" class="alert alert-info" role="status">{{ t('当前离线，联网后自动同步。') }}</div>
        <div v-if="online && store.pending && store.syncError" class="alert alert-error" role="alert">{{ t(store.syncError) }}<button class="btn btn-soft" @click="store.conflict ? store.conflictDeferred = false : refresh()">{{ store.conflict ? t('处理冲突') : t('重试') }}</button></div>
        <div v-if="store.error" class="alert alert-error" role="alert"><span>{{ t(store.error) }}</span><button class="btn btn-soft" @click="refresh">{{ t('重新读取') }}</button></div>
        <div v-if="!store.ready && !store.error" class="loading-state" role="status">{{ t('正在打开你的学习空间…') }}</div>
        <template v-if="store.ready">
          <div v-if="store.notice" class="notice" role="status"><AppIcon name="check" :size="18" />{{ t(store.notice) }}<button class="icon-btn" :aria-label="t('关闭提示')" @click="store.notice = ''"><AppIcon name="close" :size="16" /></button></div>
          <SyncConflictDialog v-if="store.conflict && !store.conflictDeferred" :conflict="store.conflict" :busy="store.syncing" :error="store.conflictError" @choose="store.resolveConflict" @defer="store.conflictDeferred = true" />
          <RouterView :key="`${account.scope}:${route.path}`" />
          <ExampleLookupHost :key="account.scope" />
        </template>
      </main>
    </div>
  </div>
  </template>
</template>

<style scoped>
.navigation-progress { position: fixed; inset: 0 0 auto; height: 3px; z-index: 50; overflow: hidden; pointer-events: none; background: var(--tint); }
.navigation-progress::after { content: ''; display: block; width: 35%; height: 100%; background: var(--accent); animation: navigation-progress 1.2s ease-in-out infinite; }
@keyframes navigation-progress { from { transform: translateX(-100%); } to { transform: translateX(390%); } }
@media (prefers-reduced-motion: reduce) { .navigation-progress::after { width: 100%; animation: none; } }
</style>
