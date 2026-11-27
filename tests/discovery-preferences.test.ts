import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { User } from '@supabase/supabase-js'
import { useAccount } from '../src/stores/account'
import { useDiscoveryPreferences } from '../src/stores/discovery-preferences'

let values: Map<string, string>
beforeEach(() => {
  values = new Map()
  vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) } })
  setActivePinia(createPinia())
})
afterEach(() => { vi.unstubAllGlobals() })

it('keeps discovery settings across stores and isolates account changes', () => {
  const account = useAccount()
  account.user = { id: 'one' } as User
  const settings = useDiscoveryPreferences()
  expect(settings.level).toBe('all')
  expect(settings.update({ level: 'B2', onlyNew: true })).toBe(true)
  account.user = { id: 'two' } as User
  expect(settings.level).toBe('all')
  expect(settings.onlyNew).toBe(false)
  settings.update({ level: 'A1' })
  account.user = { id: 'one' } as User
  expect(settings.level).toBe('B2')
  expect(settings.onlyNew).toBe(true)
  setActivePinia(createPinia())
  useAccount().user = { id: 'one' } as User
  expect(useDiscoveryPreferences().level).toBe('B2')
})

it('falls back safely for invalid stored preferences and reports persistence failures', () => {
  values.set('wordforge-oxford-settings-v1:local', JSON.stringify({ level: 'C9', onlyNew: 'yes' }))
  const settings = useDiscoveryPreferences()
  expect(settings.level).toBe('all')
  expect(settings.onlyNew).toBe(false)
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error('quota') } })
  expect(settings.update({ level: 'C1' })).toBe(false)
  expect(settings.level).toBe('C1')
  expect(settings.error).toContain('浏览器未能保存')
})
