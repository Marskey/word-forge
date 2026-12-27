<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { locale, t } from '../i18n'
import type { WordSyncConflict } from '../adapters/word-conflict'
import { sensesFor } from '../domain/senses'
import { useModalDialog } from '../composables/use-modal-dialog'
import AppIcon from './AppIcon.vue'

const props = defineProps<{ conflict: WordSyncConflict; busy?: boolean; error?: string }>()
const emit = defineEmits<{ choose: ['remote' | 'local']; defer: [] }>()
const versions = computed(() => {
  const words = [props.conflict.change.word, props.conflict.remote]
  const senses = words.map(word => word ? sensesFor(word) : [])
  return words.map((word, i) => ({
    word, title: i ? t('云端版本') : t('本机版本'),
    senses: senses[i]!.filter((sense, index) => !index || JSON.stringify(sense) !== JSON.stringify(senses[1 - i]![index])),
  }))
})
const dialog = ref<HTMLDialogElement>()
const { showModal } = useModalDialog(dialog)
onMounted(showModal)
</script>

<template>
  <dialog ref="dialog" class="sync-conflict-dialog" aria-labelledby="sync-conflict-title" @cancel.prevent="!busy && emit('defer')">
    <div class="sync-conflict-content">
      <header class="sync-conflict-header">
        <div><span class="sync-conflict-icon"><AppIcon name="warning" :size="20" /></span><h2 id="sync-conflict-title">{{ t('同步冲突') }}</h2></div>
      </header>
      <p class="sync-conflict-word" lang="en">{{ conflict.change.word.lemma }}</p>
      <p v-if="!conflict.remote" class="sync-conflict-copy">{{ t('使用云端版本将删除本机的这个单词和相关复习记录。') }}</p>
      <div class="sync-conflict-compare">
        <article v-for="({ word, title, senses }, i) in versions" :key="title" class="sync-conflict-version" :class="{ 'remote-version': i }">
          <h3>{{ title }}</h3>
          <template v-if="word">
            <small>{{ new Date(word.updatedAt).toLocaleString(locale) }}</small>
            <p v-if="word.lemma !== conflict.change.word.lemma">{{ word.lemma }}</p>
            <small v-if="word.archivedAt">{{ t('已归档') }}</small>
            <small v-if="word.phonetic">{{ word.phonetic }}</small>
            <div v-for="sense in senses" :key="sense.id" class="sense">
              <p>{{ sense.partOfSpeech }} {{ sense.meaningZh || t('待补全') }}</p>
              <small>{{ sense.definition }}</small>
              <small v-if="sense.exampleText">{{ sense.exampleText }} {{ sense.exampleTranslation }}</small>
              <small v-for="example in sense.personalExamples" :key="example.id">{{ example.text }} {{ example.translation }}</small>
            </div>
            <small v-if="word.tags.length">{{ word.tags.map(tag => '#' + tag).join(' ') }}</small>
          </template>
          <p v-else class="muted">{{ t('云端已删除这个单词') }}</p>
        </article>
      </div>
      <p v-if="error" role="alert" class="error-text">{{ t(error) }}</p>
      <footer class="sync-conflict-actions">
        <button class="btn btn-ghost" :disabled="busy" @click="emit('defer')">{{ t('稍后处理') }}</button>
        <button class="btn btn-outline" :disabled="busy" @click="emit('choose', 'remote')">{{ t('使用云端版本') }}</button>
        <button class="btn btn-primary" :disabled="busy" @click="emit('choose', 'local')">{{ t('使用本机版本') }}</button>
      </footer>
    </div>
  </dialog>
</template>

<style scoped>
.sync-conflict-dialog { width: min(560px, calc(100vw - 32px)); max-height: calc(100dvh - 32px); margin: auto; overflow: auto; padding: 0; border: 1px solid #dce3d2; border-radius: 16px; color: #293b33; background: #fff; box-shadow: 0 20px 90px #102d2838; overflow-wrap: anywhere; }
.sync-conflict-dialog::backdrop { background: #1e342c66; backdrop-filter: blur(4px); }
.sync-conflict-content { padding: 24px; }
.sync-conflict-header > div { display: flex; align-items: center; gap: 10px; }
.sync-conflict-header h2 { margin: 0; font-size: 18px; }
.sync-conflict-icon { display: grid; place-items: center; width: 34px; height: 34px; color: #91652c; background: #f8efe1; border-radius: 8px; }
.sync-conflict-word { margin: 20px 0 4px; color: #2e5d42; font-size: 24px; font-weight: 650; }
.sync-conflict-copy { margin: 0; color: #68786b; line-height: 1.6; }
.sync-conflict-compare { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin: 18px 0; }
.sync-conflict-version { min-width: 0; padding: 14px; border: 1px solid #e2e8dc; border-radius: 8px; background: #fbfcf8; }
.sync-conflict-version h3 { margin: 0 0 8px; font-size: 13px; color: #526b58; }
.sync-conflict-version p { margin: 0 0 6px; font-weight: 550; overflow-wrap: anywhere; }
.sync-conflict-version small { display: block; color: #58685f; line-height: 1.5; overflow-wrap: anywhere; }
.sense { margin-top: 10px; }
.sync-conflict-actions .btn-ghost { margin-right: auto; }
.sync-conflict-version .muted { color: #9aa69c; font-weight: 400; }
.remote-version { background: #f6fafc; border-color: #d8e5e7; }
.sync-conflict-actions { display: flex; justify-content: flex-end; gap: 10px; }
@media (max-width: 520px) { .sync-conflict-content { padding: 20px 16px; } .sync-conflict-compare { grid-template-columns: 1fr; } .sync-conflict-actions { flex-direction: column-reverse; } .sync-conflict-actions .btn { width: 100%; } }
</style>
