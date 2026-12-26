<script setup lang="ts">
import { t } from '../i18n'
import { computed, ref, shallowRef } from 'vue'
import { useLibrary } from '../stores/library'
import { createBackup } from '../adapters/backup'
import { downloadFile, downloadImportTemplate, readImportFile } from '../adapters/data-transfer'
import { audio } from '../adapters/audio'
import type { ImportData } from '../domain/import-data'
import AppIcon from './AppIcon.vue'

const store = useLibrary()
const input = ref<HTMLInputElement>()
const pending = shallowRef<ImportData>()
const filename = ref('')
const checking = ref(false)
const exporting = ref(false)
const importing = ref(false)
const error = ref('')
const message = ref('')
const busy = computed(() => checking.value || exporting.value || importing.value || store.saving)
const existing = computed(() => new Set(store.data.words.map(word => word.lemma)))
const added = computed(() => pending.value?.snapshot.words.filter(word => !existing.value.has(word.lemma)).length ?? 0)
const skipped = computed(() => (pending.value?.snapshot.words.length ?? 0) - added.value + (pending.value?.duplicates ?? 0))
const incomplete = computed(() => pending.value?.snapshot.words.filter(word => !existing.value.has(word.lemma) && !word.meaningZh && !word.definition).length ?? 0)

async function selectFile(event: Event) {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  target.value = ''
  if (!file || busy.value) return
  pending.value = undefined
  error.value = ''
  message.value = ''
  checking.value = true
  try {
    const value = await readImportFile(file)
    await store.refresh()
    filename.value = file.name
    pending.value = value
  } catch (e) { error.value = e instanceof Error ? e.message : '文件读取失败，请重试。' }
  finally { checking.value = false }
}
async function restore() {
  if (!pending.value || busy.value) return
  importing.value = true
  error.value = ''
  message.value = ''
  audio.stop()
  try {
    const result = await store.restore(pending.value)
    message.value = t('已导入 {0} 个单词、{1} 条复习记录，跳过 {2} 个重复单词。', result.added, result.events, result.skipped)
    pending.value = undefined
  } catch (e) { error.value = e instanceof Error ? e.message : '导入失败，请重试。' }
  finally { importing.value = false }
}
async function exportData() {
  if (busy.value) return
  exporting.value = true
  message.value = ''
  error.value = ''
  try {
    await store.refresh()
    const backup = createBackup(store.data)
    downloadFile(JSON.stringify(backup), `wordforge-${backup.exportedAt.slice(0, 10)}.json`, 'application/json')
    message.value = '备份已生成，请确认浏览器已完成下载。'
  } catch (e) { error.value = e instanceof Error ? e.message : '导出失败，请重试。' }
  finally { exporting.value = false }
}
</script>

<template>
  <section id="import-data" class="settings-group transfer-group" aria-labelledby="transfer-title">
    <h2 id="transfer-title"><AppIcon name="archive" />{{ t('导入与备份') }}</h2>
    <div class="data-summary"><span><strong>{{ store.data.words.length }}</strong> {{ t('个单词') }}</span><span><strong>{{ store.data.events.length }}</strong> {{ t('条复习记录') }}</span></div>
    <div class="transfer-actions">
      <div>
        <h3>{{ t('导入单词或恢复备份') }}</h3>
        <p class="muted">{{ t('JSON 备份 · CSV / TSV 表格 · TXT 每行一个单词') }}</p>
        <input ref="input" class="sr-only" type="file" accept=".json,.csv,.tsv,.txt" :aria-label="t('导入文件')" :disabled="busy" @change="selectFile" />
        <div class="setting-actions"><button class="btn btn-primary" :disabled="busy" @click="input?.click()"><AppIcon name="upload" :size="17" />{{ checking ? t('正在读取…') : t('选择导入文件') }}</button><button class="text-link" :disabled="busy" @click="downloadImportTemplate">{{ t('下载 CSV 模板') }}</button></div>
      </div>
      <div>
        <h3>{{ t('备份到文件') }}</h3>
        <button class="btn btn-outline" :disabled="busy" @click="exportData"><AppIcon name="download" :size="17" />{{ exporting ? t('正在生成…') : t('导出 JSON 备份') }}</button>
      </div>
    </div>
    <p v-if="message" class="success-text" role="status">{{ t(message) }}</p>
    <p v-if="error" class="error-text" role="alert">{{ t(error) }}</p>
    <section v-if="pending" class="import-preview" aria-labelledby="import-preview-title">
      <div class="section-title"><h3 id="import-preview-title">{{ filename }}</h3><span class="muted">{{ t('{0} 个单词', pending.snapshot.words.length) }}</span></div>
      <div class="data-summary"><span>{{ t('新增') }} <strong>{{ added }}</strong></span><span>{{ t('重复跳过') }} <strong>{{ skipped }}</strong></span></div>
      <div class="import-table-wrap"><table class="import-table"><thead><tr><th>{{ t('单词') }}</th><th>{{ t('中文释义') }}</th><th>{{ t('处理') }}</th></tr></thead><tbody><tr v-for="word in pending.snapshot.words.slice(0, 20)" :key="word.id"><td lang="en">{{ word.lemma }}</td><td>{{ word.meaningZh || t('待补全') }}</td><td>{{ existing.has(word.lemma) ? t('保留已有') : t('新增') }}</td></tr></tbody></table></div>
      <p v-if="pending.snapshot.words.length > 20" class="settings-hint">{{ t('预览前 20 个单词，确认后导入全部。') }}</p>
      <p v-if="incomplete" class="settings-hint">{{ t('{0} 个单词缺少释义，补全前暂不参加词义与拼写练习。', incomplete) }}</p>
      <p class="settings-hint">{{ t('已有单词、归档状态和学习记录保持不变。') }}</p>
      <div class="flex flex-wrap gap-3"><button class="btn btn-primary" :disabled="busy" @click="restore">{{ importing ? t('正在导入…') : t('确认导入') }}</button><button class="btn btn-outline" :disabled="busy" @click="pending = undefined">{{ t('取消') }}</button></div>
    </section>
  </section>
</template>

<style scoped>
.transfer-group > .data-summary { margin: 10px 0 16px; }
.transfer-actions h3 { font-size: 14px; }
.transfer-actions .muted { font-size: 12px; margin: 4px 0 12px; color: #647467; }
.transfer-actions > div + div { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; border-top: 1px solid #e6e9e0; padding-top: 16px; margin-top: 16px; }
.import-preview { padding-top: 24px; margin-top: 24px; border-top: 1px solid #e6e9e0; }
.import-preview h3 { overflow-wrap: anywhere; min-width: 0; }
.import-preview .data-summary { margin: 16px 0; }
.import-preview > .flex { margin-top: 20px; }
.import-table-wrap { overflow: auto; max-height: 300px; border: 1px solid #e6e9e0; border-radius: 8px; }
.import-table { width: 100%; border-collapse: collapse; font-size: 12px; text-align: left; }
.import-table th { background: #f7f8f4; color: #687965; position: sticky; top: 0; font-weight: 500; }
.import-table th, .import-table td { padding: 12px 14px; border-bottom: 1px solid #eef0e9; overflow-wrap: anywhere; }
.import-table th:last-child, .import-table td:last-child { white-space: nowrap; }
</style>
