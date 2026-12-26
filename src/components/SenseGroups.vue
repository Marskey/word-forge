<script setup lang="ts">
import type { WordSense } from '../domain/content'

defineProps<{ senses: WordSense[] }>()
</script>

<template>
  <div class="sense-groups">
    <slot v-for="(sense, index) in senses" :key="sense.id" :sense="sense" :index="index" />
  </div>
</template>
