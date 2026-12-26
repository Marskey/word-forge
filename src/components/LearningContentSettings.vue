<script setup lang="ts">
import { t } from '../i18n'
import { ref } from 'vue'
import AppIcon from './AppIcon.vue'
import LanguageSelect from './LanguageSelect.vue'
import { preferences, savePreferences } from '../stores/preferences'
const message = ref('')
function setTranslations(event: Event) {
  const success = savePreferences({ ...preferences.value, showExampleTranslations: (event.target as HTMLInputElement).checked })
  message.value = success ? '显示偏好已保存。' : '显示偏好已应用，但浏览器未能保存。'
}

</script>

<template>
  <section class="settings-group display-group" aria-labelledby="learning-content-title">
    <h2 id="learning-content-title"><AppIcon name="settings" />{{ t('学习显示') }}</h2>
    <LanguageSelect />
    <label class="setting-row">
      <span>{{ t('显示例句中文翻译') }}</span>
      <input class="setting-switch" type="checkbox" :checked="preferences.showExampleTranslations" @change="setTranslations" />
    </label>
    <p v-if="message" class="success-text" role="status">{{ t(message) }}</p>
  </section>
</template>
