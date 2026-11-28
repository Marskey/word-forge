<script setup lang="ts">
import { locale, t } from '../i18n'
import type { SpellingPart } from '../domain/spelling-diff'

defineProps<{ parts: SpellingPart[]; showExpected?: boolean }>()
</script>

<template>
  <span class="spelling-diff" :class="{ 'spelling-diff-expected': showExpected }" lang="en">
    <template v-for="(part, index) in parts" :key="index">
      <template v-if="part.kind === 'match'">{{ showExpected ? part.expected : part.answer }}</template>
      <mark v-else-if="!showExpected && part.kind === 'missing'" class="spelling-diff-gap" role="img" :lang="locale"
        :aria-label="t('漏写 {0}', part.expected)" :title="t('漏写 {0}', part.expected)" />
      <mark v-else-if="!showExpected || part.expected">{{ showExpected ? part.expected : part.answer }}</mark>
    </template>
  </span>
</template>
