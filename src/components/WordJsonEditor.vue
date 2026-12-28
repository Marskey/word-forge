<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { Copy } from '@lucide/vue'
import { formatWordJson, parseWordJson, WordJsonError, type EditorWord } from '../domain/word-json'
import { t } from '../i18n'
import AppIcon from './AppIcon.vue'

const props = defineProps<{ current: EditorWord }>()
const emit = defineEmits<{ cancel: []; apply: [word: EditorWord] }>()
const input = ref<HTMLTextAreaElement>()
const fallback = ref<HTMLTextAreaElement>()
const error = ref('')
const copied = ref(false)
const manualCopy = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined

const example = {
  partOfSpeech: t('词性'), definition: t('简单英文解释'), meaningZh: t('中文核心释义'),
  exampleText: t('英文例句'), exampleTranslation: t('例句翻译'),
}
const placeholder = JSON.stringify({ lemma: t('英文单词或短语'), phonetic: 'IPA', ...example, tags: [t('标签')] }, null, 2)
const template = JSON.stringify({
  lemma: props.current.lemma.trim() || t('英文单词或短语'),
  phonetic: 'IPA',
  tags: [t('标签')],
  senses: [{
    ...example,
    personalExamples: [{ text: t('英文例句'), translation: t('例句翻译') }],
  }],
}, null, 2)
const prompt = t('请按以下格式生成一个英语词条，只返回合法 JSON。每个常用词义单独放入 senses，最常用的排第一。用简单英语解释，给出简体中文释义、自然的英文例句和中文译文。personalExamples 可放额外例句，没有时省略。') + '\n' + template
const populated = props.current.lemma || props.current.phonetic || props.current.tags.length || props.current.senses.some(sense =>
  sense.partOfSpeech || sense.definition || sense.meaningZh || sense.exampleText || sense.exampleTranslation || sense.personalExamples?.length)
const text = ref(populated ? formatWordJson(props.current) : '')

onMounted(() => { input.value?.focus(); input.value?.select() })
onBeforeUnmount(() => clearTimeout(timer))

async function copyPrompt() {
  try {
    await navigator.clipboard.writeText(prompt)
    manualCopy.value = false
    copied.value = true
    clearTimeout(timer)
    timer = setTimeout(() => { copied.value = false }, 2000)
  } catch {
    manualCopy.value = true
    await nextTick()
    fallback.value?.focus()
    fallback.value?.select()
  }
}

function apply() {
  try {
    emit('apply', parseWordJson(text.value, props.current))
  } catch (e) {
    error.value = e instanceof WordJsonError ? t(e.template, e.field) : e instanceof Error ? t(e.message) : t('请填写一个单词的 JSON 数据。')
    input.value?.focus()
  }
}
</script>

<template>
  <form class="editor-form" @submit.prevent="apply">
    <header class="editor-header">
      <h2 id="editor-title">JSON</h2>
      <button type="button" class="text-link ml-auto" aria-live="polite" @click="copyPrompt">
        <AppIcon v-if="copied" name="check" :size="16" /><Copy v-else :size="16" aria-hidden="true" />
        {{ copied ? t('已复制') : t('复制 AI 提示词') }}
      </button>
      <button type="button" class="icon-btn" :aria-label="t('关闭')" @click="emit('cancel')"><AppIcon name="close" /></button>
    </header>
    <div class="editor-body">
      <label v-if="manualCopy">{{ t('请手动复制提示词') }}<textarea ref="fallback" readonly rows="3" :value="prompt" /></label>
      <p v-if="error" id="json-error" class="error-text" role="alert">{{ error }}</p>
      <textarea ref="input" v-model="text" class="editor-json" :aria-label="t('单词 JSON')" :placeholder="placeholder"
        :aria-invalid="!!error" :aria-describedby="error ? 'json-error' : undefined" autocapitalize="none" autocorrect="off"
        :spellcheck="false" @input="error = ''" />
    </div>
    <footer class="editor-footer">
      <button type="button" class="btn btn-ghost" @click="emit('cancel')">{{ t('取消') }}</button>
      <button type="submit" class="btn btn-primary" :disabled="!text.trim()">
        <AppIcon name="check" :size="17" />{{ t('填入表单') }}
      </button>
    </footer>
  </form>
</template>

<style scoped>
.editor-json { height: min(54dvh, 480px); font-family: ui-monospace, Menlo, Consolas, monospace; line-height: 1.5; tab-size: 2; }
.error-text { overflow-wrap: anywhere; }
</style>
