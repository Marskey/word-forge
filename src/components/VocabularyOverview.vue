<script setup lang="ts">
import { ref } from 'vue'
import { useLibrary } from '../stores/library'
import { masteryPolicy } from '../domain/vocabulary-stats'
import { cardTypes, modeLabels } from '../domain/models'
import AppIcon from './AppIcon.vue'

const store = useLibrary()
const familiesOpen = ref(false)
</script>

<template>
  <section class="vocabulary-overview" aria-label="词汇积累">
    <div class="section-title"><h2>词汇积累</h2><span class="muted text-xs">按不同词条统计</span></div>
    <div class="vocabulary-stat-grid">
      <article class="stat-card" aria-label="累计学习词汇量"><div><span>累计学习词汇量</span><AppIcon name="book" /></div><strong>{{ store.vocabulary.learned }}<small>词</small></strong><p>至少完成过一次复习，重复练习不重复计数</p></article>
      <article class="stat-card" aria-label="长期掌握词汇量"><div><span>长期掌握词汇量</span><AppIcon name="check" /></div><strong>{{ store.vocabulary.mastered }}<small>词</small></strong><p>词义识别与拼写均经过多次间隔复习</p></article>
      <article class="stat-card" aria-label="词族数量"><div><span>词族数量</span><AppIcon name="leaf" /></div><strong>{{ store.vocabulary.familyCount }}<small>族</small></strong><p>按已知关系分组，词族内各词独立学习</p></article>
    </div>
    <div class="vocabulary-abilities"><span class="muted text-xs">各项能力达标词条：</span><span v-for="type in cardTypes" :key="type" class="tiny-badge">{{ modeLabels[type] }} {{ store.vocabulary.byAbility[type] }}</span></div>
    <details class="vocabulary-details"><summary>查看统计口径</summary><ul>
      <li>累计学习量：至少完成过一次已保存复习的不同词条。收藏、查词或播放发音不计入；失败的学习尝试计入。</li>
      <li>长期掌握：词义识别和拼写分别达到至少 {{ masteryPolicy.successes }} 次连续 Good / Easy，各次用于计数的成功复习相隔至少 {{ masteryPolicy.spacingDays * 24 }} 小时，且该卡片当前处于复习阶段，计划间隔至少 {{ masteryPolicy.intervalDays }} 天。同一天反复练习不能凑次数；Again / Hard 或错误会重置该能力的连续成功计数。</li>
      <li>词义识别依据你的评级，拼写和听写还必须客观答对。听写独立显示，不作为当前长期掌握总量的必要条件。</li>
      <li>词族数量覆盖当前保存的所有词条，包括尚未学习的词。仅用已保存的词典原词、词形和派生关系分组，不根据相似拼写猜测；未关联的词暂按独立一族，补全关系后数量可能减少。</li>
      <li>归档词仍计入以上统计。永久删除会移除词条及其学习历史，因此相应统计也会减少。</li>
    </ul></details>
    <details class="vocabulary-details" @toggle="familiesOpen = ($event.target as HTMLDetailsElement).open"><summary>查看词族与各词掌握情况（{{ store.vocabulary.familyCount }} 族）</summary>
      <div v-if="familiesOpen" class="vocabulary-family-list">
        <p v-if="!store.vocabulary.families.length" class="muted text-sm">添加单词后，这里会显示词族和各词的学习状态。</p>
        <section v-for="family in store.vocabulary.families" :key="family.key" class="vocabulary-family" :aria-label="`词族 ${family.key}`">
          <h3 lang="en">{{ family.key }}</h3><p class="settings-hint">{{ family.members.length }} 个已收藏词条 · 已学 {{ family.learned }} · 长期掌握 {{ family.mastered }}</p>
          <div class="vocabulary-family-members"><RouterLink v-for="member in family.members" :key="member.word.id" :to="`/words/${member.word.id}`" class="vocabulary-member"><span lang="en">{{ member.word.lemma }}</span><span :class="{ 'vocabulary-mastered': member.mastered }">{{ member.mastered ? '长期掌握' : member.learned ? '学习中' : '未学习' }}</span><small v-if="member.word.archivedAt">已归档</small></RouterLink></div>
        </section>
      </div>
    </details>
  </section>
</template>

<style scoped>
.vocabulary-overview { margin-bottom: 25px; }
.vocabulary-stat-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 17px; margin-top: 14px; }
.vocabulary-stat-grid .stat-card p { line-height: 1.7; }
.vocabulary-abilities { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 14px 0 10px; }
.vocabulary-details { border-top: 1px solid #e5e9df; font-size: 12px; line-height: 1.8; }
summary { cursor: pointer; padding: 10px 0; color: #496044; }
ul { list-style: disc; padding: 0 0 12px 20px; color: #677363; }
li + li { margin-top: 6px; }
.vocabulary-family-list { max-height: 360px; overflow-y: auto; padding: 0 4px 12px 0; }
.vocabulary-family { padding: 12px 0; border-bottom: 1px solid #e5e9df; }
.vocabulary-family h3 { font-size: 15px; }
.vocabulary-family-members { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 9px; }
.vocabulary-member { display: inline-flex; align-items: center; gap: 8px; flex-wrap: wrap; max-width: 100%; overflow-wrap: anywhere; padding: 6px 10px; border: 1px solid #e1e7d8; border-radius: 8px; background: #fff; }
.vocabulary-member > span:first-child { font-weight: 600; }
.vocabulary-member > span:nth-child(2), .vocabulary-member small { font-size: 10px; color: #7b856f; }
.vocabulary-member > .vocabulary-mastered { color: #426d32; }
@media (max-width: 760px) { .vocabulary-stat-grid { grid-template-columns: 1fr; gap: 11px; } }
</style>
