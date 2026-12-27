import { t } from '../i18n'
import type { SupabaseClient } from '@supabase/supabase-js'
import { cardTypes, type ReviewEvent, type ReviewInput, type Snapshot, type StudyCard, type Word, type WordDraft } from '../domain/models'
import type { LibraryRepository, ReviewCard } from '../domain/repository'
import { isSpellingCorrect, validateWord } from '../domain/learning'
import { validateSnapshot } from '../domain/import-data'
import type { PendingChange } from './database'
import { remoteWord, wordConflict, WordSyncConflictError, type WordChange } from './word-conflict'
import { prepareDictionary } from './dictionary'
import { compactLegacyWord, displayWord, storedWord } from './word-storage'
import { createSchedule, schedulerAdapter, schedulerStateVersion, schedulerVersion, validateImportedSchedule } from './scheduler'

type Row = Record<string, unknown>
function row(value: unknown): Row {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('云端数据结构无效，请检查数据库版本。')
  return value as Row
}
const date = (value: unknown) => new Date(String(value)).toISOString()
export function fromCloudWord(value: unknown): Word {
  const w = row(value)
  return { id: String(w.id), lemma: String(w.lemma), meaningZh: w.meaning_zh as string, definition: w.definition as string,
    exampleText: w.example_text as string, exampleTranslation: w.example_translation as string, phonetic: w.phonetic as string,
    tags: w.tags as string[], contentSource: w.content_source as Word['contentSource'], partOfSpeech: w.part_of_speech as string,
    enrichment: w.enrichment ? w.enrichment as Word['enrichment'] : undefined, senses: w.senses as Word['senses'],
    createdAt: String(w.created_at), updatedAt: String(w.updated_at), archivedAt: w.archived_at ? String(w.archived_at) : null }
}
export function toCloudWord(word: Word): Row {
  const w = storedWord(word)
  return { id: w.id, lemma: w.lemma, meaning_zh: w.meaningZh, definition: w.definition, example_text: w.exampleText,
    example_translation: w.exampleTranslation, phonetic: w.phonetic, tags: w.tags, content_source: w.contentSource,
    part_of_speech: w.partOfSpeech ?? '', enrichment: w.enrichment ?? null, senses: w.senses ?? [],
    created_at: w.createdAt, updated_at: w.updatedAt, archived_at: w.archivedAt }
}
export function toCloudCard(c: StudyCard): Row {
  return { id: c.id, word_id: c.wordId, card_type: c.cardType, fsrs_state: c.fsrsState, stage: c.stage, due_at: c.dueAt,
    last_review_at: c.lastReviewAt, review_count: c.reviewCount, created_at: c.createdAt, updated_at: c.updatedAt, version: c.version }
}
export function toCloudEvent(e: ReviewEvent): Row {
  return { id: e.id, card_id: e.cardId, reviewed_at: e.reviewedAt, mode: e.mode, is_correct: e.isCorrect, rating: e.rating,
    response_ms: e.responseMs, answer_text: e.answerText, scheduler_version: e.schedulerVersion, scheduler_log: e.schedulerLog, created_at: e.createdAt }
}
function fromCloudEvent(value: unknown): ReviewEvent {
  const e = row(value)
  return { id: String(e.id), cardId: String(e.card_id), reviewedAt: date(e.reviewed_at), mode: e.mode as ReviewEvent['mode'],
    isCorrect: e.is_correct as boolean | null, rating: e.rating as ReviewEvent['rating'], responseMs: Number(e.response_ms),
    answerText: e.answer_text as string | null, schedulerVersion: String(e.scheduler_version), schedulerLog: row(e.scheduler_log), createdAt: String(e.created_at) }
}
export function fromCloudSnapshot(value: unknown): Snapshot {
  const s = row(value)
  if (![s.words, s.cards, s.events].every(Array.isArray)) throw new Error('云端数据不完整，请重试同步。')
  const cards = (s.cards as unknown[]).map(value => {
    const c = row(value), state = row(c.fsrs_state)
    return { id: String(c.id), wordId: String(c.word_id), cardType: c.card_type as StudyCard['cardType'],
      fsrsState: { ...state, dueAt: date(state.dueAt), lastReviewAt: state.lastReviewAt ? date(state.lastReviewAt) : null },
      stage: c.stage as StudyCard['stage'], dueAt: date(c.due_at), lastReviewAt: c.last_review_at ? date(c.last_review_at) : null,
      reviewCount: Number(c.review_count), createdAt: String(c.created_at), updatedAt: String(c.updated_at), version: Number(c.version) }
  })
  const result = validateSnapshot({ words: (s.words as unknown[]).map(fromCloudWord), cards, events: (s.events as unknown[]).map(fromCloudEvent) })
  result.cards.forEach(validateImportedSchedule)
  return result
}
export function cloudMessage(error: { code?: string; message?: string }): string {
  const message = error.message ?? ''
  if (/invalid_review_time/.test(message)) return '复习时间与云端不一致，请校准设备时间后重新开始。'
  if (/objective_answer_mismatch/.test(message)) return '复习答案或评级不一致。'
  if (/card_not_available|word_not_available|word_archived/.test(message)) return '此单词已归档或删除，请刷新词库后重试。'
  if (error.code === '40001' || /version_conflict|word_changed/.test(message)) return '此记录已在另一设备修改，请刷新后重试。本次没有覆盖云端进度。'
  if (error.code === '23505') return '单词或复习记录已存在，请刷新词库后查看。'
  if (error.code === '42501' || error.code === 'PGRST301') return '登录已失效，请重新登录后同步。'
  if (error.code === 'PGRST202' || error.code === '42883') return '云端数据库尚未升级，请先执行项目的数据库迁移。'
  if (error.code === '23514' && /\bwords_senses_shape\b/.test(message)) return '词义数据未通过云端校验。若词义超过 12 个，请先升级云端数据库后重试。'
  if (error.code === '23514') return '单词内容未通过云端数据校验，请检查内容并确认数据库版本（错误代码：23514）。'
  if (!error.code || error.code === 'network') {
    if (/timeout|timed out/i.test(message)) return '云端请求超时，请稍后重试。'
    if (error.code === 'network' || /^(?:TypeError:\s*)?(?:Failed to fetch|fetch failed|NetworkError\b|Load failed\b)/i.test(message)) return '无法连接云端服务，请检查网络或稍后重试。'
  }
  return error.code ? t('云端保存或读取失败，请稍后重试（错误代码：{0}）。', error.code) : '云端保存或读取失败，请稍后重试。'
}

