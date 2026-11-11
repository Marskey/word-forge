<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Word } from '../domain/models'
import { sensesFor } from '../domain/senses'
import { preferences } from '../stores/preferences'
import { pronunciationFor } from '../domain/content'
import ContentCredit from './ContentCredit.vue'
import SentenceAudioButton from './SentenceAudioButton.vue'
import AudioButton from './AudioButton.vue'
import SenseGroups from './SenseGroups.vue'

const props = defineProps<{ word: Word }>()
const senses = computed(() => sensesFor(props.word))
const shownDefinitions = ref(new Map<string, boolean>())
const shownTranslations = ref(new Set<string>())
function definitionShown(id: string): boolean { return shownDefinitions.value.get(id) ?? preferences.value.showEnglishDefinitions }
function toggleDefinition(id: string) { shownDefinitions.value.set(id, !definitionShown(id)) }
function distinctPronunciation(sense: ReturnType<typeof sensesFor>[number]): boolean {
  const primary = pronunciationFor(props.word)
  return Boolean(sense.pronunciation && (['source', 'transcription', 'dialect', 'recordingUrl'] as const).some(field => sense.pronunciation?.[field] !== primary?.[field]))
}
</script>

<template>
  <SenseGroups :senses="senses" class="sense-list" v-slot="{ sense, index }">
    <section :key="sense.id" class="sense-content" :aria-label="`词义 ${index + 1}`">
      <div class="sense-heading"><span class="tiny-badge">词义 {{ index + 1 }}</span><span v-if="sense.partOfSpeech" class="part-of-speech" lang="en">{{ sense.partOfSpeech }}</span><span v-if="Object.values(sense.sources).some(credit => credit?.name === 'DeepSeek AI 生成')" class="tiny-badge">含 AI 生成内容</span></div>
      <div v-if="sense.meaningZh" class="detail-meaning"><span class="field-caption">中文释义</span><h3>{{ sense.meaningZh }}</h3><ContentCredit :credit="sense.sources.meaningZh" /></div>
      <div v-if="sense.definition" class="detail-block"><button class="text-link" :aria-expanded="definitionShown(sense.id)" @click="toggleDefinition(sense.id)">{{ definitionShown(sense.id) ? '收起简单英文释义' : '展开简单英文释义' }}</button><template v-if="definitionShown(sense.id)"><p lang="en">{{ sense.definition }}</p><ContentCredit :credit="sense.sources.definition" /></template></div>
      <div v-if="sense.exampleText" class="example-box"><span class="field-caption">例句</span><p lang="en">{{ sense.exampleText }}</p><SentenceAudioButton :text="sense.exampleText" /><ContentCredit :credit="sense.sources.exampleText" /><template v-if="sense.exampleTranslation"><span v-if="preferences.showExampleTranslations || shownTranslations.has(sense.id)" class="example-translation">{{ sense.exampleTranslation }}</span><button v-else class="text-link" @click="shownTranslations.add(sense.id)">查看例句翻译</button><ContentCredit v-if="preferences.showExampleTranslations || shownTranslations.has(sense.id)" :credit="sense.sources.exampleTranslation" /></template></div>
      <div v-if="sense.pronunciation && distinctPronunciation(sense)" class="sense-pronunciation"><span>{{ sense.pronunciation.transcription }}</span><AudioButton :text="word.lemma" :pronunciation="sense.pronunciation" label="播放此词义发音" /></div>
      <p v-if="!sense.definition || !sense.exampleText || !sense.meaningZh || !sense.exampleTranslation" class="settings-hint">此词义内容待补全，可在编辑单词中查询或使用 DeepSeek 补全。</p>
    </section>
  </SenseGroups>
</template>
