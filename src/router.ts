import { createRouter, createWebHistory } from 'vue-router'
import HomeView from './views/HomeView.vue'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', component: HomeView, meta: { title: '学习概览' } },
    { path: '/words', component: () => import('./views/WordsView.vue'), meta: { title: '我的词库' } },
    { path: '/words/:id', component: () => import('./views/WordDetailView.vue'), meta: { title: '单词详情' } },
    { path: '/study', component: () => import('./views/StudyView.vue'), meta: { title: '专注复习' } },
    { path: '/settings', component: () => import('./views/SettingsView.vue'), meta: { title: '数据与设置' } },
    { path: '/account', component: () => import('./views/AccountView.vue'), meta: { title: '账号' } },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
  scrollBehavior: to => to.hash ? { el: to.hash, top: 24 } : { top: 0 },
})

router.afterEach(to => { document.title = `${String(to.meta.title ?? '单词学习')} · WordForge` })