function sameWord(left: Word, right: Word) {
  function content(word: Word) {
    const data = toCloudWord(displayWord(word))
    delete data.created_at
    delete data.updated_at
    return JSON.stringify(data, (_, value) => value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value)
  }
  return content(left) === content(right)
}

export class CloudRepository implements LibraryRepository {
  constructor(private readonly client: SupabaseClient, private readonly userId: string) {}
  private async assertAccount() {
    const { data, error } = await this.client.auth.getSession()
    if (error || data.session?.user.id !== this.userId) throw new Error('账号已切换或登录已失效，请重新打开页面。')
    return data.session
  }
  private async rpc(name: string, args = {}): Promise<unknown> {
    const session = await this.assertAccount()
    // Bind the request to the checked account even if the SDK session changes
    // between this check and fetch. Never borrow the next account's token.
    const { data, error } = await this.client.rpc(name, args).setHeader('Authorization', `Bearer ${session.access_token}`)
    await this.assertAccount()
    if (error) throw new Error(cloudMessage(error), { cause: error })
    return data
  }
  async snapshot(compactLegacy = false): Promise<Snapshot> {
    const snapshot = fromCloudSnapshot(await this.rpc('wordforge_snapshot'))
    await prepareDictionary(snapshot.words)
    // Bound upgrade work per sync. Each update checks the precise prior
    // revision, never recreates cards, and can be retried on a later sync.
    if (compactLegacy) {
      let remaining = 10
      for (const [index, word] of snapshot.words.entries()) {
        const compact = compactLegacyWord(word)
        if (!compact) continue
        const saved = await this.rpc('wordforge_save_word', {
          p_word: toCloudWord(compact), p_cards: [], p_expected_updated_at: word.updatedAt,
        })
        snapshot.words[index] = fromCloudWord(saved)
        if (--remaining === 0) break
      }
    }
    return { ...snapshot, words: snapshot.words.map(displayWord) }
  }

