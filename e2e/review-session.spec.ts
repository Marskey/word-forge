import { expect, test } from './fixtures'
import type { Page } from '@playwright/test'
import type { Snapshot } from '../src/domain/models'

const now = new Date('2026-11-13T12:00:00Z')

async function seed(page: Page, lemmas = ['meditate']) {
  await page.clock.install({ time: now })
  await page.clock.pauseAt(now)
  await page.addInitScript(() => {
    localStorage.setItem('wordforge-preferences-v1', JSON.stringify({ audioMode: 'tts' }))
    Object.defineProperty(window, 'speechSynthesis', { value: {
      cancel() {}, resume() {}, getVoices: () => [],
      speak(utterance: { onend: (() => void) | null }) { setTimeout(() => utterance.onend?.(), 1) },
    } })
  })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '学习概览', exact: true })).toBeVisible()
  await page.evaluate(async lemmas => {
    const path = '/src/adapters/database.ts'
    const { repository } = await import(/* @vite-ignore */ path)
    for (const lemma of lemmas) await repository.saveWord({ lemma, meaningZh: '冥想', definition: 'To think quietly.',
      exampleText: '', exampleTranslation: '', phonetic: '', tags: [] })
  }, lemmas)
  await page.reload()
}

async function snapshot(page: Page): Promise<Snapshot> {
  return page.evaluate(async () => {
    const path = '/src/adapters/database.ts'
    return (await import(/* @vite-ignore */ path)).repository.snapshot()
  })
}

async function start(page: Page, mode = 'spelling') {
  await page.goto(`/study?mode=${mode}`)
  await page.getByRole('button', { name: /开始练习/ }).click()
}

test('forgotten spelling is saved as an empty failed answer and automatically returns in the same round', async ({ page }) => {
  await seed(page)
  await start(page)
  await page.getByRole('button', { name: '想不起来', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'meditate', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /Good|Easy|Hard/ })).toHaveCount(0)
  await page.getByRole('button', { name: /Again/ }).click()
  await expect(page.getByRole('heading', { name: '等待下一次练习', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: '本轮已完成', exact: true })).toHaveCount(0)
  const first = await snapshot(page)
  expect(first.events).toHaveLength(1)
  expect(first.events[0]).toMatchObject({ answerText: '', isCorrect: false, rating: 1, mode: 'spelling' })
  const failed = first.cards.find(card => card.cardType === 'spelling')!
  const due = Date.parse(failed.dueAt)
  await page.clock.runFor(due - now.getTime() - 1)
  await expect(page.getByRole('heading', { name: '等待下一次练习', exact: true })).toBeVisible()
  await page.clock.runFor(2)
  await expect(page.getByLabel('英文拼写', { exact: true })).toBeVisible()
  await expect(page.locator('.review-progress')).toContainText('拼写训练')
  expect((await snapshot(page)).events).toHaveLength(1)
  await page.getByLabel('英文拼写', { exact: true }).fill('meditate')
  await page.getByRole('button', { name: '检查拼写', exact: true }).click()
  await page.getByRole('button', { name: /Good/ }).click()
  await expect(page.getByText('已保存 2 次复习')).toBeVisible()
  const after = await snapshot(page)
  expect(after.events).toHaveLength(2)
  expect(after.cards.find(card => card.id === failed.id)).toMatchObject({ version: 2, reviewCount: 2 })
  expect(after.cards.filter(card => card.cardType !== 'spelling').every(card => card.reviewCount === 0)).toBe(true)
})

test('a returning learning step takes priority without interrupting an unanswered card', async ({ page }) => {
  await seed(page, ['meditate', 'dedicate', 'commute'])
  await start(page)
  await page.getByLabel('英文拼写', { exact: true }).fill('wrong')
  await page.getByRole('button', { name: '检查拼写', exact: true }).click()
  await page.getByRole('button', { name: /Again/ }).click()
  await expect(page.locator('.review-progress')).toContainText('2 / 4')
  await page.getByLabel('英文拼写', { exact: true }).fill('keep my answer')
  await page.clock.runFor(60001)
  await expect(page.getByLabel('英文拼写', { exact: true })).toHaveValue('keep my answer')
  await page.getByRole('button', { name: /跳过此卡片/ }).click()
  await expect(page.getByLabel('英文拼写', { exact: true })).toHaveValue('')
  await page.getByRole('button', { name: '想不起来', exact: true }).click()
  await page.getByRole('button', { name: /Again/ }).click()
  await expect.poll(async () => (await snapshot(page)).events.length).toBe(2)
  const events = (await snapshot(page)).events
  expect(events[0]!.cardId).toBe(events[1]!.cardId)
})

