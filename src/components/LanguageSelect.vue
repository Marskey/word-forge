<script setup lang="ts">
import { ref } from 'vue'
import { t } from '../i18n'
import { preferences, savePreferences } from '../stores/preferences'

const saveFailed = ref(false)
function change(event: Event) {
  const language = (event.target as HTMLSelectElement).value === 'en' ? 'en' : 'zh-CN'
  saveFailed.value = !savePreferences({ ...preferences.value, language })
}
</script>

<template>
  <div>
    <label class="language-select">
      {{ t('界面语言') }}
      <select :value="preferences.language" @change="change">
        <option lang="zh-CN" value="zh-CN">简体中文</option>
        <option lang="en" value="en">English</option>
      </select>
    </label>
    <p v-if="saveFailed" class="settings-hint" role="status">{{ t('设置已应用，但浏览器未能保存。') }}</p>
  </div>
</template>

<style scoped>
.language-select { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 12px; }
.language-select select { width: auto; margin: 0; }
</style>
