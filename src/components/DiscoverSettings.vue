<script setup lang="ts">
import { t } from '../i18n'
import { ref } from 'vue'
import AppIcon from './AppIcon.vue'
import { cefrLevels } from '../domain/oxford'
import { useDiscoveryPreferences, type DiscoveryPreferences } from '../stores/discovery-preferences'

const settings = useDiscoveryPreferences()
const levels = ['all', ...cefrLevels] as const
const message = ref('')
function update(value: Partial<DiscoveryPreferences>) {
  message.value = settings.update(value) ? '选词设置已保存。' : ''
}
</script>

<template>
  <section id="discover-settings" class="settings-group discover-group" aria-labelledby="discover-settings-title">
    <div class="section-title">
      <h2 id="discover-settings-title"><AppIcon name="target" />{{ t('发现单词') }}</h2>
      <RouterLink to="/discover" class="text-link">{{ t('重新抽取') }}<AppIcon name="arrow" :size="15" /></RouterLink>
    </div>
    <div class="level-picker" role="radiogroup" :aria-label="t('CEFR 等级')">
      <label v-for="level in levels" :key="level">
        <input type="radio" name="discovery-level" :value="level" :checked="settings.level === level" @change="update({ level })" />
        <span>{{ level === 'all' ? t('全部') : level }}</span>
      </label>
    </div>
    <label class="setting-row">
      <span>{{ t('只看未收藏') }}</span>
      <input class="setting-switch" type="checkbox" :checked="settings.onlyNew" @change="update({ onlyNew: ($event.target as HTMLInputElement).checked })" />
    </label>
    <p v-if="settings.error" class="error-text" role="alert">{{ t(settings.error) }}</p>
    <p v-else class="sr-only" role="status">{{ t(message) }}</p>
  </section>
</template>

<style scoped>
.level-picker {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  margin-block: 14px 6px;
  padding-inline: 4px;
  background: #e7efec;
  border-radius: 8px;
}
.level-picker label { position: relative; padding: 4px 0; }
.level-picker input[type="radio"] {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  min-height: 0;
  margin: 0;
  padding: 0;
  opacity: 0;
  cursor: pointer;
}
.level-picker span {
  display: grid;
  place-items: center;
  min-height: 36px;
  color: #536459;
  border-radius: 6px;
  font-size: 14px;
  font-weight: 550;
}
@media (hover: hover) {
  .level-picker label:hover span { background: #dae9e4; }
}
.level-picker input:checked + span { background: var(--accent); color: #fff; }
.level-picker input:focus-visible + span { outline: 2px solid #389882; outline-offset: 2px; }
@media (forced-colors: active) {
  .level-picker input:checked + span { outline: 2px solid Highlight; }
}
</style>
