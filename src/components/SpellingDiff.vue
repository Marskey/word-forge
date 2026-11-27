<script setup lang="ts">
import type { SpellingPart } from '../domain/spelling-diff'

defineProps<{ parts: SpellingPart[]; showExpected?: boolean }>()
</script>

<template>
  <span class="spelling-diff" :class="{ 'spelling-diff-expected': showExpected }" lang="en">
    <template v-for="(part, index) in parts" :key="index">
      <template v-if="part.kind === 'match'">{{ showExpected ? part.expected : part.answer }}</template>
      <mark v-else-if="!showExpected && part.kind === 'missing'" class="spelling-diff-gap" role="img" lang="zh-CN"
        :aria-label="`漏写 ${part.expected}`" :title="`漏写 ${part.expected}`" />
      <mark v-else-if="!showExpected || part.expected">{{ showExpected ? part.expected : part.answer }}</mark>
    </template>
  </span>
</template>
