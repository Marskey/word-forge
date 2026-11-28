<script setup lang="ts">
import { t } from '../i18n'
import { ref } from 'vue'
import { cefrLevels, type CefrLevel } from '../domain/oxford'
import { useDiscoveryPreferences, type DiscoveryPreferences } from '../stores/discovery-preferences'

const settings = useDiscoveryPreferences()
const message = ref('')
function update(value: Partial<DiscoveryPreferences>) {
  message.value = settings.update(value) ? '选词设置已保存。' : ''
}
</script>

<template>
  <section id="discover-settings" class="panel settings-panel" aria-labelledby="discover-settings-title">
    <div class="discover-settings-body">
      <h2 id="discover-settings-title">{{ t('发现单词') }}</h2>
      <div class="discover-settings-fields">
        <label class="settings-rate">{{ t('等级') }}<select :value="settings.level" :aria-label="t('CEFR 等级')" @change="update({ level: ($event.target as HTMLSelectElement).value as CefrLevel | 'all' })"><option value="all">{{ t('全部') }}</option><option v-for="level in cefrLevels" :key="level" :value="level">{{ level }}</option></select></label>
        <label class="discover-toggle"><input type="checkbox" :checked="settings.onlyNew" @change="update({ onlyNew: ($event.target as HTMLInputElement).checked })" />{{ t('只看未收藏') }}</label>
      </div>
      <p v-if="settings.error" class="error-text" role="alert">{{ t(settings.error) }}</p>
      <p v-else-if="message" class="success-text" role="status">{{ t(message) }}</p>
      <RouterLink to="/discover" class="btn btn-outline">{{ t('重新抽取') }}</RouterLink>
    </div>
  </section>
</template>

<style scoped>
.discover-settings-body { width: 100%; }
.discover-settings-fields { display: flex; align-items: center; flex-wrap: wrap; gap: 24px; margin: 22px 0; }
.discover-settings-fields select { width: auto; min-width: 110px; }
.discover-toggle { display: inline-flex; align-items: center; gap: 10px; font-size: 13px; }
.discover-toggle input { width: 16px; height: 16px; }
.discover-settings-body > p { margin-bottom: 16px; }
@media (max-width: 640px) { .discover-settings-fields { align-items: flex-start; flex-direction: column; gap: 18px; } }
</style>
