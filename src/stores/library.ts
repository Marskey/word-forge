import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import type { ReviewInput, Snapshot, WordDraft } from '../domain/models'
import type { LibraryRepository, ReviewCard } from '../domain/repository'
import { studyStats } from '../domain/learning'
import { buildStudyQueue } from '../domain/study-queue'
import { LocalRepository, repository } from '../adapters/database'
import { vocabularyStats } from '../domain/vocabulary-stats'
import { importData } from '../adapters/data-transfer'
import type { ImportData } from '../domain/import-data'
import { CloudRepository } from '../adapters/cloud-repository'
import { getCloudClient } from '../adapters/supabase'
import { setAudioCacheScope } from '../adapters/audio-cache'
import { audio } from '../adapters/audio'
import { schedulerAdapter } from '../adapters/scheduler'
import { useAccount } from './account'

const empty = (): Snapshot => ({ words: [], cards: [], events: [] })
export const useLibrary = defineStore('library', () => {
  const account = useAccount()
  const data = ref<Snapshot>(empty())
  const ready = ref(false)
  const error = ref('')
  const now = ref(new Date())
  const savedAt = ref<string | null>(null)
  const saving = ref(false)
  const notice = ref('')
  const syncing = ref(false)
  const syncError = ref('')
  const lastSyncedAt = ref<string | null>(null)
  const cloud = computed(() => Boolean(account.user))
  const activeWords = computed(() => data.value.words.filter(w => !w.archivedAt))
  const studyPlan = computed(() => buildStudyQueue(data.value, now.value))
  const due = computed(() => studyPlan.value.cards)
  const stats = computed(() => ({ ...studyStats(data.value, now.value), due: due.value.length }))
  const vocabulary = computed(() => vocabularyStats(data.value, now.value))
  let backend: LibraryRepository = repository
  let cache: LocalRepository | undefined
  let scope = 'local', generation = 0, refreshSequence = 0

  function selectScope() {
    if (scope === account.scope) return
    scope = account.scope; generation++; refreshSequence++
    const previous = cache
    cache = account.user ? new LocalRepository(`wordforge-user-v1:${account.user.id}`) : undefined
    backend = account.user ? new CloudRepository(getCloudClient()!, account.user.id) : repository
    data.value = empty(); ready.value = false; saving.value = false
    error.value = ''; syncError.value = ''; notice.value = ''; lastSyncedAt.value = null; savedAt.value = null
    audio.stop(); audio.clearPrepared()
    void previous?.close()
    void setAudioCacheScope(account.user?.id).catch(() => undefined)
  }
  watch(() => account.scope, () => { selectScope(); void refresh().catch(() => undefined) }, { flush: 'sync' })

  async function refresh() {
    await account.initialize()
    selectScope()
    if (!account.user) { data.value = empty(); ready.value = true; return }
    const current = generation, sequence = ++refreshSequence, source = backend, localCache = cache
    const active = () => generation === current && refreshSequence === sequence
    syncing.value = cloud.value
    if (localCache && !ready.value) {
      try { const snapshot = await localCache.snapshot(); if (active()) { data.value = snapshot; ready.value = true } }
      catch { /* The authoritative cloud read can still succeed. */ }
    }
    try {
      const snapshot = await source.snapshot()
      if (!active()) return
      data.value = snapshot; now.value = new Date(); ready.value = true; error.value = ''; syncError.value = ''
      if (localCache) {
        lastSyncedAt.value = new Date().toISOString()
        try { await localCache.replaceSnapshot(snapshot) }
        catch { if (active()) notice.value = '云端已同步，本机副本未能保存；离线查看可能不可用。' }
      }
    } catch (e) {
      if (!active()) return
      if (localCache) { syncError.value = e instanceof Error ? e.message : '云端同步失败，请重试。'; ready.value = true }
      else error.value = e instanceof Error ? e.message : '本地数据读取失败，请重试。'
      throw e
    } finally { if (active()) syncing.value = false }
  }

  async function mutate<T>(work: (source: LibraryRepository) => Promise<T>, apply?: (result: T) => void): Promise<T> {
    await account.initialize(); selectScope()
    if (!account.user) throw new Error('请先登录后使用此功能。')
    if (saving.value) throw new Error('正在保存，请稍候。')
    if (cloud.value && !navigator.onLine) throw new Error('当前离线。账号词库需要联网保存，恢复网络后可重试。')
    const current = generation, source = backend
    saving.value = true
    try {
      const result = await work(source)
      if (generation !== current) throw new Error('账号已切换，请在当前账号重新打开页面。')
      savedAt.value = new Date().toISOString()
      if (apply) {
        // An older snapshot must not replace the committed update.
        refreshSequence++
        apply(result)
      }
      const refreshed = refresh().catch(e => {
        if (generation !== current) return
        if (cloud.value) notice.value = '操作已保存到云端，列表暂未刷新，请稍后重新同步。'
        else if (!apply) throw e
      })
      if (!apply) await refreshed
      return result
    } finally { if (generation === current) saving.value = false }
  }

  const saveWord = (draft: WordDraft, id?: string, updatedAt?: string) => mutate(source => source.saveWord(draft, id, updatedAt))
  const archiveWord = (id: string, archived: boolean) => mutate(source => source.archiveWord(id, archived))
  const deleteWord = (id: string) => mutate(source => source.deleteWord(id))
  async function review(input: ReviewInput, item: ReviewCard) {
    const scopeGeneration = generation
    const { card } = item
    const result = await mutate(async source => {
      if (generation !== scopeGeneration) throw new Error('账号已切换，请在当前账号重新打开页面。')
      const { fsrsState, dueAt, stage } = (await schedulerAdapter()).review(card.fsrsState, input.rating, new Date(input.reviewedAt))
      const event = await source.review(input, item)
      const updated = { ...card, fsrsState, dueAt, stage, lastReviewAt: event.reviewedAt, reviewCount: card.reviewCount + 1,
        version: card.version + 1, updatedAt: event.createdAt }
      return { card: updated, event }
    }, ({ card: updated, event }) => {
      const snapshot = data.value
      const index = snapshot.cards.findIndex(c => c.id === updated.id)
      if (index === -1) return
      if (snapshot.cards[index]!.version < updated.version) snapshot.cards[index] = updated
      if (!snapshot.events.some(e => e.id === event.id)) snapshot.events.push(event)
      now.value = new Date()
    })
    return result.card
  }
  const restore = (value: ImportData) => mutate(source => importData(value, source))
  const uploadLocal = () => mutate(async source => {
    if (!account.user || source === repository) throw new Error('请先登录目标账号。')
    return source.importSnapshot(await repository.snapshot())
  })
  return { data, ready, error, now, savedAt, saving, notice, activeWords, studyPlan, due, stats, vocabulary, cloud, syncing, syncError, lastSyncedAt,
    refresh, saveWord, archiveWord, deleteWord, review, restore, uploadLocal }
})
