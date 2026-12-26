import { createRouter, createWebHistory } from 'vue-router'
import HomeView from './views/HomeView.vue'
import WordsView from './views/WordsView.vue'
import AccountView from './views/AccountView.vue'
import { useAccount } from './stores/account'
import { useLibraryNavigation } from './stores/library-navigation'

// Make the first word tap work even if the connection drops after navigation.
async function withLookup<T>(view: Promise<T>) {
  const [component] = await Promise.all([view, import('./components/WordLookupDialog.vue')])
  return component
}

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', component: HomeView, meta: { title: '学习概览' } },
    { path: '/words', component: WordsView, meta: { title: '我的词库' } },
    { path: '/words/:id', component: () => withLookup(import('./views/WordDetailView.vue')), meta: { title: '单词详情' } },
    { path: '/study', component: () => withLookup(import('./views/StudyView.vue')), meta: { title: '专注复习' } },
    { path: '/discover', component: () => import('./views/DiscoverView.vue'), meta: { title: '发现单词' } },
    { path: '/settings', component: () => import('./views/SettingsView.vue'), meta: { title: '数据与设置' } },
    { path: '/account', component: AccountView, meta: { title: '账号' } },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
  scrollBehavior: (to, _from, savedPosition) => {
    if (to.hash) return { el: to.hash, top: 24 }
    if (to.path === '/words') return useLibraryNavigation().position
    return savedPosition ?? { top: 0 }
  },
})

router.beforeEach(async to => {
  const account = useAccount()
  await account.initialize()
  if (to.path !== '/account' && !account.user) return { path: '/account', query: { next: to.fullPath } }
})
