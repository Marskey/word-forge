<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { useLibrary } from './stores/library'
import AppIcon from './components/AppIcon.vue'
import PronunciationHelp from './components/PronunciationHelp.vue'

const store = useLibrary()
const route = useRoute()
const online = ref(navigator.onLine)
const nav = [{ to: '/', icon: 'home', title: '学习概览', sub: 'Overview' }, { to: '/words', icon: 'book', title: '我的词库', sub: 'Vocabulary' }, { to: '/study', icon: 'study', title: '专注复习', sub: 'Practice' }, { to: '/settings', icon: 'settings', title: '数据与设置', sub: 'Settings' }]
async function refresh() { await store.refresh().catch(() => undefined) }
function updateNetwork() { online.value = navigator.onLine }
function onVisible() { if (document.visibilityState === 'visible') void refresh() }
let timer: ReturnType<typeof setInterval>
onMounted(() => {
  void refresh()
  timer = setInterval(() => { store.now = new Date() }, 15000)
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
      <div class="brand-row"><RouterLink to="/" class="brand" aria-label="WordForge 首页"><span class="brand-mark">w<span>f</span></span><div>WordForge<small>单词锻造所</small></div></RouterLink><PronunciationHelp /></div>
      <div class="sidebar-label">你的学习空间</div>
      <nav aria-label="主导航"><RouterLink v-for="item in nav" :key="item.to" :to="item.to" :class="{ 'nav-active': item.to === '/' ? route.path === '/' : route.path.startsWith(item.to) }"><AppIcon :name="item.icon" /><span>{{ item.title }}<small>{{ item.sub }}</small></span><span v-if="item.to === '/study' && store.due.length" class="nav-count">{{ store.due.length }}</span></RouterLink></nav>
      <div class="sidebar-note"><AppIcon name="leaf" :size="25" /><p>慢慢积累，<br />单词终会成为你的。</p><span>A little, every day.</span></div>
      <div class="local-profile"><span class="profile-avatar">W</span><div>个人学习空间<small><i />本地模式 · 无需登录</small></div></div>
    </aside>
    <div class="main-shell">
      <header class="topbar"><div class="mobile-brand"><span class="brand-mark">wf</span><b>WordForge</b><PronunciationHelp /></div><div class="breadcrumb">我的学习空间<span>/</span><strong>{{ route.meta.title }}</strong></div><span class="save-status"><i :class="{ saving: store.saving }" />{{ store.saving ? '正在保存…' : '数据保存在此设备' }}</span></header>
      <main id="main" class="main-content">
        <div v-if="!online" class="alert alert-info" role="status">当前没有网络。已打开的本地学习功能可继续使用；系统发音可能需要网络。</div>
        <div v-if="store.error" class="alert alert-error" role="alert"><span>{{ store.error }}</span><button class="btn btn-soft" @click="refresh">重新读取</button></div>
        <div v-if="!store.ready && !store.error" class="loading-state" role="status">正在打开你的学习空间…</div>
        <template v-if="store.ready">
          <div v-if="store.notice" class="notice" role="status"><AppIcon name="check" :size="18" />{{ store.notice }}<button class="icon-btn" aria-label="关闭提示" @click="store.notice = ''"><AppIcon name="close" :size="16" /></button></div>
          <RouterView />
        </template>
      </main>
      <footer class="app-footer"><span>WordForge <span class="dot">·</span> 每一个单词，都算数。</span><span>本地优先，专注学习</span></footer>
    </div>
  </div>
</template>
