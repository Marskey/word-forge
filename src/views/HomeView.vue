<script setup lang="ts">
import { computed, ref } from 'vue'
import { useLibrary } from '../stores/library'
import { dueCards, recentDays } from '../domain/learning'
import type { CardType } from '../domain/models'
import AppIcon from '../components/AppIcon.vue'
import WordEditor from '../components/WordEditor.vue'
import VocabularyOverview from '../components/VocabularyOverview.vue'

const store = useLibrary()
const adding = ref(false)
const recent = computed(() => [...store.activeWords].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 4))
const week = computed(() => recentDays(store.data.events, store.now))
const maxCount = computed(() => Math.max(5, ...week.value.map(d => d.count)))
const date = computed(() => new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' }).format(store.now))
const modes: { type: CardType; icon: string; en: string; title: string; text: string; color: string }[] = [
  { type: 'recognition', icon: 'book', en: 'RECOGNIZE', title: '认识它', text: '看到英文，回忆中文含义', color: 'sage' },
  { type: 'spelling', icon: 'keyboard', en: 'RECALL', title: '拼出它', text: '先看中文释义，英文按需展开', color: 'peach' },
  { type: 'listening', icon: 'headphones', en: 'LISTEN', title: '听懂它', text: '让声音与单词建立连接', color: 'lavender' },
]
</script>

<template>
  <div class="page-heading"><div><p class="eyebrow">{{ date }}</p><h1>今天，也进步一点。<span class="heading-spark">✳</span></h1><p class="muted">把见过的单词，变成真正属于你的词汇。</p></div></div>
  <section class="stats-grid" aria-label="学习统计">
    <article class="stat-card"><div><span>待复习卡片</span><AppIcon name="clock" /></div><strong>{{ store.stats.due }}<small>张</small></strong><p>每种能力，独立巩固</p></article>
    <article class="stat-card"><div><span>今日新增</span><AppIcon name="plus" /></div><strong>{{ store.stats.added }}<small>词</small></strong><p>一点积累，一点成长</p></article>
    <article class="stat-card"><div><span>今日已复习</span><AppIcon name="check" /></div><strong>{{ store.stats.completed }}<small>次</small></strong><p>{{ store.stats.accuracy === null ? '准备好开启今天的学习了吗？' : `拼写与听写正确率 ${store.stats.accuracy}%` }}</p></article>
    <article class="stat-card"><div><span>连续学习</span><AppIcon name="flame" /></div><strong>{{ store.stats.streak }}<small>天</small></strong><p>{{ store.stats.streak ? '保持节奏，继续向前' : '从今天开始，建立小习惯' }}</p></article>
  </section>
  <div class="dashboard-middle">
    <section class="hero-panel">
      <div class="hero-content">
        <span class="hero-kicker"><i /> YOUR DAILY PRACTICE</span><h2>{{ store.stats.due ? '好记性，来自每一次回想。' : '下一段进步，从一个词开始。' }}</h2><p>{{ store.stats.due ? `有 ${store.stats.due} 张卡片等待与你再次见面。` : '收藏阅读、游戏或工作中遇到的词，按自己的节奏练习。' }}<br />认识、拼写、听写，一次练好一种能力。</p>
        <div class="hero-actions">
          <button class="btn hero-add-word" @click="adding = true"><AppIcon name="plus" :size="18" />{{ store.stats.due ? '添加单词' : store.activeWords.length ? '收藏一个新单词' : '添加第一个单词' }}</button>
          <RouterLink v-if="store.stats.due" to="/study?start=all" class="btn btn-lime">开始今日复习<AppIcon name="arrow" :size="18" /></RouterLink>
        </div>
        <span class="hero-footnote">FSRS 科学规划 · 每张卡片独立调度</span>
      </div>
      <div class="hero-art" aria-hidden="true"><span class="art-star star-one">✳</span><span class="art-star star-two">✧</span><div class="art-card card-back" /><div class="art-card card-front"><span class="art-card-label">ONE WORD AT A TIME</span><span class="art-word">grow<span>.</span></span><div class="art-divider" /><span class="art-meaning">生长；逐渐变得更好</span><span class="art-tag">a little, every day ↗</span></div><span class="art-orbit" /></div>
    </section>
    <section class="week-panel panel"><div class="section-title"><h2>本周足迹</h2><span class="tiny-badge">近 7 天</span></div><div class="week-total"><strong>{{ week.reduce((sum, d) => sum + d.count, 0) }}</strong><span>次复习<span class="muted">，每次都算数</span></span></div><div class="week-chart" role="img" :aria-label="week.map(d => `${d.key}：${d.count}次`).join('；')"><div v-for="(day, index) in week" :key="day.key" class="chart-column"><span class="chart-value">{{ day.count || '' }}</span><div class="bar-track"><div class="chart-bar" :class="{ today: index === 6 }" :style="{ height: `${Math.max(4, day.count / maxCount * 100)}%` }" /></div><span :class="{ 'today-label': index === 6 }">{{ index === 6 ? '今天' : day.label }}</span></div></div></section>
  </div>
  <VocabularyOverview class="mt-6" />
  <section class="practice-section"><div class="section-title"><h2>用不同的方式，记得更牢</h2><span class="muted text-xs">三种能力，分别练习</span></div><div class="mode-grid"><RouterLink v-for="mode in modes" :key="mode.type" :to="`/study?mode=${mode.type}`" class="mode-card"><span class="mode-icon" :class="mode.color"><AppIcon :name="mode.icon" :size="24" /></span><span class="mode-copy"><small>{{ mode.en }}</small><h3>{{ mode.title }}</h3><p>{{ mode.text }}</p><span class="mode-due">{{ dueCards(store.data, store.now, mode.type).length }} 张待学习</span></span><AppIcon name="arrow" :size="18" class="mode-arrow" /></RouterLink></div></section>
  <section class="panel recent-panel"><div class="section-title"><div class="flex items-center gap-3"><h2>最近收藏</h2><span class="count-pill">{{ store.activeWords.length }}</span></div><RouterLink to="/words" class="text-link">查看词库<AppIcon name="arrow" :size="15" /></RouterLink></div><div v-if="!recent.length" class="empty-recent"><span class="empty-book"><AppIcon name="book" :size="28" /></span><div><h3>给你的词库，写下第一个词</h3><p>可以从 meditate 开始，也可以是今天遇到的生词。</p></div><button class="btn btn-soft" @click="adding = true">添加单词<AppIcon name="plus" :size="16" /></button></div><div v-else class="recent-list"><RouterLink v-for="word in recent" :key="word.id" :to="`/words/${word.id}`" class="recent-word"><span class="word-initial">{{ word.lemma.charAt(0) }}</span><div><strong lang="en">{{ word.lemma }}</strong><p>{{ word.meaningZh || '中文释义待补全' }}</p></div><span v-if="word.tags[0]" class="tag">{{ word.tags[0] }}</span><AppIcon name="arrow" :size="16" /></RouterLink></div></section>
  <WordEditor v-if="adding" @close="adding = false" @saved="adding = false" />
</template>
