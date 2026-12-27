<script setup lang="ts">
import { t } from '../i18n'
import { ref } from 'vue'
import { useLibrary } from '../stores/library'
import { cardTypes, modeLabels } from '../domain/models'
import { masteryPolicy } from '../domain/vocabulary-stats'
import AppIcon from './AppIcon.vue'
import VocabularyProgressDialog from './VocabularyProgressDialog.vue'

const store = useLibrary()
const progressOpen = ref(false)
const metrics = [
  { key: 'learned', label: '累计学习词汇量', unit: '词',
    help: '完成过至少一次复习的单词都算学过，答错也算。每个词只计一次。' },
  { key: 'mastered', label: '长期掌握词汇量', unit: '词',
    help: t('词义识别和拼写都要连续获得 {0} 次 Good 或 Easy，计入的复习至少相隔 {1} 小时。拼写须答对，两张卡片都要进入复习阶段，计划复习间隔均达到 {2} 天或更长。', masteryPolicy.successes, masteryPolicy.spacingDays * 24, masteryPolicy.intervalDays) },
  { key: 'familyCount', label: '词族数量', unit: '族',
    help: '同一词族只计一次。例如，词库中已关联的 work 和 worked 合计为一个词族。' },
] as const
</script>

<template>
  <section class="vocabulary-overview" :aria-label="t('词汇积累')">
    <h2>{{ t('词汇积累') }}</h2>
    <div class="vocabulary-stat-grid">
      <article v-for="metric in metrics" :key="metric.key" class="vocabulary-stat" :aria-label="t(metric.label)">
        <div>
          <span class="metric-label">{{ t(metric.label) }}
            <button type="button" class="metric-help" :aria-label="t('{0}说明', t(metric.label))" :title="t('{0}说明', t(metric.label))"
              :popovertarget="`help-${metric.key}`"><AppIcon name="help" :size="15" /></button>
          </span>
        </div>
        <strong>{{ store.vocabulary[metric.key] }}<small>{{ t(metric.unit) }}</small></strong>
        <aside :id="`help-${metric.key}`" popover="auto" class="metric-note" :aria-label="t('{0}说明', t(metric.label))">{{ t(metric.help) }}</aside>
      </article>
    </div>
    <div class="vocabulary-abilities"><span class="muted text-xs">{{ t('各项能力达标词条：') }}</span><span v-for="type in cardTypes" :key="type" class="tiny-badge">{{ t(modeLabels[type]) }} {{ store.vocabulary.byAbility[type] }}</span></div>
    <button type="button" class="vocabulary-details" aria-haspopup="dialog" @click="progressOpen = true"> {{ t('查看词族与各词掌握情况（{0} 族）', store.vocabulary.familyCount) }}<AppIcon name="arrow" :size="16" />
    </button>
    <VocabularyProgressDialog v-if="progressOpen" @close="progressOpen = false" />
  </section>
</template>

<style scoped>
.vocabulary-stat-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; margin: 24px 0; }
.vocabulary-stat strong { display: block; margin-top: 8px; font-size: 28px; font-weight: 600; line-height: 1.2; font-variant-numeric: tabular-nums; }
.vocabulary-stat small { color: var(--muted); font-size: 13px; font-weight: 400; margin-left: 6px; }
.metric-label { display: inline-flex; align-items: center; color: var(--muted); font-size: 13px; }
.metric-help { flex-shrink: 0; display: inline-grid; place-items: center; width: 28px; height: 28px; margin-block: -5px; border-radius: 50%; }
.metric-help svg { width: 15px; height: 15px; color: var(--muted); }
.metric-help:hover, .metric-help:focus-visible { background: var(--tint); }
.metric-note { position: fixed; inset: 0; margin: auto; width: min(280px, calc(100vw - 24px)); height: fit-content; padding: 12px 14px; border: 1px solid #d6dfcd; border-radius: 8px; box-shadow: 0 4px 16px #293b3324; background: white; color: #364637; font-size: 13px; line-height: 1.65; }
@supports (top: anchor(bottom)) {
  .metric-note { inset: auto; top: anchor(bottom); left: clamp(12px, anchor(left), calc(100vw - min(280px, 100vw - 24px) - 12px)); margin: 5px 0; position-try-fallbacks: flip-block; }
}
.vocabulary-abilities { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; color: var(--muted); margin-bottom: 16px; }
.vocabulary-abilities .tiny-badge:nth-of-type(2) { color: var(--accent); background: var(--tint); }
.vocabulary-abilities .tiny-badge:nth-of-type(3) { color: #915029; background: #faebdd; }
.vocabulary-abilities .tiny-badge:nth-of-type(4) { color: #455891; background: #e7edfc; }
.vocabulary-details { display: flex; align-items: center; gap: 8px; width: 100%; border-top: 1px solid var(--border); padding: 16px 0 4px; font-size: 13px; font-weight: 550; color: var(--accent); text-align: left; }
.vocabulary-details:hover { text-decoration: underline; }
@media (max-width: 540px) {
  .vocabulary-stat-grid { grid-template-columns: 1fr; gap: 0; margin: 10px 0; }
  .vocabulary-stat { display: flex; justify-content: space-between; align-items: center; padding: 9px 0; }
  .vocabulary-stat strong { margin: 0; font-size: 20px; }
  .vocabulary-abilities > :first-child { width: 100%; }
  .metric-help { width: 34px; height: 34px; }
}
</style>
