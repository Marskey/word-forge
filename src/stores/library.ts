import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import type { ReviewInput, Snapshot, WordDraft } from '../domain/models'
import { dueCards, studyStats } from '../domain/learning'
import { repository } from '../adapters/database'
import { vocabularyStats } from '../domain/vocabulary-stats'

export const useLibrary = defineStore('library', () => {
  const data = ref<Snapshot>({ words: [], cards: [], events: [] })
  const ready = ref(false)
  const error = ref('')
  const now = ref(new Date())
  const savedAt = ref<string | null>(null)
  const saving = ref(false)
  const notice = ref('')
  const activeWords = computed(() => data.value.words.filter(w => !w.archivedAt))
  const due = computed(() => dueCards(data.value, now.value))
  const stats = computed(() => studyStats(data.value, now.value))
  const vocabulary = computed(() => vocabularyStats(data.value, now.value))

  async function refresh() {
    try {
      data.value = await repository.snapshot()
      now.value = new Date()
      ready.value = true
      error.value = ''
    } catch (e) {
      error.value = e instanceof Error ? e.message : '本地数据读取失败，请重试。'
      throw e
    }
  }

  async function mutate<T>(work: () => Promise<T>): Promise<T> {
    saving.value = true
    try {
      const result = await work()
      savedAt.value = new Date().toISOString()
      await refresh()
      return result
    } finally { saving.value = false }
  }

  const saveWord = (draft: WordDraft, id?: string, updatedAt?: string) => mutate(() => repository.saveWord(draft, id, updatedAt))
  const archiveWord = (id: string, archived: boolean) => mutate(() => repository.archiveWord(id, archived))
  const deleteWord = (id: string) => mutate(() => repository.deleteWord(id))
  const review = (input: ReviewInput) => mutate(() => repository.review(input))

  return { data, ready, error, now, savedAt, saving, notice, activeWords, due, stats, vocabulary, refresh, saveWord, archiveWord, deleteWord, review }
})
