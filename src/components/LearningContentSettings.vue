<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { aiCapabilities, type AiCapabilities } from '../adapters/learning-content'
import { preferences, savePreferences } from '../stores/preferences'
import { useAccount } from '../stores/account'
import BatchSensePriorities from './BatchSensePriorities.vue'
const account = useAccount()
const config = ref<AiCapabilities>()
const error = ref('')
const message = ref('')
const loading = ref(false)
async function refresh() {
  if (loading.value) return
  loading.value = true
  error.value = ''
  try { config.value = await aiCapabilities() }
  catch (e) { config.value = undefined; error.value = e instanceof Error ? e.message : '配置读取失败。' }
  finally { loading.value = false }
}
function set(field: 'showEnglishDefinitions' | 'showExampleTranslations', event: Event) {
  const success = savePreferences({ ...preferences.value, [field]: (event.target as HTMLInputElement).checked })
  message.value = success ? '显示偏好已保存。' : '显示偏好已应用，但浏览器未能保存。'
}
onMounted(refresh)
</script>

<template>
  <div class="learning-settings-grid">
    <section class="panel learning-settings-card" aria-labelledby="learning-content-title">
      <h2 id="learning-content-title">学习显示</h2>
      <div class="learning-options">
        <label class="learning-toggle">
          <span>默认展开简单英文释义</span>
          <input type="checkbox" :checked="preferences.showEnglishDefinitions" @change="set('showEnglishDefinitions', $event)" />
        </label>
        <label class="learning-toggle">
          <span>显示例句中文翻译</span>
          <input type="checkbox" :checked="preferences.showExampleTranslations" @change="set('showExampleTranslations', $event)" />
        </label>
      </div>
      <p v-if="message" class="success-text" role="status">{{ message }}</p>
    </section>

    <section class="panel learning-settings-card" aria-labelledby="deepseek-settings-title">
      <div class="card-heading">
        <h2 id="deepseek-settings-title">DeepSeek 内容补全</h2>
        <span class="config-badge" :class="{ configured: !loading && !error && config?.configured }" role="status">{{ loading ? '读取中' : error ? '读取失败' : config?.configured ? '已配置' : '未配置' }}</span>
      </div>
      <div class="ai-config-row">
        <code v-if="config?.configured">{{ config.model }}</code>
        <span v-else class="card-note">{{ loading ? '正在读取配置…' : error ? '暂未读取到配置' : '配置 Key 后启用' }}</span>
        <button type="button" class="text-link" aria-label="刷新 DeepSeek 配置状态" :disabled="loading" @click="refresh">{{ loading ? '刷新中…' : '刷新状态' }}</button>
      </div>
      <p v-if="config?.configured && config.accessConfigured === false" class="settings-hint">AI 访问权限尚未配置，请联系管理员。</p>
      <p v-else-if="config?.configured && config.requiresAuth && !account.user" class="settings-hint"><RouterLink to="/account" class="text-link">登录后使用 AI</RouterLink></p>
      <p v-if="error" class="error-text" role="alert">{{ error }}</p>
      <BatchSensePriorities :config="config" :loading="loading" />
    </section>
  </div>
</template>

<style scoped>
.learning-settings-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 22px; margin-bottom: 22px; }
.learning-settings-card { padding: 26px 28px; min-width: 0; }
.card-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.card-note { color: #758278; font-size: 11px; line-height: 1.8; }
.learning-options { margin: 18px 0 14px; }
.learning-toggle { display: flex; align-items: center; justify-content: space-between; gap: 18px; min-height: 56px; padding: 12px 0; font-size: 13px; color: #394e3f; cursor: pointer; }
.learning-toggle + .learning-toggle { border-top: 1px solid #eef0e9; }
.learning-toggle input { appearance: none; position: relative; flex: 0 0 40px; width: 40px; height: 24px; padding: 0; margin: 0; border: 1px solid #cbd4c6; border-radius: 20px; background: #e5e9e0; cursor: pointer; }
.learning-toggle input::after { content: ''; position: absolute; width: 18px; height: 18px; top: 2px; left: 2px; border-radius: 50%; background: #fff; box-shadow: 0 1px 3px #293b3320; }
.learning-toggle input:checked { background: #52744a; border-color: #52744a; }
.learning-toggle input:checked::after { left: 18px; }
.learning-toggle input:focus-visible { outline: 3px solid #94af6d; outline-offset: 4px; }
.learning-settings-card .success-text { margin-bottom: 8px; }
.config-badge { display: inline-flex; align-items: center; gap: 6px; padding: 3px 9px; border-radius: 20px; font-size: 11px; color: #727d6c; background: #f1f3ed; white-space: nowrap; }
.config-badge::before { content: ''; width: 5px; height: 5px; border-radius: 50%; background: currentColor; }
.config-badge.configured { color: #4c7141; background: #edf4e7; }
.ai-config-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 56px; margin: 22px 0 0; padding: 8px 14px; border-radius: 8px; background: #f7f8f4; }
.ai-config-row code { min-width: 0; overflow-wrap: anywhere; font-size: 12px; color: #4b6151; }
.ai-config-row button { flex-shrink: 0; min-height: 36px; }
@media (max-width: 1050px) { .learning-settings-grid { grid-template-columns: 1fr; } }
@media (max-width: 700px) { .learning-settings-card { padding: 22px 20px; } .learning-settings-card h2 { font-size: 16px; } }
</style>
