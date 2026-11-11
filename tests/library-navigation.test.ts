import { beforeEach, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { User } from '@supabase/supabase-js'
import { useAccount } from '../src/stores/account'
import { useLibraryNavigation } from '../src/stores/library-navigation'

beforeEach(() => { setActivePinia(createPinia()) })

it('keeps the list state when the same account session refreshes', () => {
  const account = useAccount(); account.user = { id: 'first' } as User
  const navigation = useLibraryNavigation()
  navigation.query = 'meditate'; navigation.archived = true; navigation.page = 3; navigation.position = { left: 0, top: 4000 }
  account.user = { id: 'first', email: 'first@example.com' } as User
  expect(navigation.query).toBe('meditate')
  expect(navigation.archived).toBe(true)
  expect(navigation.page).toBe(3)
  expect(navigation.position.top).toBe(4000)
})

it('clears the previous account search, filter and scroll position on logout and account switch', () => {
  const account = useAccount(); account.user = { id: 'first' } as User
  const navigation = useLibraryNavigation()
  for (const user of [null, { id: 'second' } as User]) {
    navigation.query = 'private-search'; navigation.archived = true; navigation.page = 3; navigation.position = { left: 0, top: 4000 }
    account.user = user
    expect(navigation.query).toBe('')
    expect(navigation.archived).toBe(false)
    expect(navigation.page).toBe(1)
    expect(navigation.position).toEqual({ left: 0, top: 0 })
  }
})

it('starts from the first page when the search or archive filter changes', () => {
  const navigation = useLibraryNavigation()
  navigation.page = 3; navigation.position = { left: 0, top: 4000 }
  navigation.query = 'meditate'
  expect(navigation.page).toBe(1)
  expect(navigation.position).toEqual({ left: 0, top: 0 })
  navigation.page = 2; navigation.position = { left: 0, top: 2000 }
  navigation.archived = true
  expect(navigation.page).toBe(1)
  expect(navigation.position).toEqual({ left: 0, top: 0 })
})
