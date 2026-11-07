<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { useLibrary } from './stores/library'
import AppIcon from './components/AppIcon.vue'
import PronunciationHelp from './components/PronunciationHelp.vue'
import { useAccount } from './stores/account'

const store = useLibrary()
const account = useAccount()
const route = useRoute()
const online = ref(navigator.onLine)
const nav = [{ to: '/', icon: 'home', title: '学习概览' }, { to: '/words', icon: 'book', title: '我的词库' }, { to: '/study', icon: 'study', title: '专注复习' }, { to: '/settings', icon: 'settings', title: '数据与设置' }]
async function refresh() { await store.refresh().catch(() => undefined) }
function updateNetwork() { online.value = navigator.onLine; if (online.value) void refresh() }
function onVisible() { if (document.visibilityState === 'visible') void refresh() }
let timer: ReturnType<typeof setInterval>
onMounted(() => {
  void refresh()
  timer = setInterval(() => { store.now = new Date(); if (store.cloud && document.visibilityState === 'visible' && online.value && !store.saving && !store.syncing) void refresh() }, 30000)
  window.addEventListener('focus', refresh)
  window.addEventListener('online', updateNetwork)
  window.addEventListener('offline', updateNetwork)
  document.addEventListener('visibilitychange', onVisible)
})
onBeforeUnmount(() => {
  clearInterval(timer)
  window.removeEventListener('focus', refresh)
  window.removeEventListener('online', updateNetwork)
  window.removeEventListener('offline', updateNetwork)
  document.removeEventListener('visibilitychange', onVisible)
})
</script>

<template>
  <a href="#main" class="skip-link">跳到主要内容</a>
  <div class="app-shell">
    <aside class="sidebar">
      <div class="brand-row"><RouterLink to="/" class="brand" aria-label="WordForge 首页"><span class="brand-mark">w<span>f</span></span><div>WordForge</div></RouterLink><PronunciationHelp /></div>
      <nav aria-label="主导航"><RouterLink v-for="item in nav" :key="item.to" :to="item.to" :class="{ 'nav-active': item.to === '/' ? route.path === '/' : route.path.startsWith(item.to) }"><AppIcon :name="item.icon" /><span>{{ item.title }}</span><span v-if="item.to === '/study' && store.due.length" class="nav-count">{{ store.due.length }}</span></RouterLink></nav>
      <RouterLink to="/settings#cloud-sync" class="local-profile"><AppIcon name="book" :size="18" /><span>{{ account.user?.email || '本机词库' }}</span></RouterLink>
    </aside>
    <div class="main-shell">
      <header class="topbar"><div class="mobile-brand"><span class="brand-mark">wf</span><b>WordForge</b><PronunciationHelp /></div><RouterLink to="/settings#cloud-sync" class="save-status"><i :class="{ saving: store.saving || store.syncing }" />{{ store.saving ? '正在保存…' : store.cloud ? store.syncing ? '正在同步…' : store.syncError ? '同步未完成' : store.lastSyncedAt ? '云端已同步' : '等待同步' : '数据保存在此设备' }}</RouterLink></header>
      <main id="main" class="main-content">
        <div v-if="!online" class="alert alert-info" role="status">{{ store.cloud ? '当前离线，可查看已同步的本机副本；保存修改和复习需要联网。' : '当前没有网络。已打开的本地学习功能可继续使用；系统发音可能需要网络。' }}</div>
        <div v-if="store.error" class="alert alert-error" role="alert"><span>{{ store.error }}</span><button class="btn btn-soft" @click="refresh">重新读取</button></div>
        <div v-if="!store.ready && !store.error" class="loading-state" role="status">正在打开你的学习空间…</div>
        <template v-if="store.ready">
          <div v-if="store.notice" class="notice" role="status"><AppIcon name="check" :size="18" />{{ store.notice }}<button class="icon-btn" aria-label="关闭提示" @click="store.notice = ''"><AppIcon name="close" :size="16" /></button></div>
          <RouterView :key="`${account.scope}:${route.path}`" />
        </template>
      </main>
      <footer class="app-footer">WordForge</footer>
    </div>
  </div>
</template>
