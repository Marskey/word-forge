<script setup lang="ts">
import { ref } from 'vue'
import { audio } from '../adapters/audio'
import AudioButton from '../components/AudioButton.vue'
import { preferences, savePreferences, type Preferences } from '../stores/preferences'
import AudioCacheSettings from '../components/AudioCacheSettings.vue'
import LearningContentSettings from '../components/LearningContentSettings.vue'
import DataTransfer from '../components/DataTransfer.vue'
import CloudSettings from '../components/CloudSettings.vue'
import { useLibrary } from '../stores/library'

const rate = ref(1)
const library = useLibrary()
const preferencesMessage = ref('')
function updatePreferences(value: Partial<Preferences>) {
  audio.stop()
  preferencesMessage.value = savePreferences({ ...preferences.value, ...value }) ? '设置已保存。' : '设置已应用，但浏览器未能保存。'
}
</script>

<template>
  <div class="page-heading"><h1>数据与设置</h1></div>
  <CloudSettings />
  <DataTransfer />
  <LearningContentSettings />
  <section class="panel settings-panel" aria-labelledby="pronunciation-settings-title">
    <div>
      <h2 id="pronunciation-settings-title">音标与发音来源</h2>
      <div class="settings-fields">
        <label class="settings-rate">默认音标与录音来源<select :value="preferences.pronunciationSource" @change="updatePreferences({ pronunciationSource: ($event.target as HTMLSelectElement).value as Preferences['pronunciationSource'] })"><option value="wiktionary">Wiktionary · IPA</option><option value="merriam-webster">Merriam-Webster</option></select></label>
        <label class="settings-rate">发音播放策略<select :value="preferences.audioMode" @change="updatePreferences({ audioMode: ($event.target as HTMLSelectElement).value as Preferences['audioMode'] })"><option value="prefer-recording">真人优先，可回退系统语音</option><option value="recording-only">仅真人录音，不回退</option><option value="tts">仅系统合成语音（en-US）</option></select></label>
      </div>
      <p v-if="preferencesMessage" role="status" class="success-text">{{ preferencesMessage }}</p>
      <div class="settings-preview">
        <label class="settings-rate">试听速度<select v-model.number="rate"><option :value="0.7">0.7× 慢速</option><option :value="1">1× 正常</option><option :value="1.2">1.2× 稍快</option></select></label>
        <AudioButton v-if="preferences.audioMode !== 'recording-only'" text="meditate" :rate="rate" label="试听系统语音" />
        <p v-else class="settings-hint">当前仅使用真人录音，请到单词详情试听。</p>
      </div>
      <p v-if="preferences.audioMode !== 'recording-only' && !audio.available()" class="error-text">此浏览器不支持系统合成语音。</p>
    </div>
  </section>
  <AudioCacheSettings />
  <p class="settings-hint">{{ library.cloud ? '词库和复习记录随账号同步；离线录音、显示与发音设置保存在此设备。' : '当前使用本机词库。登录后可上传并跨设备同步。' }}</p>
</template>

<style scoped>
.settings-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 24px; }
.settings-fields .settings-rate { display: flex; flex-direction: column; align-items: stretch; gap: 10px; }
.settings-fields select { width: 100%; min-width: 0; }
.settings-preview { display: flex; align-items: center; flex-wrap: wrap; gap: 24px; border-top: 1px solid #eef0e9; margin-top: 24px; padding-top: 8px; }
@media (max-width: 900px) { .settings-fields { grid-template-columns: 1fr; gap: 0; } }
</style>
