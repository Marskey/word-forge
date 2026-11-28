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
  { key: 'learned', label: '累计学习词汇量', icon: 'book', unit: '词',
    help: '完成过至少一次复习的单词都算学过，答错也算。每个词只计一次。' },
  { key: 'mastered', label: '长期掌握词汇量', icon: 'check', unit: '词',
    help: t('词义识别和拼写都要连续获得 {0} 次 Good 或 Easy，计入的复习至少相隔 {1} 小时。拼写须答对，两张卡片都要进入复习阶段，计划复习间隔均达到 {2} 天或更长。', masteryPolicy.successes, masteryPolicy.spacingDays * 24, masteryPolicy.intervalDays) },
  { key: 'familyCount', label: '词族数量', icon: 'leaf', unit: '族',
    help: '同一词族只计一次。例如，词库中已关联的 work 和 worked 合计为一个词族。' },
] as const
</script>

<template>
  <section class="vocabulary-overview" :aria-label="t('词汇积累')">
    <div class="section-title"><h2>{{ t('词汇积累') }}</h2></div>
    <div class="vocabulary-stat-grid">
      <article v-for="metric in metrics" :key="metric.key" class="stat-card" :aria-label="t(metric.label)">
        <div>
          <span class="metric-label">{{ t(metric.label) }}
            <button type="button" class="metric-help" :aria-label="t('{0}说明', t(metric.label))" :title="t('{0}说明', t(metric.label))"
              :popovertarget="`help-${metric.key}`"><AppIcon name="help" :size="15" /></button>
          </span>
          <AppIcon :name="metric.icon" />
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
.vocabulary-overview { margin-bottom: 25px; }
.vocabulary-stat-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 17px; margin-top: 14px; }
.metric-label { display: inline-flex; align-items: center; gap: 2px; }
.metric-help { display: inline-grid; place-items: center; width: 28px; height: 28px; margin-block: -5px; border-radius: 50%; }
.metric-help svg { width: 15px; height: 15px; color: #6e8063; }
.metric-help:hover, .metric-help:focus-visible { background: #eef2e8; }
.metric-note { position: fixed; inset: 0; margin: auto; width: min(280px, calc(100vw - 24px)); height: fit-content; padding: 12px 14px; border: 1px solid #d6dfcd; border-radius: 8px; box-shadow: 0 4px 16px #293b3324; background: white; color: #364637; font-size: 13px; line-height: 1.65; }
@supports (top: anchor(bottom)) {
  .metric-note { inset: auto; top: anchor(bottom); left: clamp(12px, anchor(left), calc(100vw - min(280px, 100vw - 24px) - 12px)); margin: 5px 0; position-try-fallbacks: flip-block; }
}
.vocabulary-abilities { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 14px 0 10px; }
.vocabulary-details { display: flex; align-items: center; gap: 8px; width: 100%; border-top: 1px solid #e5e9df; padding: 12px 0; font-size: 12px; color: #496044; text-align: left; }
.vocabulary-details:hover { text-decoration: underline; }
@media (max-width: 760px) { .vocabulary-stat-grid { grid-template-columns: 1fr; gap: 11px; } }
</style>
