<script setup lang="ts">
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
const date = computed(() => new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' }).format(store.now))
const modes: { type: CardType; icon: string; title: string; color: string }[] = [
  { type: 'recognition', icon: 'book', title: '词义识别', color: 'sage' },
  { type: 'spelling', icon: 'keyboard', title: '拼写训练', color: 'peach' },
  { type: 'listening', icon: 'headphones', title: '听写训练', color: 'lavender' },
]
</script>

<template>
  <div class="page-heading"><h1>学习概览</h1><span class="muted">{{ date }}</span></div>
  <section class="stats-grid" aria-label="学习统计">
    <article class="stat-card"><div><span>当前待复习</span><AppIcon name="clock" /></div><strong>{{ dailyPlan.cards.length }}<small>张</small></strong></article>
    <article class="stat-card"><div><span>今日新增</span><AppIcon name="plus" /></div><strong>{{ store.stats.added }}<small>词</small></strong></article>
    <article class="stat-card"><div><span>今日已复习</span><AppIcon name="check" /></div><strong>{{ store.stats.completed }}<small>次</small></strong><p v-if="store.stats.accuracy !== null">正确率 {{ store.stats.accuracy }}%</p></article>
    <article class="stat-card stat-card--streak" :class="{ 'stat-card--burning': store.stats.streak > 0 }"><div><span>连续学习</span></div><strong>{{ store.stats.streak }}<small>天</small></strong><StreakFlame :days="store.stats.streak" /></article>
    <article class="stat-card" aria-label="累计学习天数"><div><span>累计学习天数</span><AppIcon name="calendar" /></div><strong>{{ store.stats.totalStudyDays }}<small>天</small></strong></article>
  </section>
  <div class="dashboard-middle">
    <section class="hero-panel">
      <div class="hero-content">
        <h2>{{ dailyPlan.cards.length ? `${dailyPlan.cards.length} 张卡片待复习` : dailyPlan.nextAvailableAt ? '稍后继续复习' : store.activeWords.length ? '当前没有到期复习' : '从第一个单词开始' }}</h2>
        <p v-if="!dailyPlan.cards.length && dailyPlan.nextAvailableAt" role="status">下次复习时间：{{ formatDate(dailyPlan.nextAvailableAt) }}。</p>
        <div class="hero-actions">
          <button class="btn hero-add-word" @click="adding = true"><AppIcon name="plus" :size="18" />{{ store.activeWords.length ? '添加单词' : '添加第一个单词' }}</button>
          <RouterLink v-if="dailyPlan.cards.length" to="/study?start=all" class="btn btn-lime">开始复习<AppIcon name="arrow" :size="18" /></RouterLink>
        </div>
      </div>
      <div class="hero-art" aria-hidden="true"><span class="art-star star-one">✳</span><span class="art-star star-two">✧</span><div class="art-card card-back" /><div class="art-card card-front"><span class="art-card-label">ONE WORD AT A TIME</span><span class="art-word">grow<span>.</span></span><div class="art-divider" /><span class="art-meaning">生长；逐渐变得更好</span><span class="art-tag">a little, every day ↗</span></div><span class="art-orbit" /></div>
    </section>
    <section class="week-panel panel"><div class="section-title"><h2>本周足迹</h2><span class="tiny-badge">近 7 天</span></div><div class="week-total"><strong>{{ week.reduce((sum, d) => sum + d.count, 0) }}</strong><span>次复习</span></div><div class="week-chart" role="img" :aria-label="week.map(d => `${d.key}：${d.count}次`).join('；')"><div v-for="(day, index) in week" :key="day.key" class="chart-column"><span class="chart-value">{{ day.count || '' }}</span><div class="bar-track"><div class="chart-bar" :class="{ today: index === 6 }" :style="{ height: `${Math.max(4, day.count / maxCount * 100)}%` }" /></div><span :class="{ 'today-label': index === 6 }">{{ index === 6 ? '今天' : day.label }}</span></div></div></section>
  </div>
  <VocabularyOverview class="mt-6" />
  <section class="practice-section"><div class="section-title"><h2>专项练习</h2></div><div class="mode-grid"><RouterLink v-for="mode in modes" :key="mode.type" :to="`/study?mode=${mode.type}`" class="mode-card"><span class="mode-icon" :class="mode.color"><AppIcon :name="mode.icon" :size="24" /></span><span class="mode-copy"><h3>{{ mode.title }}</h3><span class="mode-due">{{ dueCards(store.data, store.now, mode.type).length }} 张待学习</span></span><AppIcon name="arrow" :size="18" class="mode-arrow" /></RouterLink></div></section>
  <section class="panel recent-panel"><div class="section-title"><div class="flex items-center gap-3"><h2>最近收藏</h2><span class="count-pill">{{ store.activeWords.length }}</span></div><RouterLink to="/words" class="text-link">查看词库<AppIcon name="arrow" :size="15" /></RouterLink></div><div v-if="!recent.length" class="empty-recent"><span class="empty-book"><AppIcon name="book" :size="28" /></span><div><h3>还没有收藏单词</h3></div><button class="btn btn-soft" @click="adding = true">添加单词<AppIcon name="plus" :size="16" /></button></div><div v-else class="recent-list"><RouterLink v-for="word in recent" :key="word.id" :to="`/words/${word.id}`" class="recent-word"><span class="word-initial">{{ word.lemma.charAt(0) }}</span><div><strong lang="en">{{ word.lemma }}</strong><p>{{ primarySenseFor(word).meaningZh || '中文释义待补全' }}</p></div><span v-if="word.tags[0]" class="tag">{{ word.tags[0] }}</span><AppIcon name="arrow" :size="16" /></RouterLink></div></section>
  <WordEditor v-if="adding" @close="adding = false" @saved="adding = false" />
</template>
