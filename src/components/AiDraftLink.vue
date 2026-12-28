<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref } from 'vue'
import { Link2, Unlink } from '@lucide/vue'
import { accountFetch } from '../adapters/api'
import { completeWordJson, type EditorWord } from '../domain/word-json'
import { t } from '../i18n'

const props = defineProps<{ current: EditorWord; disabled: boolean }>()
const emit = defineEmits<{ start: []; apply: [word: EditorWord] }>()
const endpoint = '/api/ai-draft'
const busy = ref(false)
const token = ref('')
const fallback = ref('')
const manual = ref<HTMLInputElement>()
const message = ref('')
const error = ref('')
let timer: ReturnType<typeof setTimeout> | undefined
let disposed = false
let expires = 0

function cancel() {
  clearTimeout(timer)
  if (token.value) {
    void accountFetch(endpoint + '?id=' + token.value, { method: 'DELETE', keepalive: true }).catch(() => undefined)
  }
  token.value = fallback.value = message.value = error.value = ''
}
onBeforeUnmount(() => { disposed = true; cancel() })

async function poll(id: string) {
  if (disposed || token.value !== id) return
  try {
    const response = await accountFetch(endpoint + '?id=' + id, { signal: AbortSignal.timeout(10000) })
    const data = response.ok ? await response.json() : null
    if (disposed || token.value !== id) return
    if (response.status === 410 || Date.now() >= expires) {
      cancel()
      error.value = t('链接已过期，请重新复制。')
      return
    }
    if (!response.ok) throw new Error()
    error.value = ''
    if (data.draft && !props.disabled) {
      cancel()
      try {
        const word = completeWordJson(JSON.stringify(data.draft), props.current)
        emit('apply', word)
        message.value = t('已收到 AI 草稿')
      } catch { error.value = t('AI 草稿无效，请重新复制链接。') }
      return
    }
  } catch {
    if (disposed || token.value !== id) return
    if (Date.now() >= expires) { cancel(); error.value = t('链接已过期，请重新复制。'); return }
    error.value = t('暂时无法获取草稿，正在重试…')
  }
  timer = setTimeout(() => void poll(id), 3000)
}

async function copy() {
  if (busy.value) return
  busy.value = true
  error.value = message.value = ''
  try {
    if (!token.value) {
      emit('start')
      const response = await accountFetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lemma: props.current.lemma }), signal: AbortSignal.timeout(12000) })
      const data = await response.json()
      if (!response.ok || !data.token) { error.value = t(data.error || 'AI 接口暂不可用。'); return }
      token.value = data.token
      if (disposed) { cancel(); return }
      expires = Date.now() + 600000
      timer = setTimeout(() => void poll(data.token), 2000)
    }
    const url = new URL(endpoint, location.origin)
    url.searchParams.set('token', token.value)
    try {
      await navigator.clipboard.writeText(url.href)
      if (token.value) message.value = t('已复制 · 等待 AI 提交')
      fallback.value = ''
    } catch {
      fallback.value = url.href
      await nextTick()
      manual.value?.select()
    }
  } catch { error.value = t('AI 接口暂不可用。') }
  finally { busy.value = false }
}
</script>

<template>
  <div class="draft-tools">
    <button type="button" class="text-link" :disabled="disabled || busy" @click="copy">
      <Link2 :size="15" aria-hidden="true" />{{ busy ? t('生成链接中…') : t('复制 AI 接口地址') }}
    </button>
    <span v-if="message" class="muted text-xs" role="status">{{ message }}</span>
    <span v-if="token" class="muted text-xs">{{ t('有效期 10 分钟') }}</span>
    <button v-if="token" type="button" class="text-link" @click="cancel"><Unlink :size="14" aria-hidden="true" />{{ t('撤销链接') }}</button>
    <input v-if="fallback" ref="manual" readonly :aria-label="t('AI 接口地址')" :value="fallback" @focus="manual?.select()" />
    <span v-if="error" role="alert" class="error-text">{{ error }}</span>
  </div>
</template>

<style scoped>
.draft-tools { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 14px; min-width: 0; }
.draft-tools input { flex-basis: 100%; }
</style>
