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
  <section class="hero-panel">
    <div class="hero-content">
      <h1 class="sr-only">{{ t('学习概览') }}</h1>
      <div class="hero-date"><AppIcon name="calendar" :size="17" />{{ date }}</div>
      <h2>{{ dailyPlan.cards.length ? t('{0} 张卡片待复习', dailyPlan.cards.length) : dailyPlan.nextAvailableAt ? t('稍后继续复习') : store.activeWords.length ? t('当前没有到期复习') : t('从第一个单词开始') }}</h2>
      <p v-if="!dailyPlan.cards.length && dailyPlan.nextAvailableAt" role="status">{{ t('下次复习时间：{0}。', formatDate(dailyPlan.nextAvailableAt)) }}</p>
      <div class="hero-actions">
        <RouterLink v-if="dailyPlan.cards.length" to="/study?start=all" class="btn btn-primary">{{ t('开始复习') }}<AppIcon name="arrow" :size="18" /></RouterLink>
        <button class="btn" :class="dailyPlan.cards.length ? 'btn-outline' : 'btn-primary'" @click="adding = true">
          <AppIcon name="plus" :size="18" />{{ store.activeWords.length ? t('添加单词') : t('添加第一个单词') }}
        </button>
      </div>
    </div>
  </section>
  <section class="stats-grid" :aria-label="t('学习统计')">
    <article class="stat-card">
      <div><AppIcon name="clock" /><span>{{ t('当前待复习') }}</span></div>
      <strong>{{ dailyPlan.cards.length }}<small>{{ t('张') }}</small></strong>
    </article>
    <article class="stat-card">
      <div><AppIcon name="added" /><span>{{ t('今日新增') }}</span></div>
      <strong>{{ store.stats.added }}<small>{{ t('词') }}</small></strong>
    </article>
    <article class="stat-card">
      <div><AppIcon name="completed" /><span>{{ t('今日已复习') }}</span></div>
      <strong>{{ store.stats.completed }}<small>{{ t('次') }}</small></strong>
      <p v-if="store.stats.accuracy !== null">{{ t('正确率 {0}%', store.stats.accuracy) }}</p>
    </article>
    <article class="stat-card stat-card--streak" :class="{ 'stat-card--burning': store.stats.streak > 0 }">
      <div><span>{{ t('连续学习') }}</span></div>
      <strong>{{ store.stats.streak }}<small>{{ t('天') }}</small></strong>
      <StreakFlame :days="store.stats.streak" />
    </article>
    <article class="stat-card" :aria-label="t('累计学习天数')">
      <div><AppIcon name="days" /><span>{{ t('累计学习天数') }}</span></div>
      <strong>{{ store.stats.totalStudyDays }}<small>{{ t('天') }}</small></strong>
    </article>
  </section>

  <section class="practice-section">
    <h2>{{ t('专项练习') }}</h2>
    <div class="mode-grid">
      <RouterLink v-for="mode in modes" :key="mode.type" :to="`/study?mode=${mode.type}`" class="mode-card">
        <span class="mode-icon" :class="mode.color"><AppIcon :name="mode.icon" :size="24" /></span>
        <div>
          <h3>{{ t(mode.title) }}</h3>
          <span class="mode-due">{{ t('{0} 张待学习', dueCards(store.data, store.now, mode.type).length) }}</span>
        </div>
        <AppIcon name="arrow" :size="18" class="mode-arrow" />
      </RouterLink>
    </div>
  </section>

  <div class="dashboard-middle">
    <section class="week-panel">
      <div class="section-title"><h2>{{ t('本周足迹') }}</h2><span class="muted">{{ t('近 7 天') }}</span></div>
      <div class="week-total"><strong>{{ week.reduce((sum, d) => sum + d.count, 0) }}</strong>{{ t('次复习') }}</div>
      <div class="week-chart" role="img" :aria-label="week.map(d => t('{0}：{1}次', d.key, d.count)).join(t('；'))">
        <div v-for="(day, index) in week" :key="day.key" class="chart-column">
          <div class="bar-track">
            <div class="chart-bar" :class="{ today: index === 6 }" :style="{ height: `${day.count / maxCount * 100}%` }">
              <span v-if="day.count">{{ day.count }}</span>
            </div>
          </div>
          <span :class="{ 'today-label': index === 6 }">{{ index === 6 ? t('今天') : t(day.label) }}</span>
        </div>
      </div>
    </section>
    <VocabularyOverview />
  </div>

  <section class="recent-panel">
    <div class="section-title">
      <div class="flex items-center gap-3"><h2>{{ t('最近收藏') }}</h2><span class="count-pill">{{ store.activeWords.length }}</span></div>
      <RouterLink to="/words" class="text-link">{{ t('查看词库') }}<AppIcon name="arrow" :size="15" /></RouterLink>
    </div>
    <div v-if="!recent.length" class="empty-recent">
      <span class="empty-book"><AppIcon name="book" :size="28" /></span>
      <h3>{{ t('还没有收藏单词') }}</h3>
      <button class="btn btn-soft" @click="adding = true">{{ t('添加单词') }}<AppIcon name="plus" :size="16" /></button>
    </div>
    <div v-else class="recent-list">
      <RouterLink v-for="word in recent" :key="word.id" :to="`/words/${word.id}`" class="recent-word">
        <span class="word-initial">{{ word.lemma.charAt(0) }}</span>
        <div><strong lang="en">{{ word.lemma }}</strong><p>{{ primarySenseFor(word).meaningZh || t('中文释义待补全') }}</p></div>
        <span v-if="word.tags[0]" class="tag">{{ word.tags[0] }}</span>
        <AppIcon name="arrow" :size="16" />
      </RouterLink>
    </div>
  </section>
  <WordEditor v-if="adding" @close="adding = false" @saved="adding = false" />
