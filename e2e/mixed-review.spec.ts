import { expect, test } from './fixtures'
import type { Page } from '@playwright/test'
import type { Snapshot } from '../src/domain/models'
import { lookupFixture } from '../tests/fixtures/dictionary'

const now = new Date('2026-11-06T12:00:00Z')
async function addWord(page: Page) {
  await page.clock.setFixedTime(now)
  await page.route('**/api/dictionary?**', route => route.fulfill({ json: lookupFixture }))
  await page.goto('/words')
  await page.getByRole('button', { name: '添加单词', exact: true }).first().click()
  const dialog = page.getByRole('dialog', { name: '添加单词' })
  await dialog.getByLabel('英文单词').fill('meditate')
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('冥想；沉思')
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
}
async function snapshot(page: Page): Promise<Snapshot> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = indexedDB.open('wordforge-v1')
      opening.onsuccess = () => resolve(opening.result)
      opening.onerror = () => reject(opening.error)
    })
    try {
      const tx = db.transaction(['words', 'cards', 'events'])
      const values = await Promise.all(['words', 'cards', 'events'].map(name => new Promise<unknown[]>((resolve, reject) => {
        const request = tx.objectStore(name).getAll()
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })))
      return { words: values[0], cards: values[1], events: values[2] } as Snapshot
    } finally { db.close() }
  })
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const state = window as Window & { __speechPlayCount?: number }
    state.__speechPlayCount = 0
    localStorage.setItem('wordforge-preferences-v1', JSON.stringify({ audioMode: 'tts' }))
    Object.defineProperty(window, 'speechSynthesis', { value: {
      cancel() {}, resume() {}, getVoices: () => [],
      speak(utterance: { onend: (() => void) | null }) {
        state.__speechPlayCount = (state.__speechPlayCount ?? 0) + 1
        setTimeout(() => utterance.onend?.(), 10)
      },
    } })
  })
})

test('comprehensive dictation auto-plays once and remains manually replayable', async ({ page }) => {
  await addWord(page)
  await page.goto('/study?mode=all')
  await page.getByRole('button', { name: /开始练习/ }).click()
  await expect(page.locator('.review-progress')).toContainText('听写训练')
  await expect.poll(() => page.evaluate(() => (window as Window & { __speechPlayCount?: number }).__speechPlayCount)).toBe(1)
  await page.getByRole('button', { name: '播放听写发音', exact: true }).click()
  await expect.poll(() => page.evaluate(() => (window as Window & { __speechPlayCount?: number }).__speechPlayCount)).toBe(2)
})

test('mixed review hides meaning until recall, saves both grades, and finishes the word for the round', async ({ page }) => {
  await addWord(page)
  await page.goto('/')
  await expect(page.locator('.stats-grid .stat-card').first().locator('strong')).toHaveText('2张')
  const before = await snapshot(page)
  await page.getByRole('link', { name: '开始复习', exact: true }).click()
  await expect(page.locator('.review-progress')).toContainText('听写训练')
  await expect(page.locator('.review-progress')).toContainText('1 / 2')
  await page.getByRole('button', { name: '播放听写发音' }).click()
  await page.getByLabel('英文拼写', { exact: true }).fill('meditate')
  await page.getByRole('button', { name: '检查拼写', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'meditate', exact: true })).toBeVisible()
  await expect(page.locator('.sense-list, .word-family-panel, .example-box')).toHaveCount(0)
  await expect(page.getByText('冥想；沉思', { exact: true })).toHaveCount(0)
  await page.getByRole('region', { name: '听写评分' }).getByRole('button', { name: 'Good' }).click()
  await expect(page.locator('.review-progress')).toContainText('2 / 2')
  await expect(page.getByRole('heading', { name: 'meditate', exact: true })).toBeVisible()
  await expect(page.getByText('冥想；沉思', { exact: true })).toHaveCount(0)
  const halfway = await snapshot(page)
  expect(halfway.events).toHaveLength(1)
  expect(halfway.events[0]).toMatchObject({ mode: 'listening', isCorrect: true, answerText: 'meditate', rating: 3 })
  expect(halfway.cards.filter(card => card.cardType !== 'listening')).toEqual(before.cards.filter(card => card.cardType !== 'listening'))
  await page.getByRole('button', { name: '揭晓释义' }).click()
  await expect(page.getByRole('heading', { name: '冥想；沉思' })).toBeVisible()
  const again = page.getByRole('region', { name: '词义评分' }).getByRole('button', { name: 'Again' })
  await again.click()
  await expect(page.locator('.review-progress')).toContainText('3 / 3')
  await expect(page.locator('.review-progress')).toContainText('词义识别')
  await page.getByRole('button', { name: /跳过此卡片/ }).click()
  await expect(page.getByText('已保存 2 次复习')).toBeVisible()
  const after = await snapshot(page)
  expect(after.events).toHaveLength(2)
  expect(after.events.find(event => event.mode === 'recognition')).toMatchObject({ isCorrect: null, answerText: null, rating: 1 })
  expect(after.cards.filter(card => card.cardType !== 'recognition')).toEqual(halfway.cards.filter(card => card.cardType !== 'recognition'))
  const meaningDue = after.cards.find(card => card.cardType === 'recognition')!.dueAt
  const listeningDue = after.cards.find(card => card.cardType === 'listening')!.dueAt
  expect(Date.parse(meaningDue)).toBeLessThan(Date.parse(listeningDue))
  await page.goto('/')
  await expect(page.locator('.stats-grid .stat-card').first().locator('strong')).toHaveText('0张')
  await expect(page.locator('.nav-count')).toHaveCount(0)
  await expect(page.getByRole('link', { name: /拼写训练/ })).toContainText('1 张待学习')
  await page.clock.setFixedTime(new Date(meaningDue))
  await page.goto('/study?mode=all')
  await expect(page.getByRole('button', { name: '稍后再来复习', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: /词义识别/ }).click()
  await page.getByRole('button', { name: '开始练习 · 1 张卡片', exact: true }).click()
  await expect(page.locator('.review-progress')).toContainText('词义识别')
  await expect(page.getByText('冥想；沉思', { exact: true })).toHaveCount(0)
  expect((await snapshot(page)).events).toHaveLength(2)
})

