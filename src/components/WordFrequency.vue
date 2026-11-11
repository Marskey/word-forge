<script setup lang="ts">
import { computed } from 'vue'
import { frequencyFor, frequencyLevel } from '../domain/word-frequency'
import type { WordEnrichment } from '../domain/content'
import ContentCredit from './ContentCredit.vue'

const props = defineProps<{ lemma: string; enrichment?: WordEnrichment }>()
const frequency = computed(() => frequencyFor(props))
const level = computed(() => frequencyLevel(frequency.value?.zipf ?? null))
const occurrences = computed(() => frequency.value?.zipf == null ? '' :
  new Intl.NumberFormat('zh-CN', { maximumSignificantDigits: 2 }).format(10 ** (frequency.value.zipf - 3)))
</script>

<template>
  <details v-if="frequency" :key="lemma" class="word-frequency" :data-level="level.id">
    <summary :aria-label="`词频：${level.label}`">{{ level.label }}</summary>
    <div class="frequency-details">
      <p v-if="frequency.zipf !== null">Zipf {{ frequency.zipf.toFixed(2) }} · 每百万词约出现 {{ occurrences }} 次</p>
      <p>{{ level.advice }}</p>
      <p v-if="frequency.zipf !== null">按当前拼写统计，不区分词性和词义。分级为学习参考，不代表个人学习价值。</p>
      <ContentCredit :credit="frequency.source" />
    </div>
  </details>
</template>
