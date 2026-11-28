<script setup lang="ts">
import { t } from '../i18n'
import type { SourceCredit } from '../domain/content'
defineProps<{ credit?: SourceCredit }>()
</script>

<template>
  <span v-if="credit" class="content-credit">{{ t('来源：') }}<a :href="credit.url" target="_blank" rel="noopener noreferrer">{{ t(credit.name) }}</a><span v-if="credit.author"> · {{ credit.author }}</span><a v-if="credit.licenseUrl" :href="credit.licenseUrl" target="_blank" rel="noopener noreferrer"> · {{ t(credit.licenseName) }}</a><span v-if="credit.modified"> {{ t('· 已编辑') }}</span><span v-if="credit.note && credit.name !== 'DeepSeek AI 生成'" class="block">{{ t(credit.note) }}</span></span>
</template>
