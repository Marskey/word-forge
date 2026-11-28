<script setup lang="ts">
import { t } from '../i18n'
import { computed } from 'vue'
import type { Word } from '../domain/models'
import type { FamilyWordForm } from '../domain/word-family'
import { wordFormLabels } from '../domain/word-forms'
import ContentCredit from './ContentCredit.vue'
import FamilyPronunciation from './FamilyPronunciation.vue'

const props = defineProps<{ forms?: FamilyWordForm[]; interactive?: boolean; words?: Word[] }>()
defineEmits<{ select: [lemma: string] }>()
const saved = computed(() => new Map(props.words?.map(word => [word.lemma, word])))
const groups = computed(() => [
  { title: '基础词与派生词', forms: props.forms?.filter(form => form.relation !== 'inflection') ?? [] },
  { title: '词形变化', forms: props.forms?.filter(form => form.relation === 'inflection') ?? [] },
].filter(group => group.forms.length))
</script>

<template>
  <section v-if="forms?.length" class="word-forms" :aria-label="t('词族参考')">
    <h3>{{ t('词族参考') }}</h3>
    <p v-if="interactive" class="settings-hint">{{ t('想单独练习的词，可以另行收藏。') }}</p>
    <div v-for="group in groups" :key="group.title" class="word-forms-group">
      <h4>{{ t(group.title) }}</h4>
      <ul class="word-forms-list">
      <li v-for="form in group.forms" :key="`${form.relation}:${form.lemma}:${form.partOfSpeech}`">
        <div class="word-form-row"><div class="flex flex-wrap items-center gap-2"><strong lang="en">{{ form.lemma }}</strong><span class="tiny-badge">{{ t(wordFormLabels[form.relation]) }}</span><span v-if="form.partOfSpeech" lang="en" class="part-of-speech">{{ form.partOfSpeech }}</span><span v-if="form.label" lang="en">{{ form.label }}</span></div>
          <button v-if="interactive" type="button" class="text-link" :aria-label="`${saved.has(form.lemma) ? t('查看已收藏') : t('单独收藏')} ${form.lemma}`" @click="$emit('select', form.lemma)">{{ saved.has(form.lemma) ? t('查看已收藏') : t('单独收藏') }}</button>
        </div>
        <template v-if="saved.has(form.lemma)"><p class="word-form-meaning">{{ saved.get(form.lemma)?.meaningZh }}<span v-if="saved.get(form.lemma)?.archivedAt" class="tiny-badge">{{ t('已归档') }}</span></p><ContentCredit :credit="saved.get(form.lemma)?.enrichment?.sources.meaningZh" /></template>
        <ContentCredit :credit="form.source" />
        <FamilyPronunciation v-if="interactive" :lemma="form.lemma" :word="saved.get(form.lemma)" />
      </li>
      </ul>
    </div>
  </section>
</template>
