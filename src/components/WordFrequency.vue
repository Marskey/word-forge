<script setup lang="ts">
import { locale, t } from '../i18n'
import { computed } from 'vue'
import { frequencyFor, frequencyLevel } from '../domain/word-frequency'
import type { WordEnrichment } from '../domain/content'

const props = defineProps<{ lemma: string; enrichment?: WordEnrichment }>()
const frequency = computed(() => frequencyFor(props))
const level = computed(() => frequencyLevel(frequency.value?.zipf ?? null))
const occurrences = computed(() => frequency.value?.zipf == null ? '' :
  new Intl.NumberFormat(locale.value, { maximumSignificantDigits: 2 }).format(10 ** (frequency.value.zipf - 3)))
</script>

<template>
  <details v-if="frequency" :key="lemma" class="word-frequency" :data-level="level.id">
    <summary :aria-label="t('词频：{0}', t(level.label))">{{ t(level.label) }}</summary>
    <div class="frequency-details">
      <p v-if="frequency.zipf !== null">{{ t('Zipf {0} · 每百万词约出现 {1} 次', frequency.zipf.toFixed(2), occurrences) }}</p>
      <p>{{ t(level.advice) }}</p>
      <p v-if="frequency.zipf !== null">{{ t('按当前拼写统计，不区分词性和词义。分级为学习参考，不代表个人学习价值。') }}</p>
      <a class="content-credit" :href="frequency.source.url" target="_blank" rel="noopener noreferrer">{{ frequency.source.name }}</a>
    </div>
  </details>
</template>