  async replay(change: PendingChange, remote: Snapshot) {
    if (change.type === 'review') {
      const existing = remote.events.find(event => event.id === change.input.id)
      if (existing) {
        if (existing.cardId !== change.input.cardId || existing.reviewedAt !== change.input.reviewedAt ||
          existing.rating !== change.input.rating || existing.responseMs !== change.input.responseMs ||
          existing.isCorrect !== change.input.isCorrect || existing.answerText !== change.input.answerText) {
          throw new Error('复习记录 ID 已存在，且内容不同。')
        }
        return
      }
      const event = await this.review(change.input, { word: change.word, card: change.card })
      remote.events.push(event)
      return
    }
    const { word, previous, cards } = change
    await prepareDictionary(previous ? [previous, word] : [word])
    const index = remote.words.findIndex(w => w.id === word.id)
    const current = remoteWord(change, remote)
    // PostgreSQL assigns timestamps and reorders JSON object keys. Compare editable fields
    // before retrying an uncertain commit or applying consecutive offline edits.
    if (current && sameWord(current, word)) return
    if (previous ? !current || !sameWord(current, previous) : current) {
      throw new WordSyncConflictError(wordConflict([change], word.id, current)!)
    }
    const saved = await this.writeQueuedWord(change, word, current, cards)
    if (current) remote.words[index] = saved
    else remote.words.push(saved)
  }
  private async writeQueuedWord(change: WordChange, word: Word, current: Word | undefined, cards: StudyCard[]) {
    try {
      return fromCloudWord(await this.rpc('wordforge_save_word', {
        p_word: toCloudWord(word), p_cards: current ? [] : cards.map(toCloudCard), p_expected_updated_at: current?.updatedAt ?? null,
      }))
    } catch (error) {
      const cause = error instanceof Error ? error.cause as { code?: string; message?: string } | undefined : undefined
      if (cause?.code !== '40001' && cause?.code !== '23505' && cause?.message !== 'word_not_available') throw error
      const latest = remoteWord(change, await this.snapshot())
      throw new WordSyncConflictError(wordConflict([change], change.word.id, latest)!)
    }
  }
  async resolveWordConflict(change: WordChange, remote: Word): Promise<Word> {
    await prepareDictionary([remote, change.word])
    const word = { ...change.word, id: remote.id, createdAt: remote.createdAt, archivedAt: remote.archivedAt }
    return displayWord(await this.writeQueuedWord(change, word, remote, []))
  }
  async saveWord(input: WordDraft, id?: string, expectedUpdatedAt?: string): Promise<Word> {
    const draft = validateWord(input)
    await prepareDictionary([draft])
    const now = new Date().toISOString()
    const credits = [...Object.values(draft.enrichment?.sources ?? {}), ...(draft.senses ?? []).flatMap(s => Object.values(s.sources))].filter(c => c !== undefined)
    const ai = credits.some(c => c.name === 'DeepSeek AI 生成')
    const dictionary = credits.some(c => /Merriam-Webster|Wiktionary|Tatoeba/.test(c.name))
    const word: Word = { ...draft, id: id ?? crypto.randomUUID(), createdAt: now, updatedAt: now, archivedAt: null,
      contentSource: ai ? dictionary ? 'mixed' : 'ai' : draft.enrichment ? 'dictionary' : 'user' }
    const schedule = id ? null : await createSchedule(new Date(now))
    const cards: StudyCard[] = id ? [] : cardTypes.map(cardType => {
      const cardId = crypto.randomUUID()
      return { id: cardId, wordId: word.id, cardType, fsrsState: { ...schedule, cardId }, stage: 'new', dueAt: now, lastReviewAt: null, reviewCount: 0, createdAt: now, updatedAt: now, version: 0 }
    })
    return displayWord(fromCloudWord(await this.rpc('wordforge_save_word', { p_word: toCloudWord(word), p_cards: cards.map(toCloudCard), p_expected_updated_at: expectedUpdatedAt ?? null })))
  }
  async archiveWord(id: string, archived: boolean): Promise<void> { await this.rpc('wordforge_archive_word', { p_id: id, p_archived: archived }) }
  async deleteWord(id: string): Promise<void> { await this.rpc('wordforge_delete_word', { p_id: id }) }
  async review(input: ReviewInput, item?: ReviewCard): Promise<ReviewEvent> {
    if (!item) {
      const snapshot = await this.snapshot()
      const existing = snapshot.events.find(e => e.id === input.id)
      if (existing) {
        if (existing.cardId !== input.cardId || existing.rating !== input.rating || existing.reviewedAt !== input.reviewedAt || existing.answerText !== input.answerText || existing.isCorrect !== input.isCorrect || existing.responseMs !== input.responseMs) throw new Error('复习记录 ID 已存在，且内容不同。')
        return existing
      }
      const card = snapshot.cards.find(c => c.id === input.cardId)
      const word = snapshot.words.find(w => w.id === card?.wordId)
      if (card && word) item = { card, word }
    }
    if (!item || item.card.id !== input.cardId || item.card.wordId !== item.word.id || item.word.archivedAt) throw new Error('此卡片已归档或删除，请重新开始复习。')
    const { card, word } = item
    if (card.version !== input.expectedVersion) throw new Error(cloudMessage({ code: '40001' }))
    if (![1, 2, 3, 4].includes(input.rating) || !Number.isFinite(input.responseMs) || input.responseMs < 0 ||
      !Number.isFinite(Date.parse(input.reviewedAt)) || (card.lastReviewAt && Date.parse(input.reviewedAt) < Date.parse(card.lastReviewAt))) throw new Error('复习评级或时间无效。')
    if (card.cardType === 'recognition' ? input.isCorrect !== null || input.answerText !== null :
      input.answerText === null || input.isCorrect !== isSpellingCorrect(input.answerText, word.lemma) || (!input.isCorrect && input.rating !== 1)) throw new Error('复习答案或评级不一致。')
    const result = (await schedulerAdapter()).review(card.fsrsState, input.rating, new Date(input.reviewedAt))
    const event: ReviewEvent = { ...input, mode: card.cardType, createdAt: new Date().toISOString(), schedulerVersion, schedulerLog: result.log }
    return fromCloudEvent(await this.rpc('submit_review', { p_event: toCloudEvent(event), p_expected_version: input.expectedVersion, p_fsrs_state: result.fsrsState, p_due_at: result.dueAt, p_stage: result.stage }))
  }
  async importSnapshot(value: Snapshot): Promise<{ added: number; skipped: number; events: number }> {
    const snapshot = validateSnapshot(value)
    snapshot.cards.forEach(validateImportedSchedule)
    await prepareDictionary(snapshot.words)
    const result = row(await this.rpc('wordforge_import', { p_snapshot: { words: snapshot.words.map(toCloudWord), cards: snapshot.cards.map(toCloudCard), events: snapshot.events.map(toCloudEvent) }, p_scheduler_version: schedulerStateVersion }))
    if (![result.added, result.skipped, result.events].every(n => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0)) throw new Error('云端导入结果无效，请刷新词库确认。')
    return result as { added: number; skipped: number; events: number }
  }
}
