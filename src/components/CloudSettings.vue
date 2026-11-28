<script setup lang="ts">
import { locale, t } from '../i18n'
import { computed, onMounted, ref } from 'vue'
import { useAccount } from '../stores/account'
import { useLibrary } from '../stores/library'
import { repository } from '../adapters/database'
import type { Snapshot } from '../domain/models'

const account = useAccount(), library = useLibrary()
const local = ref<Snapshot>({ words: [], cards: [], events: [] })
const confirmed = ref(false), message = ref(''), error = ref('')
const busy = computed(() => account.busy || library.saving || library.syncing)
const added = computed(() => local.value.words.filter(word => !library.data.words.some(existing => existing.lemma === word.lemma)).length)
onMounted(async () => { if (account.user) try { local.value = await repository.snapshot() } catch { error.value = '本机词库暂时无法读取。' } })
async function sync() {
  message.value = ''; error.value = ''
  try { await library.refresh(); message.value = '同步完成。' } catch { /* Library exposes the actual error. */ }
}
async function upload() {
  if (!confirmed.value || busy.value) return
  message.value = ''; error.value = ''
  try {
    const result = await library.uploadLocal()
    message.value = t('已上传 {0} 个单词和 {1} 条复习记录，保留 {2} 个云端已有单词。', result.added, result.events, result.skipped)
    confirmed.value = false
  } catch (e) { error.value = e instanceof Error ? e.message : '上传失败，请重试。' }
}
async function signOut() { try { await account.signOut() } catch { /* Account error is displayed below. */ } }
</script>

<template>
  <section id="cloud-sync" class="panel cloud-panel" aria-labelledby="cloud-title">
    <div class="section-title"><h2 id="cloud-title">{{ t('账号与同步') }}</h2><span v-if="!account.configured" class="tiny-badge">{{ t('未配置') }}</span></div>
    <template v-if="account.configured && account.user">
      <p class="account-email">{{ account.user.email }}</p>
      <p class="sync-state" role="status">{{ library.syncing ? t('正在同步…') : library.syncError ? t('同步未完成，当前显示本机副本') : library.lastSyncedAt ? t('已同步 · {0}', new Date(library.lastSyncedAt).toLocaleTimeString(locale)) : t('等待同步') }}</p>
      <div class="flex flex-wrap gap-3"><button class="btn btn-primary" :disabled="busy" @click="sync">{{ t('立即同步') }}</button><RouterLink to="/account?reset=1" class="btn btn-outline">{{ t('修改密码') }}</RouterLink><button class="btn btn-outline" :disabled="busy" @click="signOut">{{ t('退出登录') }}</button></div>
      <div v-if="added" class="local-upload">
        <h3>{{ t('上传本机词库') }}</h3><p>{{ t('{0} 个单词 · {1} 条复习记录 · {2} 个新词', local.words.length, local.events.length, added) }}</p>
        <label><input v-model="confirmed" type="checkbox" :disabled="busy" />{{ t('上传到 {0}', account.user.email ?? t('当前账号')) }}</label>
        <p class="settings-hint">{{ t('云端已有单词保留原进度；本机词库继续保留。') }}</p>
        <button class="btn btn-outline" :disabled="!confirmed || busy" @click="upload">{{ t('确认上传本机词库') }}</button>
      </div>
    </template>
    <div v-else-if="account.configured" class="flex flex-wrap items-center gap-3"><RouterLink to="/account" class="btn btn-primary">{{ t('登录') }}</RouterLink><span class="settings-hint">{{ t('账号由管理员创建') }}</span></div>
    <p v-else class="settings-hint">{{ t('云同步服务尚未启用。') }}</p>
    <p v-if="message" role="status" class="success-text">{{ t(message) }}</p>
    <p v-if="error || account.error || library.syncError" role="alert" class="error-text">{{ t(error) || t(account.error) || t(library.syncError) }}</p>
  </section>
</template>

<style scoped>
.cloud-panel { padding: 28px; margin-bottom: 22px; scroll-margin-top: 24px; }
.cloud-panel > .section-title { margin-bottom: 20px; }
.cloud-panel span.settings-hint { margin: 0; }
.account-email { font-weight: 600; overflow-wrap: anywhere; }
.sync-state { color: #78896e; font-size: 12px; margin: 10px 0 20px; }
.cloud-panel > [role] { margin-top: 18px; }
.local-upload { border-top: 1px solid #e6e9e0; padding-top: 22px; margin-top: 24px; }
.local-upload > p { font-size: 12px; color: #78896e; margin: 12px 0; }
.local-upload label { display: flex; align-items: center; gap: 10px; overflow-wrap: anywhere; }
.local-upload input { accent-color: #52744a; }
@media (max-width: 700px) { .cloud-panel { padding: 22px 20px; } }
</style>
