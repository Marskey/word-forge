<script setup lang="ts">
import { t } from '../i18n'
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import type { Word } from '../domain/models'
import { familyFormsFor } from '../domain/word-family'
import { pronunciationFor } from '../domain/content'
import { useLibrary } from '../stores/library'
import WordForms from './WordForms.vue'
import WordEditor from './WordEditor.vue'
import SenseContent from './SenseContent.vue'
import AudioButton from './AudioButton.vue'

const props = defineProps<{ word: Word; reviewing?: boolean }>()
const store = useLibrary()
const router = useRouter()
const forms = computed(() => familyFormsFor(props.word, store.data.words))
const adding = ref('')
const previewId = ref('')
const preview = computed(() => store.data.words.find(word => word.id === previewId.value))

function select(lemma: string) {
  const existing = store.data.words.find(word => word.lemma === lemma)
  if (!existing) { adding.value = lemma; return }
  if (props.reviewing) previewId.value = existing.id
  else void router.push(`/words/${existing.id}`)
}
function saved(id: string) {
  adding.value = ''
  if (!props.reviewing) void router.push(`/words/${id}`)
}
</script>

<template>
  <div v-if="forms.length" class="word-family-panel">
    <WordForms :forms="forms" :words="store.data.words" interactive @select="select" />
    <section v-if="preview" class="family-preview" :aria-label="t('已收藏词参考')">
      <div class="section-title"><h3 lang="en">{{ preview.lemma }}</h3><button type="button" class="text-link" @click="previewId = ''">{{ t('收起参考') }}</button></div>
      <AudioButton :text="preview.lemma" :pronunciation="pronunciationFor(preview)" />
      <SenseContent :key="preview.id" :word="preview" />
    </section>
    <WordEditor v-if="adding" :key="adding" :initial-lemma="adding" @close="adding = ''" @saved="saved" />
  </div>
</template>
