<script setup lang="ts">
import { ref } from 'vue'
import { useLibrary } from '../stores/library'
import { downloadBackup } from '../adapters/backup'
import { audio } from '../adapters/audio'
import AppIcon from '../components/AppIcon.vue'
import AudioButton from '../components/AudioButton.vue'
import { preferences, savePreferences, type Preferences } from '../stores/preferences'
import AudioCacheSettings from '../components/AudioCacheSettings.vue'
import LearningContentSettings from '../components/LearningContentSettings.vue'
import PronunciationHelp from '../components/PronunciationHelp.vue'

const store = useLibrary()
const exporting = ref(false)
const message = ref('')
const error = ref('')
const rate = ref(1)
const preferencesMessage = ref('')
function updatePreferences(value: Partial<Preferences>) {
  audio.stop()
  preferencesMessage.value = savePreferences({ ...preferences.value, ...value }) ? '设置已保存在此设备。' : '设置已应用，但浏览器无法持久保存；关闭页面后可能恢复默认。'
}
async function exportData() {
  exporting.value = true
  error.value = ''
  message.value = ''
  try { await store.refresh(); downloadBackup(store.data); message.value = '备份文件已生成，请确认浏览器已完成下载。' }
  catch (e) { error.value = e instanceof Error ? e.message : '导出失败，请重试。' }
  finally { exporting.value = false }
}
</script>

<template>
  <div class="page-heading"><div><p class="eyebrow">MAKE YOURSELF AT HOME</p><h1>数据与设置</h1><p class="muted">你的词库，你的节奏。</p></div><span class="tiny-badge">本地 MVP · v0.1</span></div>
  <LearningContentSettings />
  <AudioCacheSettings />
  <PronunciationHelp />
  <section class="panel settings-panel"><span class="settings-icon sage"><AppIcon name="sound" :size="25" /></span><div><h2>音标与发音来源</h2><label class="settings-rate">默认音标与录音来源<select :value="preferences.pronunciationSource" @change="updatePreferences({ pronunciationSource: ($event.target as HTMLSelectElement).value as Preferences['pronunciationSource'] })"><option value="wiktionary">Wiktionary · IPA · 免费</option><option value="merriam-webster">Merriam-Webster · 已配置词典 · 需 Key</option></select></label><label class="settings-rate">发音播放策略<select :value="preferences.audioMode" @change="updatePreferences({ audioMode: ($event.target as HTMLSelectElement).value as Preferences['audioMode'] })"><option value="prefer-recording">真人优先，可回退系统语音</option><option value="recording-only">仅真人录音，不回退</option><option value="tts">仅系统合成语音（en-US）</option></select></label><p class="settings-hint">默认来源用于新词。已有单词可在“编辑单词”中切换并保存，保留释义与学习记录。音标和录音按同一词典、同一读音成对选择，不把 IPA 自动转换成 MW 标注。</p><p class="settings-hint">Merriam-Webster 需要服务器环境变量 MERRIAM_WEBSTER_API_KEY 与产品设置 MERRIAM_WEBSTER_DICTIONARY（collegiate / learners / sd3）。本地写入 .env.local 后重启，部署时使用 Cloudflare Secret；不要将 Key 填到浏览器或 VITE_ 变量中。</p><p v-if="preferencesMessage" role="status" class="success-text">{{ preferencesMessage }}</p></div></section>
  <section class="panel settings-panel"><span class="settings-icon sage"><AppIcon name="download" :size="25" /></span><div><h2>给学习记录，留一份备份</h2><p class="muted">导出全部个人单词、三种卡片的 FSRS 状态，以及完整复习历史。</p><div class="data-summary"><span><strong>{{ store.data.words.length }}</strong> 个单词</span><span><strong>{{ store.data.cards.length }}</strong> 张卡片</span><span><strong>{{ store.data.events.length }}</strong> 条复习记录</span></div><button class="btn btn-primary" :disabled="exporting" @click="exportData"><AppIcon name="download" :size="17" />{{ exporting ? '正在生成…' : '导出 JSON 备份' }}</button><p v-if="message" role="status" class="success-text">{{ message }}</p><p v-if="error" role="alert" class="error-text">{{ error }}</p><p class="settings-hint">当前版本提供导出；备份恢复与 CSV 导入将随后续阶段提供。备份不包含 MW 英文释义、例句、相关译文及音标录音；这些内容需重新查询，单词和学习记录完整保留。请保留原文件。</p></div></section>
  <section class="panel settings-panel"><span class="settings-icon peach"><AppIcon name="sound" :size="25" /></span><div><h2>发音，听得清楚一点</h2><p class="muted">按上方策略播放所选音标配套的真人录音或系统语音；仅真人模式不会自动回退。</p><label class="settings-rate">试听速度<select v-model.number="rate"><option :value="0.7">0.7× 慢速</option><option :value="1">1× 正常</option><option :value="1.2">1.2× 稍快</option></select></label><AudioButton v-if="preferences.audioMode !== 'recording-only'" text="meditate" :rate="rate" label="试听系统语音" /><p v-else class="settings-hint">当前仅使用真人录音，请到单词详情试听。</p><p v-if="preferences.audioMode !== 'recording-only' && !audio.available()" class="error-text">此浏览器不支持系统合成语音；有可用真人录音的单词仍可播放。</p><p class="settings-hint">此处试听系统语音，默认 en-US；单词详情中可试听该词的实际发音来源。点击后才播放，声音与语速支持取决于浏览器和设备。</p></div></section>
  <section class="panel settings-panel"><span class="settings-icon lavender"><AppIcon name="book" :size="25" /></span><div><h2>关于此设备的数据</h2><p class="muted">当前无需账号，单词与学习记录保存在此浏览器的 IndexedDB 中。清除站点数据、使用隐私浏览或更换设备可能导致数据无法访问，请定期导出。</p><div class="info-note"><AppIcon name="leaf" :size="19" /><span>查词需要联网，账号同步与 PWA 安装尚未开放。</span></div><p class="settings-hint">调度：ts-fsrs 6.0.0 · FSRS-7 · 目标记忆保持率 90%<br />所有时间以 UTC 保存，按本地时区显示。查词会将英文发送给所选词典服务与 Tatoeba；缺少中文释义时，向 MyMemory 发送简短英文解释。复习答案与学习记录不上传。真人录音从所选词典的音频站点播放，系统语音可能使用浏览器厂商的在线服务。备份保留公开内容的作者、来源与许可信息，不包含音频文件。</p></div></section>
</template>
