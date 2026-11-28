<script setup lang="ts">
import { t } from '../i18n'
import { computed } from 'vue'
import type { Word } from '../domain/models'
import { sensesFor } from '../domain/senses'
import { maskStudyAnswer } from '../domain/study-prompt'
import SenseGroups from './SenseGroups.vue'
import ExampleSentence from './ExampleSentence.vue'

const props = defineProps<{ word: Word }>()
const senses = computed(() => sensesFor(props.word))
</script>

<template>
  <div class="spelling-hints">
    <p v-if="senses.length > 1" class="settings-hint">{{ t('以下 {0} 个已保存词义都对应同一个单词。', senses.length) }}</p>
    <SenseGroups :senses="senses" v-slot="{ sense, index }">
    <section :key="sense.id" class="spelling-hint" :aria-label="t('出题词义 {0}', index + 1)">
      <div class="sense-heading"><span v-if="senses.length > 1" class="tiny-badge">{{ t('词义 {0}', index + 1) }}</span><span v-if="sense.partOfSpeech" class="part-of-speech" lang="en">{{ maskStudyAnswer(sense.partOfSpeech, word.lemma) }}</span></div>
      <h2 v-if="sense.meaningZh" class="spelling-prompt" lang="zh-CN">{{ maskStudyAnswer(sense.meaningZh, word.lemma) }}</h2>
      <p v-else class="settings-hint">{{ t('此词义暂无中文释义，可根据英文辅助回忆，稍后在编辑单词中补全。') }}</p>
      <p v-if="sense.definition" class="spelling-english" lang="en"><ExampleSentence :text="maskStudyAnswer(sense.definition, word.lemma)" /></p>
    </section>
    </SenseGroups>
  </div>
</template>
