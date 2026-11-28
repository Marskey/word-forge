<script setup lang="ts">
import { t } from '../i18n'
import type { HeadwordSuggestion } from '../domain/content'
import ContentCredit from './ContentCredit.vue'

defineProps<{ headwords?: HeadwordSuggestion[]; disabled?: boolean }>()
defineEmits<{ select: [lemma: string] }>()
</script>

<template>
  <section v-if="headwords?.length" class="lookup-message" :aria-label="t('MW 候选词头')">
    <p>{{ t('MW 返回了以下候选词头，当前拼写可能是词形变化或近似拼写。选择后会修改英文单词及收藏拼写，重新查询该词的释义和配套读音。') }}</p>
    <div v-for="headword in headwords" :key="headword.lemma" class="my-2">
      <button type="button" class="btn btn-soft" :disabled="disabled" @click="$emit('select', headword.lemma)">{{ t('改查') }} <span lang="en">{{ headword.lemma }}</span></button>
      <ContentCredit :credit="headword.source" />
    </div>
  </section>
</template>
