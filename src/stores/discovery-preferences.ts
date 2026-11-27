import { computed, onScopeDispose, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import { cefrLevels, type CefrLevel } from '../domain/oxford'
import { useAccount } from './account'

export interface DiscoveryPreferences { level: CefrLevel | 'all'; onlyNew: boolean }
const defaults = (): DiscoveryPreferences => ({ level: 'all', onlyNew: false })

function normalize(value: Partial<DiscoveryPreferences> | null): DiscoveryPreferences {
  return { level: cefrLevels.includes(value?.level as CefrLevel) ? value!.level! : 'all', onlyNew: value?.onlyNew === true }
}

export const useDiscoveryPreferences = defineStore('discovery-preferences', () => {
  const account = useAccount()
  const settings = ref<DiscoveryPreferences>(defaults())
  const error = ref('')
  const level = computed(() => settings.value.level)
  const onlyNew = computed(() => settings.value.onlyNew)
  const key = () => `wordforge-oxford-settings-v1:${account.scope}`

  function load() {
    settings.value = defaults()
    error.value = ''
    if (typeof localStorage === 'undefined') return
    try { settings.value = normalize(JSON.parse(localStorage.getItem(key()) ?? '{}')) }
    catch { error.value = '无法读取选词设置，已使用默认值。' }
  }

  function update(value: Partial<DiscoveryPreferences>): boolean {
    settings.value = normalize({ ...settings.value, ...value })
    try {
      localStorage.setItem(key(), JSON.stringify(settings.value))
      error.value = ''
      return true
    } catch { error.value = '设置已应用，但浏览器未能保存。'; return false }
  }

  watch(() => account.scope, load, { immediate: true, flush: 'sync' })
  if (typeof window !== 'undefined') {
    const changed = (event: StorageEvent) => { if (event.key === null || event.key === key()) load() }
    window.addEventListener('storage', changed)
    onScopeDispose(() => window.removeEventListener('storage', changed))
  }
  return { level, onlyNew, error, update }
})
