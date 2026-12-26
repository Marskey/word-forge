<script setup lang="ts">
import { t } from '../i18n'
import AppIcon from '../components/AppIcon.vue'
import { ref } from 'vue'
import { audio } from '../adapters/audio'
import AudioButton from '../components/AudioButton.vue'
import { preferences, savePreferences, type Preferences } from '../stores/preferences'
import LearningContentSettings from '../components/LearningContentSettings.vue'
import DiscoverSettings from '../components/DiscoverSettings.vue'
import DictionaryDownloadSettings from '../components/DictionaryDownloadSettings.vue'
import DataTransfer from '../components/DataTransfer.vue'
import CloudSettings from '../components/CloudSettings.vue'
import { useLibrary } from '../stores/library'
import { maxAudioLeadInMs, normalizeAudioLeadInMs } from '../domain/audio-playback'

const rate = ref(1)
const library = useLibrary()
const preferencesMessage = ref('')
function updatePreferences(value: Partial<Preferences>) {
  audio.stop()
  preferencesMessage.value = savePreferences({ ...preferences.value, ...value }) ? '设置已保存。' : '设置已应用，但浏览器未能保存。'
}
function updateAudioLeadIn(event: Event) {
  const input = event.target as HTMLInputElement
  const audioLeadInMs = normalizeAudioLeadInMs(input.valueAsNumber)
  input.value = String(audioLeadInMs)
  updatePreferences({ audioLeadInMs })
}
</script>

<template>
  <div class="settings-page">
    <div class="page-heading"><h1>{{ t('数据与设置') }}</h1></div>
    <div class="settings-sheet">
      <LearningContentSettings />
      <CloudSettings />
      <DiscoverSettings />
      <DictionaryDownloadSettings />
      <section class="settings-group audio-group" aria-labelledby="pronunciation-settings-title">
        <h2 id="pronunciation-settings-title"><AppIcon name="headphones" />{{ t('音标与发音来源') }}</h2>
        <label class="setting-row source-row">
          {{ t('首选音标与录音来源') }}
          <select :value="preferences.pronunciationSource" @change="updatePreferences({ pronunciationSource: ($event.target as HTMLSelectElement).value as Preferences['pronunciationSource'] })">
            <option value="wiktionary">Wiktionary · IPA</option>
            <option value="merriam-webster">Merriam-Webster</option>
          </select>
        </label>
        <label class="setting-row source-row">
          {{ t('发音播放策略') }}
          <select :value="preferences.audioMode" @change="updatePreferences({ audioMode: ($event.target as HTMLSelectElement).value as Preferences['audioMode'] })">
            <option value="prefer-recording">{{ t('真人优先，可回退系统语音') }}</option>
            <option value="recording-only">{{ t('仅真人录音，不回退') }}</option>
            <option value="tts">{{ t('仅系统合成语音（en-US）') }}</option>
          </select>
        </label>
        <div class="setting-row">
          <div>
            <label for="audio-delay">{{ t('录音缓冲（毫秒）') }}</label>
            <p id="audio-lead-in-hint" class="settings-hint">{{ t('播放前的静音，0 表示关闭，默认 300 毫秒。') }}</p>
          </div>
          <input id="audio-delay" type="number" inputmode="numeric" min="0" :max="maxAudioLeadInMs" step="1" :value="preferences.audioLeadInMs" aria-describedby="audio-lead-in-hint" @change="updateAudioLeadIn" />
        </div>
        <div class="setting-row audio-preview">
          <label for="preview-rate">{{ t('试听速度') }}</label>
          <select id="preview-rate" v-model.number="rate">
            <option :value="0.7">{{ t('0.7× 慢速') }}</option>
            <option :value="1">{{ t('1× 正常') }}</option>
            <option :value="1.2">{{ t('1.2× 稍快') }}</option>
          </select>
          <AudioButton v-if="preferences.audioMode !== 'recording-only'" text="meditate" :rate="rate" :label="t('试听系统语音')" />
          <p v-else class="settings-hint">{{ t('当前仅使用真人录音，请到单词详情试听。') }}</p>
        </div>
        <p v-if="preferencesMessage" role="status" class="success-text">{{ t(preferencesMessage) }}</p>
        <p v-if="preferences.audioMode !== 'recording-only' && !audio.available()" class="error-text">{{ t('此浏览器不支持系统合成语音。') }}</p>
      </section>
      <DataTransfer />
    </div>
    <p class="settings-hint">{{ library.cloud ? t('词库和复习记录随账号同步；离线词典、显示与发音设置保存在此设备。') : t('当前使用本机词库。登录后可上传并跨设备同步。') }}</p>
  </div>
</template>

