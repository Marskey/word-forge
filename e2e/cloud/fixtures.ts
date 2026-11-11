import { expect, type Page, type Route } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { lookupFixture } from '../../tests/fixtures/dictionary'

type Row = Record<string, unknown>
type State = { words: Row[]; cards: Row[]; events: Row[] }
const empty = (): State => ({ words: [], cards: [], events: [] })
export function cloudFixture() {
  const users = new Map<string, { id: string; email: string }>()
  const data = new Map<string, State>()
  let revision = 0
  const controls = { loseReviewResponse: false, failSnapshots: false, signupRequests: 0, resetRequests: 0, passwordUpdates: 0, recoveryEmail: '', codeExchanges: 0 }
  function user(email: string) {
    if (!users.has(email)) { const u = { id: randomUUID(), email }; users.set(email, u); data.set(u.id, empty()) }
    return users.get(email)!
  }
  function session(email: string) {
    const u = user(email), now = Math.floor(Date.now() / 1000)
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
    return { access_token: `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: u.id, email: u.email, aud: 'authenticated', role: 'authenticated', iat: now, exp: now + 3600 })}.test-signature`,
      token_type: 'bearer', expires_in: 3600, expires_at: now + 3600, refresh_token: randomUUID(), user: { ...u, aud: 'authenticated', role: 'authenticated', email_confirmed_at: new Date().toISOString(), created_at: new Date().toISOString(), app_metadata: {}, user_metadata: {} } }
  }
  const headers = { 'access-control-allow-origin': 'http://127.0.0.1:4173', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS', 'access-control-expose-headers': 'x-supabase-api-version', 'x-supabase-api-version': '2024-01-01' }
  const reply = (route: Route, json: unknown, status = 200) => route.fulfill({ status, headers, json })
  const failure = (route: Route, code: string, message: string) => reply(route, { code, message, details: null, hint: null }, code === '42501' ? 403 : 409)
  async function install(page: Page) {
    await page.route('**/api/learning-content?**', route => route.fulfill({ json: { configured: false, model: 'test', promptVersion: 'test' } }))
    await page.route('**/api/dictionary?**', route => route.fulfill({ json: lookupFixture }))
    await page.route('**/api/audio-download?**', route => route.fulfill({ json: { merriamWebster: false } }))
    await page.route('http://127.0.0.1:54321/**', async route => {
      const request = route.request(), url = new URL(request.url())
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
      const payload = request.postData() ? request.postDataJSON() as Row : {}
      if (url.pathname === '/auth/v1/token') {
        if (url.searchParams.get('grant_type') === 'pkce') {
          if (!payload.code_verifier) return reply(route, { code: 'flow_state_not_found', msg: 'Missing code verifier' }, 400)
          controls.codeExchanges++; return reply(route, session(controls.recoveryEmail))
        }
        if (payload.password === 'wrong-password') return reply(route, { code: 'invalid_credentials', msg: 'Invalid login credentials' }, 400)
        if (payload.email === 'unconfirmed@example.com') return reply(route, { code: 'email_not_confirmed', msg: 'Email not confirmed' }, 400)
        return reply(route, session(String(payload.email)))
      }
      if (url.pathname === '/auth/v1/signup') { controls.signupRequests++; return reply(route, { code: 'signup_disabled', msg: 'Signups not allowed for this instance' }, 422) }
      if (url.pathname === '/auth/v1/recover') { controls.resetRequests++; controls.recoveryEmail = String(payload.email); return reply(route, {}) }
      if (url.pathname === '/auth/v1/logout') return route.fulfill({ status: 204, headers })
      let id = ''
      try { id = String(JSON.parse(Buffer.from(request.headers().authorization!.split(' ')[1]!.split('.')[1]!, 'base64url').toString()).sub) } catch { return failure(route, '42501', 'authentication_required') }
      const owner = [...users.values()].find(u => u.id === id)
      if (!owner) return failure(route, '42501', 'authentication_required')
      if (url.pathname === '/auth/v1/user') {
        if (request.method() === 'PUT') controls.passwordUpdates++
        return reply(route, session(owner.email).user)
      }
      const state = data.get(id)!, name = url.pathname.split('/').at(-1)
      if (name === 'wordforge_snapshot') return controls.failSnapshots ? reply(route, { message: 'offline' }, 503) : reply(route, structuredClone(state))
      if (name === 'wordforge_save_word') {
        const incoming = structuredClone(payload.p_word) as Row, old = state.words.find(w => w.id === incoming.id)
        if (old && old.updated_at !== payload.p_expected_updated_at) return failure(route, '40001', 'word_changed')
        if (state.words.some(w => w.lemma === incoming.lemma && w.id !== incoming.id)) return failure(route, '23505', 'duplicate_word')
        const saved: Row = { ...incoming, user_id: id, archived_at: old?.archived_at ?? null, created_at: old?.created_at ?? incoming.created_at, updated_at: new Date(Date.now() + ++revision).toISOString() }
        state.words = [...state.words.filter(w => w.id !== saved.id), saved]
        if (!old) state.cards.push(...(payload.p_cards as Row[]).map(c => ({ ...c, user_id: id })))
        return reply(route, saved)
      }
      if (name === 'submit_review') {
        const event = structuredClone(payload.p_event) as Row
        const card = state.cards.find(c => c.id === event.card_id)
        if (!card) return failure(route, '42501', 'card_not_available')
        if (state.events.some(e => e.id === event.id)) return reply(route, state.events.find(e => e.id === event.id))
        if (card.version !== payload.p_expected_version) return failure(route, '40001', 'card_version_conflict')
        state.events.push({ ...event, user_id: id })
        Object.assign(card, { fsrs_state: payload.p_fsrs_state, due_at: payload.p_due_at, stage: payload.p_stage, last_review_at: event.reviewed_at, review_count: Number(card.review_count) + 1, version: Number(card.version) + 1, updated_at: new Date().toISOString() })
        if (controls.loseReviewResponse) { controls.loseReviewResponse = false; return route.abort('failed') }
        return reply(route, event)
      }
      if (name === 'wordforge_archive_word') { const word = state.words.find(w => w.id === payload.p_id); if (word) word.archived_at = payload.p_archived ? new Date().toISOString() : null; return reply(route, null) }
      if (name === 'wordforge_delete_word') {
        const cards = new Set(state.cards.filter(c => c.word_id === payload.p_id).map(c => c.id))
        state.words = state.words.filter(w => w.id !== payload.p_id); state.cards = state.cards.filter(c => !cards.has(c.id)); state.events = state.events.filter(e => !cards.has(e.card_id))
        return reply(route, null)
      }
      if (name === 'wordforge_import') {
        const incoming = payload.p_snapshot as State, wordMap = new Map<unknown, string>(), cardMap = new Map<unknown, string>()
        for (const word of incoming.words) {
          if (state.words.some(w => w.lemma === word.lemma)) continue
          const newId = randomUUID(); wordMap.set(word.id, newId); state.words.push({ ...word, id: newId, user_id: id })
        }
        for (const card of incoming.cards) if (wordMap.has(card.word_id)) {
          const newId = randomUUID(); cardMap.set(card.id, newId)
          state.cards.push({ ...card, id: newId, word_id: wordMap.get(card.word_id), user_id: id, fsrs_state: { ...card.fsrs_state as Row, cardId: newId } })
        }
        let events = 0
        for (const event of incoming.events) if (cardMap.has(event.card_id)) {
          const cardId = cardMap.get(event.card_id)
          state.events.push({ ...event, id: randomUUID(), card_id: cardId, user_id: id, scheduler_log: { ...event.scheduler_log as Row, cardId } }); events++
        }
        return reply(route, { added: wordMap.size, skipped: incoming.words.length - wordMap.size, events })
      }
      return failure(route, 'PGRST202', 'unknown_rpc')
    })
  }
  return { install, controls, session, state: (email: string) => data.get(user(email).id)! }
}

export async function login(page: Page, email = 'one@example.com') {
  await page.goto('/account')
  await page.getByLabel('邮箱', { exact: true }).fill(email)
  await page.getByLabel('密码', { exact: true }).fill('correct-password')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page.getByText(email, { exact: true }).last()).toBeVisible()
  await expect(page.getByRole('button', { name: '立即同步' })).toBeEnabled()
}
export async function addWord(page: Page, lemma = 'meditate') {
  await page.goto('/words')
  await page.getByRole('button', { name: '添加单词', exact: true }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: '手动填写', exact: true }).click()
  await dialog.getByLabel('英文单词').fill(lemma)
  await dialog.getByLabel('中文核心释义').fill('冥想')
  await dialog.getByLabel('简单英文解释').fill('To think quietly.')
  await dialog.getByLabel('英文例句').fill('I meditate every morning.')
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  await expect(page.getByRole('heading', { name: lemma, exact: true })).toBeVisible()
}
export async function spellingAnswer(page: Page) {
  await page.goto('/study?mode=spelling')
  await page.getByRole('button', { name: '开始练习' }).click()
  await page.getByLabel('英文拼写', { exact: true }).fill('meditate')
  await page.getByRole('button', { name: '检查拼写' }).click()
}
