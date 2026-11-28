<script setup lang="ts">
import { t } from '../i18n'
import { computed } from 'vue'
import { sentenceParts } from '../domain/discovery-sentence'
import { openExampleLookup } from '../stores/example-lookup'

const props = defineProps<{ text: string }>()
const parts = computed(() => sentenceParts(props.text, ''))
</script>

<template>
  <span class="example-sentence"><template v-for="(part, index) in parts" :key="index"><button v-if="part.lookup" type="button" class="example-word" :aria-label="t('查询单词 {0}', part.lookup)" @click.stop="openExampleLookup(part.lookup)">{{ part.text }}</button><template v-else>{{ part.text }}</template></template></span>
</template>

<style scoped>
.example-word { display: inline; border: 0; border-radius: 2px; background: transparent; padding: 0; color: inherit; font: inherit; letter-spacing: inherit; text-align: inherit; }
.example-word:hover { color: #496044; text-decoration: underline; text-underline-offset: 3px; }
.example-word:focus-visible { outline: 2px solid #94af6d; outline-offset: 2px; }
</style>
