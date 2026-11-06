<script setup lang="ts">
import type { DictionaryWordForm } from '../domain/content'
import { wordFormLabels } from '../domain/word-forms'
import ContentCredit from './ContentCredit.vue'

defineProps<{ forms?: DictionaryWordForm[]; interactive?: boolean }>()
defineEmits<{ select: [lemma: string] }>()
</script>

<template>
  <section v-if="forms?.length" class="word-forms" aria-label="词形与派生词">
    <h3>词形与派生词</h3>
    <p class="settings-hint">按词典提供的关系展示，不代表完整词族；未标注的时态不作推断。每个词单独查询释义与读音。</p>
    <ul class="word-forms-list">
      <li v-for="form in forms" :key="`${form.relation}:${form.lemma}:${form.partOfSpeech}`">
        <div class="flex flex-wrap items-center gap-2"><button v-if="interactive" type="button" class="text-link" :aria-label="`学习 ${form.lemma}`" @click="$emit('select', form.lemma)"><strong lang="en">{{ form.lemma }}</strong></button><strong v-else lang="en">{{ form.lemma }}</strong><span class="tiny-badge">{{ wordFormLabels[form.relation] }}</span><span v-if="form.partOfSpeech" lang="en" class="part-of-speech">{{ form.partOfSpeech }}</span><span v-if="form.label" lang="en">{{ form.label }}</span></div>
        <ContentCredit :credit="form.source" />
      </li>
    </ul>
  </section>
</template>