<style>
.settings-page { max-width: 1100px; margin-inline: auto; container-type: inline-size; }
.settings-page .page-heading { margin-bottom: 20px; }
.settings-page h1 { letter-spacing: 0; font-size: 27px; }
.settings-sheet { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); background: #fff; border: 1px solid #e1e6dc; border-radius: 8px; }
.settings-group { container-type: inline-size; padding: 20px 26px; min-width: 0; scroll-margin-top: 88px; }
.settings-group:nth-child(even) { border-left: 1px solid #e6e9e0; }
.settings-group:nth-child(n + 3) { border-top: 1px solid #e6e9e0; }
.settings-group > :first-child { margin-bottom: 8px; }
.settings-group h2 { display: flex; align-items: center; gap: 10px; font-size: 16px; }
.settings-group h2 svg { box-sizing: content-box; padding: 7px; color: #47654d; background: #edf3e8; border-radius: 8px; }
.cloud-group h2 svg, .audio-group h2 svg { color: #3e6875; background: #eaf2f5; }
.discover-group h2 svg, .transfer-group h2 svg { color: #94653d; background: #f8efe1; }
.settings-page .settings-hint { font-size: 12px; line-height: 1.6; color: #68786b; margin-top: 4px; }
.settings-page > .settings-hint { margin: 16px 0; }
.settings-group .success-text, .settings-group .error-text { margin-top: 8px; font-size: 13px; }
.settings-sheet .btn { font-size: 13px; min-height: 38px; padding: 8px 14px; gap: 7px; }
.settings-sheet .text-link { font-size: 13px; min-height: 36px; }
.setting-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.settings-group > .setting-actions { margin-top: 6px; }
.settings-sheet :is(.setting-row, .language-select) { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 52px; padding: 6px 0; }
.settings-sheet .setting-row, .settings-sheet label { color: #394f41; font-size: 14px; font-weight: 450; }
.settings-sheet select, .settings-sheet input[type="number"] { width: 136px; flex-shrink: 0; max-width: 100%; min-width: 0; margin: 0; padding: 7px 10px; min-height: 38px; font-size: 14px; font-weight: 400; border-radius: 7px; }
.settings-sheet select { cursor: pointer; }
.settings-sheet .language-select select { width: 136px; }
.dictionary-status span + span { white-space: nowrap; font-variant-numeric: tabular-nums; }
.settings-sheet .source-row select { width: 240px; }
.settings-sheet input[type="number"] { width: 92px; }
.settings-sheet .setting-row:has(.setting-switch) { cursor: pointer; }
.setting-switch { appearance: none; position: relative; flex: 0 0 42px; width: 42px; height: 24px; margin: 0; padding: 0; border-radius: 16px; background: #ced6cc; cursor: pointer; }
.setting-switch::after { content: ''; position: absolute; width: 18px; height: 18px; top: 3px; left: 3px; border-radius: 50%; background: white; box-shadow: 0 1px 3px #263e3530; }
.setting-switch:checked { background: #4d744e; }
.setting-switch:checked::after { transform: translateX(18px); }
.setting-switch:focus-visible { outline: 3px solid #94af6d; outline-offset: 3px; }
.settings-sheet .audio-preview { flex-wrap: wrap; gap: 8px; }
.audio-preview label { margin-right: auto; }
.settings-sheet .audio-preview select { width: 124px; }
.audio-preview .audio-control { display: contents; }
.audio-preview .audio-source-label { display: none; }
.audio-preview p { flex-basis: 100%; }
.settings-sheet .data-summary { font-size: 13px; color: #68786b; gap: 18px; }
.settings-sheet .data-summary strong { font-size: 18px; }
@container (max-width: 819px) {
  .settings-sheet { grid-template-columns: minmax(0, 1fr); }
  .settings-group { padding: 16px 20px; }
  .settings-group:nth-child(even) { border-left: 0; border-top: 1px solid #e6e9e0; }
  .settings-page h1 { font-size: 24px; }
}
@container (max-width: 410px) {
  .settings-sheet .source-row { flex-direction: column; align-items: stretch; gap: 6px; }
  .settings-sheet .source-row select { width: 100%; }
  .audio-preview .audio-control .btn { flex-basis: 100%; }
  .cloud-group .setting-row { flex-wrap: wrap; gap: 4px 10px; }
}
@container (max-width: 295px) {
  .settings-sheet .language-select select { width: 112px; }
}
@media (max-width: 700px), (pointer: coarse) {
  .settings-sheet .btn, .settings-sheet .text-link { min-height: 44px; }
  .settings-sheet select, .settings-sheet input[type="number"] { font-size: 16px; min-height: 44px; }
  .settings-sheet .btn { padding-inline: 11px; }
  .settings-group { padding: 16px; }
  .settings-sheet .setting-actions { gap: 8px; }
}
</style>
