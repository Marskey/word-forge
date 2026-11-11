<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Word } from '../domain/models'
import { sensesFor } from '../domain/senses'
import { maskStudyAnswer } from '../domain/study-prompt'
import SenseGroups from './SenseGroups.vue'

const props = defineProps<{ word: Word }>()
const senses = computed(() => sensesFor(props.word))
const shown = ref(new Set<string>())
function toggle(id: string) {
  if (shown.value.has(id)) shown.value.delete(id)
  else shown.value.add(id)
}
</script>

<template>
  <div class="spelling-hints">
    <p v-if="senses.length > 1" class="settings-hint">以下 {{ senses.length }} 个已保存词义都对应同一个单词。</p>
    <SenseGroups :senses="senses" v-slot="{ sense, index }">
    <section :key="sense.id" class="spelling-hint" :aria-label="`出题词义 ${index + 1}`">
      <div class="sense-heading"><span v-if="senses.length > 1" class="tiny-badge">词义 {{ index + 1 }}</span><span v-if="sense.partOfSpeech" class="part-of-speech" lang="en">{{ maskStudyAnswer(sense.partOfSpeech, word.lemma) }}</span></div>
      <h2 v-if="sense.meaningZh" class="spelling-prompt" lang="zh-CN">{{ maskStudyAnswer(sense.meaningZh, word.lemma) }}</h2>
      <p v-else class="settings-hint">此词义暂无中文释义，可展开英文辅助回忆，稍后在编辑单词中补全。</p>
      <template v-if="sense.definition">
        <button class="text-link" :aria-expanded="shown.has(sense.id)" @click="toggle(sense.id)">{{ shown.has(sense.id) ? '收起简单英文释义' : '展开简单英文释义' }}</button>
        <p v-if="shown.has(sense.id)" class="spelling-english" lang="en">{{ maskStudyAnswer(sense.definition, word.lemma) }}</p>
      </template>
    </section>
    </SenseGroups>
  </div>
</template>
