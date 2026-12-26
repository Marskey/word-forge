<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import type { LookupSnapshot } from '../domain/content'
import { useRoute } from 'vue-router'
import { exampleLookupLemma } from '../stores/example-lookup'
import { WordEditor, WordLookupDialog } from './deferred-dialogs'

const route = useRoute()
const collecting = ref<{ lemma: string; snapshot?: LookupSnapshot }>()
function close() { exampleLookupLemma.value = ''; collecting.value = undefined }
function collect(lemma: string, snapshot?: LookupSnapshot) { exampleLookupLemma.value = ''; collecting.value = { lemma, snapshot } }
watch(() => route.fullPath, close)
onBeforeUnmount(close)
</script>

<template>
  <WordLookupDialog v-if="exampleLookupLemma" :key="exampleLookupLemma" :lemma="exampleLookupLemma" @close="exampleLookupLemma = ''" @collect="collect" />
  <WordEditor v-if="collecting" :key="collecting.lemma" :initial-lemma="collecting.lemma" :initial-lookup="collecting.snapshot" @close="close" @saved="close" />
</template>
