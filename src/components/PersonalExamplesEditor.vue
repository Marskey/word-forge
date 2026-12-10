<script setup lang="ts">
import { nextTick, useId } from 'vue'
import type { PersonalExample } from '../domain/content'
import { t } from '../i18n'
import AppIcon from './AppIcon.vue'

const examples = defineModel<PersonalExample[]>()
const fieldPrefix = useId()

async function addExample() {
  const id = crypto.randomUUID()
  examples.value = [...(examples.value ?? []), { id, text: '', translation: '' }]
  await nextTick()
  document.getElementById(fieldPrefix + id)?.focus()
}
</script>

<template>
  <div v-for="(example, index) in examples" :key="example.id" class="editor-examples">
    <div class="editor-field-grid">
      <label>{{ t('自定义例句 {0}', index + 1) }}<textarea :id="fieldPrefix + example.id" v-model="example.text" lang="en" rows="2" maxlength="2000" /></label>
      <label>{{ t('中文译文（选填）') }}<textarea v-model="example.translation" lang="zh" rows="2" maxlength="2000" /></label>
    </div>
    <button type="button" class="text-link" :aria-label="t('移除自定义例句 {0}', index + 1)" @click="examples = examples?.filter(row => row.id !== example.id)">{{ t('移除例句') }}</button>
  </div>
  <button type="button" class="text-link justify-self-start" @click="addExample"><AppIcon name="plus" :size="15" />{{ t('添加例句') }}</button>
</template>
