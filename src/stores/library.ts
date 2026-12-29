import { computed, ref, shallowRef, watch } from 'vue'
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
import { remoteWord, sameQueue, wordConflict, type WordSyncConflict, WordSyncConflictError } from '../adapters/word-conflict'
import { getCloudClient } from '../adapters/supabase'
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
  const pending = ref(0)
  const syncError = ref('')
  const lastSyncedAt = ref<string | null>(null)
  const conflict = shallowRef<WordSyncConflict | null>(null)
  const conflictDeferred = ref(false)
  const conflictError = ref('')
  const cloud = computed(() => Boolean(account.user))
  const activeWords = computed(() => data.value.words.filter(w => !w.archivedAt))
  const studyPlan = computed(() => buildStudyQueue(data.value, now.value))
  const due = computed(() => studyPlan.value.cards)
  const stats = computed(() => ({ ...studyStats(data.value, now.value), due: due.value.length }))
  const vocabulary = computed(() => vocabularyStats(data.value, now.value))
  let backend: LibraryRepository = repository
  let cache: LocalRepository | undefined
  let scope = 'local', generation = 0, refreshSequence = 0
  let refreshing: { sequence: number; reviewsOnly: boolean; task: Promise<void> } | undefined

  function selectScope() {
    if (scope === account.scope) return
    scope = account.scope; generation++; refreshSequence++
    const previous = cache
    cache = account.user ? new LocalRepository(`wordforge-user-v1:${account.user.id}`, true) : undefined
    backend = account.user ? new CloudRepository(getCloudClient()!, account.user.id) : repository
    data.value = empty(); ready.value = false; saving.value = false
    pending.value = 0; syncing.value = false
    conflict.value = null; conflictDeferred.value = false; conflictError.value = ''; refreshing = undefined
    error.value = ''; syncError.value = ''; notice.value = ''; lastSyncedAt.value = null; savedAt.value = null
    audio.stop()
    void previous?.close()
  }
  watch(() => account.scope, () => { selectScope(); void refresh().catch(() => undefined) }, { flush: 'sync' })

  async function refresh(manual = false) {
    await account.initialize()
    selectScope()
    if (!account.user) { data.value = empty(); ready.value = true; return }
    if (conflict.value) {
      if (!manual || syncing.value) return
      conflict.value = null; conflictDeferred.value = false; conflictError.value = ''
    }
    return scheduleSync(false)
  }

  async function scheduleSync(reviewsOnly: boolean) {
    if (refreshing?.sequence === refreshSequence && (reviewsOnly || !refreshing.reviewsOnly)) return refreshing.task
    const sequence = ++refreshSequence
    // A local save invalidates older snapshots, but an outstanding RPC can still commit.
    const previous = refreshing?.task
    // Keep the automatic retry timer idle while the next upload waits its turn.
    syncing.value = cloud.value && navigator.onLine
    const task = (async () => {
      await previous?.catch(() => undefined)
      if (sequence === refreshSequence) await synchronize(sequence, reviewsOnly)
    })()
    refreshing = { sequence, reviewsOnly, task }
    try { await task } finally { if (refreshing?.task === task) refreshing = undefined }
  }

  async function synchronize(sequence: number, reviewsOnly: boolean) {
    const current = generation, source = backend, localCache = cache
    const active = () => generation === current && refreshSequence === sequence
    let changes: Awaited<ReturnType<LocalRepository['pendingChanges']>> = []
    try {
      changes = await localCache?.pendingChanges() ?? []
      if (!active()) return
      pending.value = changes.length
      // submit_review checks both event ID and card version. A review-only queue
      // needs no full library download before or after each grade.
      if (reviewsOnly && localCache && source instanceof CloudRepository && changes.every(change => change.type === 'review')) {
        for (const change of changes) {
          if (!active() || !navigator.onLine) return
          await source.review(change.input, change)
          // Another grade may supersede this sync while the RPC is in flight.
          // Acknowledge the successful upload before the next sync reads the queue.
          if (generation !== current) return
          await localCache.acknowledge(change.key)
          if (!active()) return
          pending.value--
        }
        lastSyncedAt.value = new Date().toISOString()
        syncError.value = ''
        return
      }
      if (localCache && (!ready.value || changes.length || !navigator.onLine)) {
        const snapshot = await localCache.snapshot()
        if (!active()) return
        if (!navigator.onLine || changes.length || snapshot.words.length) {
          data.value = snapshot; ready.value = true; now.value = new Date()
        }
      }
      if (!navigator.onLine) return
      let snapshot = source instanceof CloudRepository ? await source.snapshot(!changes.length) : await source.snapshot()
      if (!active()) return
      if (localCache && changes.length && source instanceof CloudRepository) {
        while (changes.length) {
          const change = changes[0]!
          if (!active()) return
          if (change.type === 'word' && !change.previous) {
            const pendingCreate = await localCache.beginWordUpload(change.key)
            if (!active()) return
            if (!pendingCreate) {
              // Another tab cancelled or synced this word after we read the queue.
              changes = await localCache.pendingChanges()
              if (!active()) return
              pending.value = changes.length
              if (changes.length) snapshot = await source.snapshot()
              continue
            }
          }
          await source.replay(change, snapshot)
          if (!active()) return
          await localCache.acknowledge(change.key)
          changes.shift()
          if (active()) pending.value--
        }
        snapshot = await source.snapshot(true)
      }
      if (!active()) return
      if (localCache) {
        try { await localCache.replaceSnapshot(snapshot) }
        catch {
          const remaining = await localCache.pendingChanges()
          if (remaining.length) {
            pending.value = remaining.length
            data.value = await localCache.snapshot()
            ready.value = true
            return
          }
          if (active()) notice.value = '云端已同步，本机副本未能保存；离线查看可能不可用。'
        }
        if (!active()) return
        lastSyncedAt.value = new Date().toISOString()
      }
      data.value = snapshot; now.value = new Date(); ready.value = true; error.value = ''; syncError.value = ''
    } catch (e) {
      if (!active()) return
      if (e instanceof WordSyncConflictError) {
        conflict.value = wordConflict(changes, e.conflict.change.word.id, e.conflict.remote) ?? e.conflict
        conflictDeferred.value = false; conflictError.value = ''
      } else if (source instanceof CloudRepository && changes.some(change => change.type === 'word') &&
        e instanceof Error && e.message === '本机还有待同步的记录。') {
        // A second refresh may notice the queue while the first refresh is
        // comparing it. Re-read the server so the user still gets a decision.
        try {
          const latest = await source.snapshot()
          const change = changes.find(item => item.type === 'word')!
          const remote = remoteWord(change, latest)
          conflict.value = wordConflict(changes, change.word.id, remote) ?? null
          conflictDeferred.value = false; conflictError.value = ''
        } catch { /* Keep the ordinary sync error when the server is unreachable. */ }
      }
      if (localCache) { syncError.value = e instanceof Error ? e.message : '云端同步失败，请重试。'; ready.value = true }
      else error.value = e instanceof Error ? e.message : '本地数据读取失败，请重试。'
      throw e
    } finally { if (active()) syncing.value = false }
  }

  async function mutate<T>(work: (source: LibraryRepository) => Promise<T>, apply?: (result: T) => void, queueable?: 'word' | 'review' | 'mixed-review' | 'delete'): Promise<T> {
    await account.initialize(); selectScope()
    if (!account.user) throw new Error('请先登录后使用此功能。')
    if (saving.value) throw new Error('正在保存，请稍候。')
    const localFirst = (queueable === 'word' || queueable === 'mixed-review') && !(backend instanceof LocalRepository)
    const local = !navigator.onLine || pending.value > 0 || localFirst ? cache : undefined
    if (local && !queueable) throw new Error(navigator.onLine ? '请在同步完成后再执行此操作。' : '当前离线，此操作需要联网。')
    const current = generation, source = local ?? backend
    saving.value = true
    try {
      if (local && queueable !== 'delete') { refreshSequence++; syncing.value = false }
      const result = await work(source)
      if (generation !== current) throw new Error('账号已切换，请在当前账号重新打开页面。')
      savedAt.value = new Date().toISOString()
      if (local) {
        if (queueable === 'mixed-review' && apply) {
          // The local transaction has already committed the event, schedule and queue entry.
          apply(result)
          pending.value++
          if (navigator.onLine && !conflict.value) void scheduleSync(true).catch(() => undefined)
          return result
        }
        // A refused cancellation must not interrupt an upload already in progress.
        if (queueable === 'delete') { refreshSequence++; syncing.value = false }
        const snapshot = await local.snapshot()
        const changes = await local.pendingChanges()
        if (generation !== current) throw new Error('账号已切换，请在当前账号重新打开页面。')
        pending.value = changes.length
        data.value = snapshot; now.value = new Date()
        if (navigator.onLine) void refresh().catch(() => undefined)
        return result
      }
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

  const saveWord = (draft: WordDraft, id?: string, updatedAt?: string) => mutate(source => source.saveWord(draft, id, updatedAt), undefined, 'word')
  const archiveWord = (id: string, archived: boolean) => mutate(source => source.archiveWord(id, archived))
  const deleteWord = (id: string) => mutate(source => source.deleteWord(id), undefined, 'delete')
  async function review(input: ReviewInput, item: ReviewCard, mixed = false) {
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
    }, mixed ? 'mixed-review' : 'review')
    return result.card
  }
  const restore = (value: ImportData) => mutate(source => importData(value, source))
  const uploadLocal = () => mutate(async source => {
    if (!account.user || source === repository) throw new Error('请先登录目标账号。')
    return source.importSnapshot(await repository.snapshot())
  })
  async function resolveConflict(choice: 'remote' | 'local') {
    const current = conflict.value, localCache = cache, source = backend
    if (!current || !localCache || !(source instanceof CloudRepository) || syncing.value || saving.value) return
    const currentGeneration = generation
    const active = () => generation === currentGeneration && conflict.value === current
    syncing.value = true; conflictError.value = ''
    try {
      if (!navigator.onLine) throw new Error('当前离线，此操作需要联网。')
      let snapshot = await source.snapshot()
      if (!active()) return
      const changes = await localCache.pendingChanges()
      if (!active()) return
      const remote = remoteWord(current.change, snapshot)
      const { word } = current.change
      if (!sameQueue(current, changes) || remote?.id !== current.remote?.id || remote?.updatedAt !== current.remote?.updatedAt) {
        conflict.value = wordConflict(changes, word.id, remote) ?? null
        if (conflict.value) conflictError.value = '版本已更新，请重新选择。'
        else await refresh()
        return
      }
      let selected = remote
      const restoreDeleted = choice === 'local' && !remote
      if (choice === 'local' && remote) {
        selected = await source.resolveWordConflict(current.change, remote)
      } else if (restoreDeleted) {
        // A deleted word may have reviewed cards. The create RPC only accepts new cards.
        const local = await localCache.snapshot()
        if (!active()) return
        const cards = local.cards.filter(card => card.wordId === word.id)
        const ids = new Set(cards.map(card => card.id))
        const events = local.events.filter(event => ids.has(event.cardId))
        const result = await source.importSnapshot({ words: [word], cards, events })
        if (!active()) return
        snapshot = await source.snapshot()
        selected = remoteWord(current.change, snapshot)
        if (!selected || result.added !== 1) throw new WordSyncConflictError({ ...current, remote: selected })
      }
      if (!active()) return
      await localCache.applyWordConflict(current, selected, snapshot, restoreDeleted)
      if (!active()) return
      const updated = await localCache.snapshot()
      if (!active()) return
      data.value = updated
      conflict.value = null; syncError.value = ''
      await refresh().catch(() => undefined)
    } catch (e) {
      if (!active()) return
      if (e instanceof WordSyncConflictError) {
        conflict.value = { ...current, remote: e.conflict.remote }
        conflictError.value = '版本已更新，请重新选择。'
      } else conflictError.value = e instanceof Error ? e.message : '云端同步失败，请重试。'
    } finally {
      if (generation === currentGeneration) syncing.value = false
    }
  }
  return { data, ready, error, now, savedAt, saving, notice, activeWords, studyPlan, due, stats, vocabulary, cloud, syncing, pending, syncError, lastSyncedAt, conflict,
    refresh, saveWord, archiveWord, deleteWord, review, restore, uploadLocal, resolveConflict, conflictDeferred, conflictError }
})
