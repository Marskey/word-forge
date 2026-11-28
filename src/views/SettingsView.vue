<script setup lang="ts">
import { t } from '../i18n'
import LanguageSelect from '../components/LanguageSelect.vue'
import { ref } from 'vue'
import { audio } from '../adapters/audio'
import AudioButton from '../components/AudioButton.vue'
import { preferences, savePreferences, type Preferences } from '../stores/preferences'
import AudioCacheSettings from '../components/AudioCacheSettings.vue'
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
  if (value.audioLeadInMs !== undefined && value.audioLeadInMs !== preferences.value.audioLeadInMs) audio.clearPrepared()
  else audio.stop()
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
  <div class="page-heading"><h1>{{ t('数据与设置') }}</h1><LanguageSelect /></div>
  <CloudSettings />
  <DataTransfer />
  <LearningContentSettings />
  <DiscoverSettings />
  <DictionaryDownloadSettings />
  <section class="panel settings-panel" aria-labelledby="pronunciation-settings-title">
    <div>
      <h2 id="pronunciation-settings-title">{{ t('音标与发音来源') }}</h2>
      <div class="settings-fields">
        <label class="settings-rate">{{ t('首选音标与录音来源') }}<select :value="preferences.pronunciationSource" @change="updatePreferences({ pronunciationSource: ($event.target as HTMLSelectElement).value as Preferences['pronunciationSource'] })"><option value="wiktionary">Wiktionary · IPA</option><option value="merriam-webster">Merriam-Webster</option></select></label>
        <label class="settings-rate">{{ t('发音播放策略') }}<select :value="preferences.audioMode" @change="updatePreferences({ audioMode: ($event.target as HTMLSelectElement).value as Preferences['audioMode'] })"><option value="prefer-recording">{{ t('真人优先，可回退系统语音') }}</option><option value="recording-only">{{ t('仅真人录音，不回退') }}</option><option value="tts">{{ t('仅系统合成语音（en-US）') }}</option></select></label>
        <div>
          <label class="settings-rate">{{ t('录音缓冲（毫秒）') }}<input type="number" min="0" :max="maxAudioLeadInMs" step="1" :value="preferences.audioLeadInMs" aria-describedby="audio-lead-in-hint" @change="updateAudioLeadIn" /></label>
          <p id="audio-lead-in-hint" class="settings-hint">{{ t('播放前的静音，0 表示关闭，默认 300 毫秒。') }}</p>
        </div>
      </div>
      <p v-if="preferencesMessage" role="status" class="success-text">{{ t(preferencesMessage) }}</p>
      <div class="settings-preview">
        <label class="settings-rate">{{ t('试听速度') }}<select v-model.number="rate"><option :value="0.7">{{ t('0.7× 慢速') }}</option><option :value="1">{{ t('1× 正常') }}</option><option :value="1.2">{{ t('1.2× 稍快') }}</option></select></label>
        <AudioButton v-if="preferences.audioMode !== 'recording-only'" text="meditate" :rate="rate" :label="t('试听系统语音')" />
        <p v-else class="settings-hint">{{ t('当前仅使用真人录音，请到单词详情试听。') }}</p>
      </div>
      <p v-if="preferences.audioMode !== 'recording-only' && !audio.available()" class="error-text">{{ t('此浏览器不支持系统合成语音。') }}</p>
    </div>
  </section>
  <AudioCacheSettings />
  <p class="settings-hint">{{ library.cloud ? t('词库和复习记录随账号同步；离线录音、显示与发音设置保存在此设备。') : t('当前使用本机词库。登录后可上传并跨设备同步。') }}</p>
</template>

<style scoped>
.settings-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 24px; }
.settings-fields .settings-rate { display: flex; flex-direction: column; align-items: stretch; gap: 10px; }
.settings-fields select, .settings-fields input { width: 100%; min-width: 0; margin-top: 0; }
.settings-preview { display: flex; align-items: center; flex-wrap: wrap; gap: 24px; border-top: 1px solid #eef0e9; margin-top: 24px; padding-top: 8px; }
@media (max-width: 900px) { .settings-fields { grid-template-columns: 1fr; gap: 0; } }
</style>
