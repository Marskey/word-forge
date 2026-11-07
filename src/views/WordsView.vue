<script setup lang="ts">
import { computed, ref } from 'vue'
import { useLibrary } from '../stores/library'
import AppIcon from '../components/AppIcon.vue'
import WordEditor from '../components/WordEditor.vue'
import { sensesFor } from '../domain/senses'
import { phoneticLabel } from '../domain/content'

const store = useLibrary()
const adding = ref(false)
const query = ref('')
const archived = ref(false)
const words = computed(() => store.data.words.filter(w => Boolean(w.archivedAt) === archived.value && [w.lemma, ...sensesFor(w).flatMap(sense => [sense.definition, sense.meaningZh, sense.partOfSpeech]), ...w.tags].some(text => text.toLowerCase().includes(query.value.trim().toLowerCase()))).sort((a, b) => b.createdAt.localeCompare(a.createdAt)))
</script>

<template>
  <div class="page-heading"><div><h1>我的词库<span class="heading-count">{{ store.activeWords.length }}</span></h1></div><div class="page-actions"><RouterLink to="/settings#import-data" class="btn btn-outline"><AppIcon name="upload" :size="18" />批量导入</RouterLink><button class="btn btn-primary" @click="adding = true"><AppIcon name="plus" :size="18" />添加单词</button></div></div>
  <section class="panel library-panel"><div class="library-toolbar"><div class="segmented" aria-label="词库状态"><button :class="{ selected: !archived }" :aria-pressed="!archived" @click="archived = false">全部单词</button><button :class="{ selected: archived }" :aria-pressed="archived" @click="archived = true">已归档</button></div><label class="search-field"><AppIcon name="search" :size="18" /><input v-model="query" type="search" placeholder="搜索单词、释义或标签" aria-label="搜索词库" /></label></div>
    <div v-if="!words.length" class="empty-state"><span class="empty-book"><AppIcon name="book" :size="34" /></span><h2>{{ query ? '没有找到这个单词' : archived ? '暂时没有归档单词' : '还没有收藏单词' }}</h2><p>{{ query ? '换一个关键词，或者把它收藏到词库中。' : archived ? '归档可以暂停复习，并保留学习记录。' : '添加单词，或批量导入词表。' }}</p><button v-if="!archived" class="btn btn-primary" @click="adding = true"><AppIcon name="plus" :size="18" />添加单词</button></div>
    <template v-else><div class="word-table-header"><span>单词 / 核心释义</span><span>标签</span><span>学习卡片</span><span /></div><RouterLink v-for="word in words" :key="word.id" :to="`/words/${word.id}`" class="word-row"><div class="word-row-main"><span class="word-initial">{{ word.lemma.charAt(0) }}</span><div><h3 lang="en">{{ word.lemma }}<span v-if="word.phonetic" class="phonetic" :title="phoneticLabel(word)">{{ word.phonetic }}<small v-if="word.enrichment?.sources.phonetic?.name === 'DeepSeek AI 生成'"> · AI 参考</small></span></h3><p>{{ word.meaningZh || '中文释义待补全' }}<span v-if="sensesFor(word).some(sense => !sense.definition.trim() || !sense.exampleText.trim())" class="tiny-badge ml-2">待补全</span></p></div></div><div class="word-tags"><span v-for="tag in word.tags" :key="tag" class="tag">{{ tag }}</span><span v-if="!word.tags.length" class="muted">—</span></div><span class="card-summary">{{ store.data.cards.filter(c => c.wordId === word.id && c.reviewCount > 0).length }} / 3 种已练习</span><AppIcon name="arrow" :size="18" /></RouterLink></template>
    <div class="library-footnote">{{ words.length }} 个{{ archived ? '已归档' : '' }}单词</div>
  </section>
  <WordEditor v-if="adding" @close="adding = false" @saved="adding = false" />
</template>