test('listening requires a successful playback before forgetting; skipping records no failure', async ({ page }) => {
  await seed(page)
  await start(page, 'listening')
  const forget = page.getByRole('button', { name: '想不起来', exact: true })
  await expect(forget).toBeDisabled()
  await page.getByRole('button', { name: '播放听写发音', exact: true }).click()
  await page.clock.runFor(10)
  await expect(forget).toBeEnabled()
  await forget.click()
  await page.getByRole('button', { name: /Again/ }).click()
  await expect(page.getByText('已保存 1 次复习')).toBeVisible()
  expect((await snapshot(page)).events[0]).toMatchObject({ answerText: '', isCorrect: false, rating: 1, mode: 'listening' })
  await page.getByRole('link', { name: '返回学习概览', exact: true }).click()
  await start(page, 'recognition')
  await page.getByRole('button', { name: /跳过此卡片/ }).click()
  await expect(page.getByText('已保存 0 次复习')).toBeVisible()
  expect((await snapshot(page)).events).toHaveLength(1)
})

test('home and navigation share the available count and report the earliest repeat after reload', async ({ page }) => {
  await seed(page)
  await expect(page.locator('.stats-grid .stat-card').first().locator('strong')).toHaveText('1张')
  await expect(page.locator('.nav-count')).toHaveText('1')
  await page.getByRole('link', { name: '开始复习', exact: true }).click()
  await page.getByRole('button', { name: '想不起来', exact: true }).click()
  await page.getByRole('button', { name: /Again/ }).click()
  await expect(page.getByText('已保存 1 次复习')).toBeVisible()
  await page.goto('/')
  await expect(page.locator('.stats-grid .stat-card').first().locator('strong')).toHaveText('0张')
  await expect(page.locator('.nav-count')).toHaveCount(0)
  const next = page.getByRole('status').filter({ hasText: '下次复习时间：' })
  const dueAt = (await snapshot(page)).cards.find(card => card.cardType === 'spelling')!.dueAt
  const expectedTime = await page.evaluate(dueAt => new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(dueAt)), dueAt)
  await expect(next).toContainText(expectedTime)
  await expect(page.getByText('今日复习已完成', { exact: true })).toHaveCount(0)
  await page.clock.runFor(60001)
  await page.reload()
  await expect(page.locator('.stats-grid .stat-card').first().locator('strong')).toHaveText('1张')
  await expect(page.locator('.nav-count')).toHaveText('1')
  await page.getByRole('link', { name: '开始复习', exact: true }).click()
  await expect(page.locator('.review-progress')).toContainText('拼写训练')
})

test('a committed review still repeats when the subsequent list refresh fails', async ({ page }) => {
  await page.route('**/src/adapters/cloud-repository.ts*', route => route.fulfill({ contentType: 'text/javascript', body: `
    import { LocalRepository } from '/src/adapters/database.ts';
    export class CloudRepository extends LocalRepository {
      constructor() { super('wordforge-v1'); this.failSnapshot = false; }
      async review(input) {
        const event = await super.review(input);
        this.failSnapshot = true;
        return event;
      }
      async snapshot() {
        if (this.failSnapshot) { this.failSnapshot = false; throw new Error('列表刷新失败'); }
        return super.snapshot();
      }
    }` }))
  await seed(page)
  await start(page)
  await page.getByRole('button', { name: '想不起来', exact: true }).click()
  await page.getByRole('button', { name: /Again/ }).click()
  await expect(page.getByRole('heading', { name: '等待下一次练习', exact: true })).toBeVisible()
  await expect(page.locator('.notice')).toContainText('操作已保存到云端')
  expect((await snapshot(page)).events).toHaveLength(1)
  await page.clock.runFor(60001)
  await expect(page.getByLabel('英文拼写', { exact: true })).toBeVisible()
  await page.getByLabel('英文拼写', { exact: true }).fill('meditate')
  await page.getByRole('button', { name: '检查拼写', exact: true }).click()
  await page.getByRole('button', { name: /Good/ }).click()
  await expect(page.getByText('已保存 2 次复习')).toBeVisible()
  expect((await snapshot(page)).events).toHaveLength(2)
})

test('ending a waiting round cancels automatic continuation without losing the saved failure', async ({ page }) => {
  await seed(page)
  await start(page)
  await page.getByRole('button', { name: '想不起来', exact: true }).click()
  await page.getByRole('button', { name: /Again/ }).click()
  await expect(page.getByRole('heading', { name: '等待下一次练习', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '结束本轮', exact: true }).click()
  await page.clock.runFor(60001)
  await expect(page.getByRole('heading', { name: '选择训练', exact: true })).toBeVisible()
  await expect(page.getByLabel('英文拼写', { exact: true })).toHaveCount(0)
  expect((await snapshot(page)).events).toHaveLength(1)
  await page.getByRole('button', { name: '开始练习 · 1 张卡片', exact: true }).click()
  await expect(page.locator('.review-progress')).toContainText('拼写训练')
})
