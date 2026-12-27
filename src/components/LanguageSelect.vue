<script setup lang="ts">
import AppIcon from './AppIcon.vue'
import { ref } from 'vue'
import { t } from '../i18n'
import { preferences, savePreferences } from '../stores/preferences'

defineProps<{ compact?: boolean }>()
const saveFailed = ref(false)
function change(event: Event) {
  const language = (event.target as HTMLSelectElement).value === 'en' ? 'en' : 'zh-CN'
  saveFailed.value = !savePreferences({ ...preferences.value, language })
}
</script>

<template>
  <div>
    <label class="language-select" :class="{ compact }">
      <AppIcon v-if="compact" name="globe" :size="17" />
      <span :class="{ 'sr-only': compact }">{{ t('界面语言') }}</span>
      <select :value="preferences.language" @change="change">
        <option lang="zh-CN" value="zh-CN">简体中文</option>
        <option lang="en" value="en">English</option>
      </select>
      <AppIcon v-if="compact" name="chevron" :size="15" />
    </label>
    <p v-if="saveFailed" class="settings-hint" role="status">{{ t('设置已应用，但浏览器未能保存。') }}</p>
  </div>
</template>

<style scoped>
.language-select { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 12px; }
.language-select select { width: auto; margin: 0; }
.compact { position: relative; flex-wrap: nowrap; }
.compact select { appearance: none; cursor: pointer; color: var(--ink); font-size: 14px; padding: 8px 32px 8px 38px; background: #ffffffa6; border-color: #28544822; }
.compact svg { position: absolute; left: 12px; pointer-events: none; color: var(--ink); }
.compact svg:last-child { left: auto; right: 10px; }
</style>
