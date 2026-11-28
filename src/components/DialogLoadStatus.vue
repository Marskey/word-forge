<script setup lang="ts">
import { t } from '../i18n'
defineProps<{ error?: Error }>()
function reopen() { window.location.reload() }
</script>

<template>
  <div class="dialog-load-status notice" :role="error ? 'alert' : 'status'">
    <template v-if="error">{{ t('弹窗加载失败。') }}<button type="button" class="btn btn-soft" @click="reopen">{{ t('重新打开页面') }}</button></template>
    <template v-else>{{ t('正在打开…') }}</template>
  </div>
</template>

<style scoped>
.dialog-load-status { position: fixed; top: 16px; left: 50%; transform: translateX(-50%); z-index: 50; width: max-content; max-width: calc(100% - 32px); }
</style>
