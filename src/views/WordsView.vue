<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { onBeforeRouteLeave } from 'vue-router'
import { useLibrary } from '../stores/library'
import { useLibraryNavigation } from '../stores/library-navigation'
import AppIcon from '../components/AppIcon.vue'
import { WordEditor } from '../components/deferred-dialogs'
import { primarySenseFor, sensesFor } from '../domain/senses'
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
  <div class="page-heading"><div><h1>我的词库<span class="heading-count">{{ store.activeWords.length }}</span></h1></div><div class="page-actions"><RouterLink to="/settings#import-data" class="btn btn-outline"><AppIcon name="upload" :size="18" />批量导入</RouterLink><button class="btn btn-primary" @click="adding = true"><AppIcon name="plus" :size="18" />添加单词</button></div></div>
  <section class="panel library-panel"><div class="library-toolbar"><div class="segmented" aria-label="词库状态"><button :class="{ selected: !archived }" :aria-pressed="!archived" @click="archived = false">全部单词</button><button :class="{ selected: archived }" :aria-pressed="archived" @click="archived = true">已归档</button></div><label class="search-field"><AppIcon name="search" :size="18" /><input v-model="query" type="search" placeholder="搜索单词、释义或标签" aria-label="搜索词库" /></label></div>
    <div v-if="!words.length" class="empty-state"><span class="empty-book"><AppIcon name="book" :size="34" /></span><h2>{{ query ? '没有找到这个单词' : archived ? '暂时没有归档单词' : '还没有收藏单词' }}</h2><p>{{ query ? '换一个关键词，或者把它收藏到词库中。' : archived ? '归档可以暂停复习，并保留学习记录。' : '添加单词，或批量导入词表。' }}</p><button v-if="!archived" class="btn btn-primary" @click="adding = true"><AppIcon name="plus" :size="18" />添加单词</button></div>
    <template v-else><div class="word-table-header"><span>单词 / 核心释义</span><span>标签</span><span>学习卡片</span><span /></div><RouterLink v-for="word in visibleWords" :key="word.id" :to="`/words/${word.id}`" class="word-row"><div class="word-row-main"><span class="word-initial">{{ word.lemma.charAt(0) }}</span><div><h3 lang="en">{{ word.lemma }}<span v-if="word.phonetic" class="phonetic" :title="phoneticLabel(word)">{{ word.phonetic }}<small v-if="word.enrichment?.sources.phonetic?.name === 'DeepSeek AI 生成'"> · AI 参考</small></span></h3><p>{{ primarySenseFor(word).meaningZh || '中文释义待补全' }}<span v-if="sensesFor(word).some(sense => !sense.definition.trim() || !sense.exampleText.trim())" class="tiny-badge ml-2">待补全</span></p></div></div><div class="word-tags"><span v-for="tag in word.tags" :key="tag" class="tag">{{ tag }}</span><span v-if="!word.tags.length" class="muted">—</span></div><span class="card-summary">{{ practicedCounts.get(word.id) ?? 0 }} / 3 种已练习</span><AppIcon name="arrow" :size="18" /></RouterLink></template>
    <div class="library-footnote"><span>{{ words.length }} 个{{ archived ? '已归档' : '' }}单词</span><nav v-if="pageCount > 1" class="library-pagination" aria-label="词库分页"><button class="btn btn-soft" :disabled="page === 1" @click="changePage(page - 1)">上一页</button><span aria-live="polite" aria-atomic="true">{{ page }} / {{ pageCount }}</span><button class="btn btn-soft" :disabled="page === pageCount" @click="changePage(page + 1)">下一页</button></nav></div>
  </section>
  <WordEditor v-if="adding" @close="adding = false" @saved="onAdded" />
</template>

<style scoped>
.library-footnote { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.library-pagination { display: flex; align-items: center; gap: 12px; color: #6d7c70; font-size: 12px; }
.library-pagination .btn { padding: 0 14px; }
</style>
