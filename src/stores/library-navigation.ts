import { ref, watch } from 'vue'
import { defineStore } from 'pinia'
import { useAccount } from './account'

export const useLibraryNavigation = defineStore('library-navigation', () => {
  const account = useAccount()
  const query = ref('')
  const archived = ref(false)
  const page = ref(1)
  const position = ref({ left: 0, top: 0 })
  watch([query, archived], () => {
    page.value = 1; position.value = { left: 0, top: 0 }
  }, { flush: 'sync' })
  // Keep list navigation within this session, and clear it on account changes.
  watch(() => account.scope, () => {
    query.value = ''; archived.value = false; page.value = 1; position.value = { left: 0, top: 0 }
  }, { flush: 'sync' })
  return { query, archived, page, position }
})