test('mixed review keeps meaning hidden when both cards repeat after Again', async ({ page }) => {
  await addWord(page)
  await page.goto('/study?start=all')
  const meaning = page.getByRole('heading', { name: '冥想；沉思' })
  for (const progress of ['1 / 2', '3 / 4']) {
    await expect(page.locator('.review-progress')).toContainText(progress)
    await page.getByRole('button', { name: '播放听写发音' }).click()
    await page.getByRole('button', { name: '想不起来', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'meditate', exact: true })).toBeVisible()
    await expect(meaning).toHaveCount(0)
    await expect(page.locator('.sense-list, .word-family-panel, .example-box')).toHaveCount(0)
    await page.getByRole('region', { name: '听写评分' }).getByRole('button', { name: 'Again' }).click()
    await expect(page.getByRole('button', { name: '揭晓释义' })).toBeVisible()
    await expect(meaning).toHaveCount(0)
    await page.getByRole('button', { name: '揭晓释义' }).click()
    await expect(meaning).toBeVisible()
    await page.getByRole('region', { name: '词义评分' }).getByRole('button', { name: 'Again' }).click()
  }
  await expect(page.getByText('已保存 4 次复习')).toBeVisible()
  const { events } = await snapshot(page)
  expect(events.map(event => event.mode).sort()).toEqual(['listening', 'listening', 'recognition', 'recognition'])
})

test('skipping dictation opens the same word for recall and ending there saves only completed steps', async ({ page }) => {
  await addWord(page)
  await page.clock.setFixedTime(new Date(now.getTime() + 60000))
  await page.evaluate(async () => {
    const path = '/src/adapters/database.ts'
    const { repository } = await import(/* @vite-ignore */ path)
    await repository.saveWord({ lemma: 'defer', meaningZh: '推迟', definition: '', phonetic: '', exampleText: '', exampleTranslation: '', tags: [] })
  })
  await page.goto('/study?start=all')
  await expect(page.locator('.review-progress')).toContainText('1 / 4')
  await page.getByRole('button', { name: /跳过此卡片/ }).click()
  await expect(page.getByRole('heading', { name: 'meditate', exact: true })).toBeVisible()
  await expect(page.getByText('冥想；沉思', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '揭晓释义' }).click()
  await page.getByRole('button', { name: 'Good' }).click()
  await expect(page.locator('.review-progress')).toContainText('3 / 4')
  await expect(page.locator('.review-progress')).toContainText('听写训练')
  await page.getByRole('button', { name: '结束本轮' }).click()
  await page.reload()
  const after = await snapshot(page)
  expect(after.events).toHaveLength(1)
  expect(after.events[0]).toMatchObject({ mode: 'recognition', rating: 3, isCorrect: null })
  expect(after.cards.filter(card => card.cardType === 'listening').every(card => card.reviewCount === 0)).toBe(true)
})

test('failed dictation stays out of mixed review until tomorrow and then takes priority', async ({ page }) => {
  await addWord(page)
  await page.goto('/study?mode=listening')
  await page.getByRole('button', { name: '开始练习' }).click()
  await page.getByRole('button', { name: '播放听写发音' }).click()
  await expect(page.getByText('可以再次播放')).toBeVisible()
  await page.getByLabel('英文拼写', { exact: true }).fill('mediatate')
  await page.getByRole('button', { name: '检查拼写' }).click()
  const retry = page.getByLabel('再次练习拼写')
  await expect(retry).toBeVisible()
  await retry.fill('meditate')
  await page.getByRole('button', { name: '检查', exact: true }).click()
  await expect(page.getByRole('button', { name: /Good|Easy/ })).toHaveCount(0)
  await page.getByRole('button', { name: /Again/ }).click()
  await expect(page.locator('.review-progress')).toContainText('2 / 2')
  const failed = await snapshot(page)
  expect(failed.events[0]).toMatchObject({ mode: 'listening', answerText: 'mediatate', isCorrect: false, rating: 1 })
  await page.goto('/study?mode=all')
  await expect(page.getByRole('button', { name: '稍后再来复习', exact: true })).toBeDisabled()
  await page.clock.setFixedTime(new Date(now.getTime() + 60000))
  await page.reload()
  await expect(page.getByRole('button', { name: '稍后再来复习', exact: true })).toBeDisabled()
  await page.clock.setFixedTime(new Date(now.getTime() + 24 * 60 * 60000))
  await page.goto('/study?mode=all')
  await page.getByRole('button', { name: '开始练习 · 2 张卡片', exact: true }).click()
  await expect(page.locator('.review-progress')).toContainText('听写训练')
  expect((await snapshot(page)).events).toHaveLength(1)
})
