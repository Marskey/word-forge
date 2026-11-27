<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { exampleLookupLemma } from '../stores/example-lookup'
import { WordEditor, WordLookupDialog } from './deferred-dialogs'

const route = useRoute()
const collecting = ref('')
function close() { exampleLookupLemma.value = ''; collecting.value = '' }
function collect(lemma: string) { exampleLookupLemma.value = ''; collecting.value = lemma }
watch(() => route.fullPath, close)
onBeforeUnmount(close)
</script>

<template>
  <WordLookupDialog v-if="exampleLookupLemma" :key="exampleLookupLemma" :lemma="exampleLookupLemma" @close="exampleLookupLemma = ''" @collect="collect" />
  <WordEditor v-if="collecting" :key="collecting" :initial-lemma="collecting" @close="collecting = ''" @saved="collecting = ''" />
</template>
