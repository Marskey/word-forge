<script setup lang="ts">
import { ref } from 'vue'
import type { SourceCredit } from '../domain/content'
import { t } from '../i18n'
import { preferences } from '../stores/preferences'
import ExampleSentence from './ExampleSentence.vue'
import SentenceAudioButton from './SentenceAudioButton.vue'
import ContentCredit from './ContentCredit.vue'

defineProps<{ text: string; translation: string; source?: SourceCredit; translationSource?: SourceCredit }>()
const revealed = ref(false)
</script>

<template>
  <div class="example-box">
    <span class="field-caption">{{ t('例句') }}</span>
    <p lang="en"><ExampleSentence :text="text" /></p>
    <SentenceAudioButton :text="text" />
    <ContentCredit :credit="source" />
    <template v-if="translation">
      <span v-if="preferences.showExampleTranslations || revealed" class="example-translation">{{ translation }}</span>
      <button v-else type="button" class="text-link" @click="revealed = true">{{ t('查看例句翻译') }}</button>
      <ContentCredit v-if="preferences.showExampleTranslations || revealed" :credit="translationSource" />
    </template>
  </div>
</template>
