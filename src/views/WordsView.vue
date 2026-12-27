<script setup lang="ts">
import { t } from '../i18n'
import { computed, nextTick, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { onBeforeRouteLeave } from 'vue-router'
import { useLibrary } from '../stores/library'
import { useLibraryNavigation } from '../stores/library-navigation'
import AppIcon from '../components/AppIcon.vue'
import { WordEditor } from '../components/deferred-dialogs'
import { hasExample, primarySenseFor, sensesFor } from '../domain/senses'
import { phoneticLabel } from '../domain/content'

const store = useLibrary()
const navigation = useLibraryNavigation()
const adding = ref(false)
const { query, archived, page } = storeToRefs(navigation)
onBeforeRouteLeave(() => { navigation.position = { left: window.scrollX, top: window.scrollY } })
const words = computed(() => {
  const term = query.value.trim().toLowerCase()
  return store.data.words.filter(word => {
    if (Boolean(word.archivedAt) !== archived.value) return false
    if (!term) return true
    return [word.lemma, ...sensesFor(word).flatMap(sense => [sense.definition, sense.meaningZh, sense.partOfSpeech]), ...word.tags]
      .some(text => text.toLowerCase().includes(term))
  }).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
})
const practicedCounts = computed(() => {
  const counts = new Map<string, number>()
  for (const card of store.data.cards) {
    if (card.reviewCount > 0) counts.set(card.wordId, (counts.get(card.wordId) ?? 0) + 1)
  }
  return counts
})
const pageSize = 100
const pageCount = computed(() => Math.max(1, Math.ceil(words.value.length / pageSize)))
const visibleWords = computed(() => words.value.slice((page.value - 1) * pageSize, page.value * pageSize))
watch(pageCount, count => {
  if (page.value > count) { page.value = count; navigation.position = { left: 0, top: 0 } }
}, { immediate: true, flush: 'sync' })
async function changePage(value: number) {
  page.value = Math.max(1, Math.min(value, pageCount.value))
  navigation.position = { left: 0, top: 0 }
  await nextTick()
  window.scrollTo({ left: 0, top: 0 })
}
function onAdded() { adding.value = false; void changePage(1) }
</script>

<template>
  <div class="page-heading">
    <h1>{{ t('我的词库') }}<span class="heading-count">{{ store.activeWords.length }}</span></h1>
    <div class="page-actions">
      <RouterLink to="/settings#import-data" class="btn btn-outline"><AppIcon name="upload" :size="18" />{{ t('批量导入') }}</RouterLink>
      <button class="btn btn-primary" @click="adding = true"><AppIcon name="plus" :size="18" />{{ t('添加单词') }}</button>
    </div>
  </div>
  <section class="library-panel">
    <div class="library-toolbar">
      <div class="segmented" :aria-label="t('词库状态')">
        <button :class="{ selected: !archived }" :aria-pressed="!archived" @click="archived = false">{{ t('全部单词') }}</button>
        <button :class="{ selected: archived }" :aria-pressed="archived" @click="archived = true">{{ t('已归档') }}</button>
      </div>
      <label class="search-field">
        <AppIcon name="search" :size="18" />
        <input v-model="query" type="search" :placeholder="t('搜索单词、释义或标签')" :aria-label="t('搜索词库')" />
      </label>
    </div>
    <div v-if="!words.length" class="empty-state">
      <span class="empty-book"><AppIcon name="book" :size="34" /></span>
      <h2>{{ query ? t('没有找到这个单词') : archived ? t('暂时没有归档单词') : t('还没有收藏单词') }}</h2>
      <p>{{ query ? t('换一个关键词，或者把它收藏到词库中。') : archived ? t('归档可以暂停复习，并保留学习记录。') : t('添加单词，或批量导入词表。') }}</p>
      <button v-if="!archived" class="btn btn-primary" @click="adding = true"><AppIcon name="plus" :size="18" />{{ t('添加单词') }}</button>
    </div>
    <template v-else>
      <div class="word-table-header">
        <span>{{ t('单词 / 核心释义') }}</span><span>{{ t('标签') }}</span><span>{{ t('学习卡片') }}</span>
      </div>
      <RouterLink v-for="word in visibleWords" :key="word.id" :to="`/words/${word.id}`" class="word-row">
        <div class="word-row-main">
          <span class="word-initial" aria-hidden="true">{{ word.lemma.charAt(0) }}</span>
          <div>
            <h3 lang="en">{{ word.lemma }}<span v-if="word.phonetic" class="phonetic" :title="phoneticLabel(word, t)">{{ word.phonetic }}<small v-if="word.enrichment?.sources.phonetic?.name === 'DeepSeek AI 生成'"> {{ t('· AI 参考') }}</small></span></h3>
            <p>{{ primarySenseFor(word).meaningZh || t('中文释义待补全') }}
              <span v-if="sensesFor(word).some(sense => !sense.definition.trim() || !hasExample(sense))" class="tiny-badge ml-2">{{ t('待补全') }}</span>
            </p>
          </div>
        </div>
        <div class="word-tags">
          <span v-for="tag in word.tags" :key="tag" class="tag">{{ tag }}</span>
          <span v-if="!word.tags.length" class="muted">—</span>
        </div>
        <span class="card-summary">
          <span class="practice-meter" aria-hidden="true"><i v-for="n in 3" :key="n" :class="{ practiced: n <= (practicedCounts.get(word.id) ?? 0) }" /></span>
          {{ t('{0} / 3 种已练习', practicedCounts.get(word.id) ?? 0) }}
        </span>
        <AppIcon name="arrow" :size="18" />
      </RouterLink>
    </template>
    <div class="library-footnote">
      <span>{{ t(archived ? '{0} 个已归档单词' : '{0} 个单词', words.length) }}</span>
      <nav v-if="pageCount > 1" class="library-pagination" :aria-label="t('词库分页')">
        <button class="btn btn-soft" :disabled="page === 1" @click="changePage(page - 1)">{{ t('上一页') }}</button>
        <span aria-live="polite" aria-atomic="true">{{ page }} / {{ pageCount }}</span>
        <button class="btn btn-soft" :disabled="page === pageCount" @click="changePage(page + 1)">{{ t('下一页') }}</button>
      </nav>
    </div>
  </section>
  <WordEditor v-if="adding" @close="adding = false" @saved="onAdded" />
</template>

<style scoped>
.library-footnote { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.library-pagination { display: flex; align-items: center; gap: 12px; color: #6d7c70; font-size: 12px; }
.library-pagination .btn { padding: 0 14px; }
.practice-meter { display: flex; gap: 3px; margin-bottom: 6px; }
.practice-meter i { width: 24px; height: 5px; background: var(--border); border-radius: 2px; }
.practice-meter .practiced { background: #259379; }
</style>