</template>

<style scoped>
.hero-panel {
  position: relative;
  isolation: isolate;
  display: flex;
  align-items: center;
  min-height: 238px;
  padding-block: 34px;
  background: #edf6f8;
  border-bottom: 1px solid var(--border);
}
.hero-panel::before {
  content: "";
  position: absolute;
  inset: 0 0 0 40%;
  z-index: -1;
  background: url("../assets/waves.webp") center 69% / cover no-repeat;
  mask-image: linear-gradient(to right, transparent, black 44%);
}
.hero-content { margin-inline: auto; width: min(var(--width), 100% - var(--gutter) * 2); padding-right: 45%; }
.hero-date { display: flex; align-items: center; gap: 9px; color: #45685e; font-weight: 500; }
.hero-panel h2 { font-size: 32px; line-height: 1.35; margin-top: 12px; font-weight: 700; }
.hero-panel p { color: var(--muted); margin-top: 10px; }
.hero-actions { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 24px; }
.hero-actions .btn { padding: 11px 22px; }
.stats-grid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); padding-block: 25px; border-bottom: 1px solid var(--border); }
.stat-card { position: relative; padding: 6px 22px 4px; }
.stat-card:first-child { padding-left: 0; }
.stat-card + .stat-card { border-left: 1px solid var(--border); }
.stat-card > div { display: flex; align-items: center; gap: 8px; color: var(--muted); font-size: 13px; }
.stat-card svg { width: 18px; height: 18px; color: var(--accent); }
.stat-card:nth-child(2) svg { color: #42789d; }
.stat-card:nth-child(5) svg { color: #7b68af; }
.stat-card strong { display: block; font-size: 30px; font-weight: 600; line-height: 1.25; margin-top: 9px; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.stat-card small { color: var(--muted); font-size: 13px; font-weight: 400; margin-left: 7px; }
.stat-card p { font-size: 11px; color: var(--accent); }
.stat-card--streak { position: relative; overflow: hidden; }
.stat-card--streak > div, .stat-card--streak > strong { position: relative; z-index: 1; }
.stat-card--streak .streak-flame { position: absolute; inset: 0; width: 100%; height: 100%; color: #c56732; opacity: .64; }
.stat-card--burning > div, .stat-card--burning small, .stat-card--burning strong { color: #18312d; text-shadow: 0 0 4px white; }
.practice-section { padding-block: 28px 32px; }
.mode-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 20px; margin-top: 16px; }
.mode-card { display: flex; align-items: center; gap: 16px; background: white; border: 1px solid var(--border); border-radius: 8px; padding: 20px; }
.mode-card:hover { border-color: #97bcb1; box-shadow: 0 4px 12px #103f3410; }
.mode-icon { display: grid; place-items: center; flex-shrink: 0; width: 46px; height: 46px; border-radius: 8px; }
.mode-due { display: block; color: var(--muted); font-size: 13px; margin-top: 3px; }
.mode-arrow { margin-left: auto; color: var(--muted); transition: transform .16s; }
.mode-card:hover .mode-arrow { transform: translateX(3px); color: var(--accent); }
.dashboard-middle { display: grid; grid-template-columns: 2fr 3fr; padding-block: 30px; border-block: 1px solid var(--border); }
.week-panel { display: flex; flex-direction: column; padding-right: 40px; }
.week-panel .muted { font-size: 13px; }
.week-total { margin: 14px 0 22px; font-size: 13px; color: var(--muted); }
.week-total strong { font-size: 27px; margin-right: 8px; color: var(--ink); font-weight: 600; }
.week-chart { min-height: 122px; flex: 1; display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); }
.chart-column { display: flex; flex-direction: column; text-align: center; font-size: 12px; color: var(--muted); gap: 8px; }
.bar-track { flex: 1; display: flex; align-items: end; justify-content: center; border-bottom: 1px solid var(--border); }
.chart-bar { position: relative; width: min(52%, 32px); min-height: 4px; background: #9ccfc1; border-radius: 4px 4px 0 0; }
.chart-bar span { position: absolute; bottom: 100%; margin-bottom: 4px; inset-inline: -12px; font-weight: 500; font-variant-numeric: tabular-nums; }
.chart-bar.today { background: var(--accent); }
.today-label { color: var(--accent); font-weight: 650; }
.vocabulary-overview { border-left: 1px solid var(--border); padding-left: 40px; }
.recent-panel { padding-top: 28px; }
.empty-recent, .recent-word { display: flex; align-items: center; gap: 15px; padding: 18px 0; }
.empty-recent .btn { margin-left: auto; }
.recent-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: 60px; margin-top: 8px; }
.recent-word { min-width: 0; border-bottom: 1px solid var(--divider); }
.recent-word > div { flex: 1; min-width: 0; }
.recent-word strong { display: block; font-size: 16px; }
.recent-word p { font-size: 13px; color: var(--muted); margin-top: 3px; }
.recent-word strong, .recent-word p { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.recent-word > svg { color: var(--muted); }
.recent-word:hover { color: var(--accent); }
.recent-word .tag { max-width: 30%; }
@media (min-width: 1500px) {
  .hero-panel { min-height: 282px; }
  .hero-content { padding-right: 520px; }
}
@media (max-width: 1050px) {
  .stat-card { padding-inline: 14px; }
  .mode-grid { gap: 12px; }
  .mode-card { gap: 12px; padding: 16px; }
  .week-panel { padding-right: 22px; }
  .vocabulary-overview { padding-left: 22px; }
}
@media (max-width: 840px) {
  .hero-panel h2 { font-size: 27px; }
  .dashboard-middle { grid-template-columns: 1fr; padding-block: 24px; }
  .week-panel { padding-right: 0; }
  .vocabulary-overview { border: 0; border-top: 1px solid var(--border); margin-top: 24px; padding: 24px 0 0; }
  .stat-card { padding-inline: 10px; }
  .stat-card > div { font-size: 12px; }
  .stat-card strong { font-size: 25px; }
  .recent-list { column-gap: 28px; }
}
@media (max-width: 720px) {
  .hero-panel { min-height: 205px; }
  .hero-panel::before {
    left: 39%;
    background-image: url("../assets/waves-small.webp");
    mask-image: linear-gradient(to right, transparent, rgb(0 0 0 / 16%) 20%, black 65%);
  }
  .hero-content { padding-right: 32%; }
  .hero-actions { gap: 8px; margin-top: 18px; }
  .hero-actions .btn { font-size: 13px; padding: 10px 13px; }
  .stats-grid { grid-template-columns: repeat(6, minmax(0, 1fr)); row-gap: 22px; padding-block: 20px; }
  .stat-card { grid-column: span 2; }
  .stat-card:nth-child(4), .stat-card:nth-child(5) { grid-column: span 3; }
  .stat-card:nth-child(4) { border-left: 0; }
  .stat-card > div { gap: 5px; }
  .stat-card strong { font-size: 23px; }
  .mode-grid { grid-template-columns: 1fr; gap: 10px; }
  .mode-card { padding: 14px 16px; gap: 14px; }
  .mode-icon { width: 42px; height: 42px; }
  .mode-card h3 { font-size: 15px; }
  .mode-due { font-size: 12px; }
  .practice-section { padding-block: 22px 24px; }
  .recent-list { grid-template-columns: 1fr; }
  .empty-recent { flex-wrap: wrap; }
  .empty-recent h3 { font-size: 14px; }
}
@media (max-width: 510px) {
  .hero-panel { padding-block: 26px; }
  .hero-content { padding-right: 19%; }
  .hero-panel h2 { font-size: 23px; }
  .hero-date { font-size: 12px; gap: 6px; }
  .hero-actions .btn { padding-inline: 10px; }
  .stat-card:nth-child(-n+3) svg { display: none; }
  .hero-actions { max-width: 246px; }
  .stat-card:nth-child(-n+3) > div:lang(en) { min-height: 38px; align-items: start; }
  .stat-card > div { font-size: 12px; }
  .stat-card { padding-right: 3px; }
}
@media (max-width: 379px) {
  .hero-actions .btn { padding-inline: 9px; }
  .hero-actions { gap: 6px; }
  .hero-content { padding-right: 15%; }
}
</style>
