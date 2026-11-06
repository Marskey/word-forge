<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { aiCapabilities, type AiCapabilities } from '../adapters/learning-content'
import { preferences, savePreferences } from '../stores/preferences'
const config = ref<AiCapabilities>()
const error = ref('')
const message = ref('')
async function refresh() {
  error.value = ''
  try { config.value = await aiCapabilities() }
  catch (e) { error.value = e instanceof Error ? e.message : '配置读取失败。' }
}
function set(field: 'showEnglishDefinitions' | 'showExampleTranslations', event: Event) {
  const success = savePreferences({ ...preferences.value, [field]: (event.target as HTMLInputElement).checked })
  message.value = success ? '显示偏好已保存。' : '显示偏好已应用，但浏览器未能保存。'
}
onMounted(refresh)
</script>

<template>
  <section class="panel settings-panel" aria-labelledby="learning-content-title"><div><h2 id="learning-content-title">中文优先与双语学习</h2><p class="muted">中文释义优先显示，简单英文释义可逐条展开或收起；拼写题始终先收起英文。</p><label class="learning-toggle"><input type="checkbox" :checked="preferences.showEnglishDefinitions" @change="set('showEnglishDefinitions', $event)" />默认展开简单英文释义</label><label class="learning-toggle"><input type="checkbox" :checked="preferences.showExampleTranslations" @change="set('showExampleTranslations', $event)" />显示例句中文翻译</label><p v-if="message" class="success-text" role="status">{{ message }}</p><h3 class="mt-4">DeepSeek 内容补全</h3><p class="settings-hint">{{ config?.configured ? `服务器已配置 · ${config.model}。查词缺少内容时自动补全，也可在编辑器手动补全。` : '尚未配置。在 .env.local 填写 DEEPSEEK_API_KEY 后重启服务；Cloudflare 部署时设置为服务端 Secret。' }}</p><p class="settings-hint">API Key 只填写在服务器，不输入网页。只发送当前英文单词及词义内容，不发送复习答案或历史。生成结果标注 AI 来源并允许修改；本机缓存避免重复生成。</p><button class="text-link" @click="refresh">刷新 DeepSeek 配置状态</button><p v-if="error" class="error-text" role="alert">{{ error }}</p></div></section>
</template>
