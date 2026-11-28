<script setup lang="ts">
import { locale, t } from '../i18n'
import { computed, ref } from 'vue'
import { useLibrary } from '../stores/library'
import { dueCards, recentDays } from '../domain/learning'
import { formatDate } from '../domain/format'
import { primarySenseFor } from '../domain/senses'
import type { CardType } from '../domain/models'
import AppIcon from '../components/AppIcon.vue'
import StreakFlame from '../components/StreakFlame.vue'
import { WordEditor } from '../components/deferred-dialogs'
import VocabularyOverview from '../components/VocabularyOverview.vue'

const store = useLibrary()
const adding = ref(false)
const dailyPlan = computed(() => store.studyPlan)
const recent = computed(() => [...store.activeWords].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 4))
const week = computed(() => recentDays(store.data.events, store.now))
const maxCount = computed(() => Math.max(5, ...week.value.map(d => d.count)))
const date = computed(() => new Intl.DateTimeFormat(locale.value, { month: 'long', day: 'numeric', weekday: 'long' }).format(store.now))
const modes: { type: CardType; icon: string; title: string; color: string }[] = [
  { type: 'recognition', icon: 'book', title: '词义识别', color: 'sage' },
  { type: 'spelling', icon: 'keyboard', title: '拼写训练', color: 'peach' },
  { type: 'listening', icon: 'headphones', title: '听写训练', color: 'lavender' },
]
</script>

<template>
  <div class="page-heading"><h1>{{ t('学习概览') }}</h1><span class="muted">{{ date }}</span></div>
  <section class="stats-grid" :aria-label="t('学习统计')">
    <article class="stat-card"><div><span>{{ t('当前待复习') }}</span><AppIcon name="clock" /></div><strong>{{ dailyPlan.cards.length }}<small>{{ t('张') }}</small></strong></article>
    <article class="stat-card"><div><span>{{ t('今日新增') }}</span><AppIcon name="plus" /></div><strong>{{ store.stats.added }}<small>{{ t('词') }}</small></strong></article>
    <article class="stat-card"><div><span>{{ t('今日已复习') }}</span><AppIcon name="check" /></div><strong>{{ store.stats.completed }}<small>{{ t('次') }}</small></strong><p v-if="store.stats.accuracy !== null">{{ t('正确率 {0}%', store.stats.accuracy) }}</p></article>
    <article class="stat-card stat-card--streak" :class="{ 'stat-card--burning': store.stats.streak > 0 }"><div><span>{{ t('连续学习') }}</span></div><strong>{{ store.stats.streak }}<small>{{ t('天') }}</small></strong><StreakFlame :days="store.stats.streak" /></article>
    <article class="stat-card" :aria-label="t('累计学习天数')"><div><span>{{ t('累计学习天数') }}</span><AppIcon name="calendar" /></div><strong>{{ store.stats.totalStudyDays }}<small>{{ t('天') }}</small></strong></article>
  </section>
  <div class="dashboard-middle">
    <section class="hero-panel">
      <div class="hero-content">
        <h2>{{ dailyPlan.cards.length ? t('{0} 张卡片待复习', dailyPlan.cards.length) : dailyPlan.nextAvailableAt ? t('稍后继续复习') : store.activeWords.length ? t('当前没有到期复习') : t('从第一个单词开始') }}</h2>
        <p v-if="!dailyPlan.cards.length && dailyPlan.nextAvailableAt" role="status">{{ t('下次复习时间：{0}。', formatDate(dailyPlan.nextAvailableAt)) }}</p>
        <div class="hero-actions">
          <button class="btn hero-add-word" @click="adding = true"><AppIcon name="plus" :size="18" />{{ store.activeWords.length ? t('添加单词') : t('添加第一个单词') }}</button>
          <RouterLink v-if="dailyPlan.cards.length" to="/study?start=all" class="btn btn-lime">{{ t('开始复习') }}<AppIcon name="arrow" :size="18" /></RouterLink>
        </div>
      </div>
      <div class="hero-art" aria-hidden="true"><span class="art-star star-one">✳</span><span class="art-star star-two">✧</span><div class="art-card card-back" /><div class="art-card card-front"><span class="art-card-label">ONE WORD AT A TIME</span><span class="art-word">grow<span>.</span></span><div class="art-divider" /><span class="art-meaning">生长；逐渐变得更好</span><span class="art-tag">a little, every day ↗</span></div><span class="art-orbit" /></div>
    </section>
    <section class="week-panel panel"><div class="section-title"><h2>{{ t('本周足迹') }}</h2><span class="tiny-badge">{{ t('近 7 天') }}</span></div><div class="week-total"><strong>{{ week.reduce((sum, d) => sum + d.count, 0) }}</strong><span>{{ t('次复习') }}</span></div><div class="week-chart" role="img" :aria-label="week.map(d => t('{0}：{1}次', d.key, d.count)).join(t('；'))"><div v-for="(day, index) in week" :key="day.key" class="chart-column"><span class="chart-value">{{ day.count || '' }}</span><div class="bar-track"><div class="chart-bar" :class="{ today: index === 6 }" :style="{ height: `${Math.max(4, day.count / maxCount * 100)}%` }" /></div><span :class="{ 'today-label': index === 6 }">{{ index === 6 ? t('今天') : t(day.label) }}</span></div></div></section>
  </div>
  <VocabularyOverview class="mt-6" />
  <section class="practice-section"><div class="section-title"><h2>{{ t('专项练习') }}</h2></div><div class="mode-grid"><RouterLink v-for="mode in modes" :key="mode.type" :to="`/study?mode=${mode.type}`" class="mode-card"><span class="mode-icon" :class="mode.color"><AppIcon :name="mode.icon" :size="24" /></span><span class="mode-copy"><h3>{{ t(mode.title) }}</h3><span class="mode-due">{{ t('{0} 张待学习', dueCards(store.data, store.now, mode.type).length) }}</span></span><AppIcon name="arrow" :size="18" class="mode-arrow" /></RouterLink></div></section>
  <section class="panel recent-panel"><div class="section-title"><div class="flex items-center gap-3"><h2>{{ t('最近收藏') }}</h2><span class="count-pill">{{ store.activeWords.length }}</span></div><RouterLink to="/words" class="text-link">{{ t('查看词库') }}<AppIcon name="arrow" :size="15" /></RouterLink></div><div v-if="!recent.length" class="empty-recent"><span class="empty-book"><AppIcon name="book" :size="28" /></span><div><h3>{{ t('还没有收藏单词') }}</h3></div><button class="btn btn-soft" @click="adding = true">{{ t('添加单词') }}<AppIcon name="plus" :size="16" /></button></div><div v-else class="recent-list"><RouterLink v-for="word in recent" :key="word.id" :to="`/words/${word.id}`" class="recent-word"><span class="word-initial">{{ word.lemma.charAt(0) }}</span><div><strong lang="en">{{ word.lemma }}</strong><p>{{ primarySenseFor(word).meaningZh || t('中文释义待补全') }}</p></div><span v-if="word.tags[0]" class="tag">{{ word.tags[0] }}</span><AppIcon name="arrow" :size="16" /></RouterLink></div></section>
  <WordEditor v-if="adding" @close="adding = false" @saved="adding = false" />
</template>
