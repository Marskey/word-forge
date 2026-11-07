<script setup lang="ts">
import type { SourceCredit } from '../domain/content'
defineProps<{ credit?: SourceCredit }>()
</script>

<template>
  <span v-if="credit" class="content-credit">来源：<a :href="credit.url" target="_blank" rel="noopener noreferrer">{{ credit.name }}</a><span v-if="credit.author"> · {{ credit.author }}</span><a v-if="credit.licenseUrl" :href="credit.licenseUrl" target="_blank" rel="noopener noreferrer"> · {{ credit.licenseName }}</a><span v-if="credit.modified"> · 已编辑</span><span v-if="credit.note && credit.name !== 'DeepSeek AI 生成'" class="block">{{ credit.note }}</span></span>
</template>
