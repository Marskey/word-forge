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
      const opening = indexedDB.open('wordforge-v1', 1)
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

test('mixed review evaluates one ability per word, preserves siblings and postpones them across refresh', async ({ page }) => {
  await addWord(page)
  await page.goto('/')
  await expect(page.locator('.stats-grid .stat-card').first().locator('strong')).toHaveText('1张')
  await expect(page.getByRole('heading', { name: '1 张卡片待复习', exact: true })).toBeVisible()
  const before = await snapshot(page)
  await page.goto('/study?mode=all')
  await expect(page.getByRole('button', { name: '开始练习 · 1 张卡片', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '开始练习 · 1 张卡片', exact: true }).click()
  await expect(page.locator('.review-progress')).toContainText('拼写训练')
  await expect(page.locator('.review-progress')).toContainText('1 / 1')
  await page.getByLabel('英文拼写', { exact: true }).fill('meditate')
  await page.getByRole('button', { name: '检查拼写' }).click()
  await page.getByRole('button', { name: /Good/ }).click()
  await expect(page.getByText('已保存 1 次复习')).toBeVisible()
  const after = await snapshot(page)
  expect(after.events).toHaveLength(1)
  expect(after.events[0]).toMatchObject({ mode: 'spelling', isCorrect: true, rating: 3 })
  expect(after.cards.filter(card => card.cardType !== 'spelling')).toEqual(before.cards.filter(card => card.cardType !== 'spelling'))
  await page.goto('/')
  await expect(page.locator('.stats-grid .stat-card').first().locator('strong')).toHaveText('0张')
  await expect(page.getByRole('heading', { name: '稍后继续复习', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: '开始今日复习', exact: true })).toHaveCount(0)
  await expect(page.getByRole('link', { name: /词义识别/ })).toContainText('1 张待学习')
  await expect(page.getByRole('link', { name: /听写训练/ })).toContainText('1 张待学习')
  await page.goto('/study?mode=all')
  await page.reload()
  await expect(page.getByRole('button', { name: '稍后再来复习', exact: true })).toBeDisabled()
  await expect(page.getByRole('status').filter({ hasText: '下次复习时间：' })).toBeVisible()
  await expect(page.getByRole('link', { name: '前往词库添加单词', exact: true })).toHaveCount(0)
  await page.clock.setFixedTime(new Date(now.getTime() + 10 * 60000))
  await page.goto('/')
  await expect(page.locator('.stats-grid .stat-card').first().locator('strong')).toHaveText('1张')
  await page.getByRole('link', { name: '开始今日复习', exact: true }).click()
  await expect(page.locator('.review-progress')).toContainText('听写训练')
  await expect(page.getByText('meditate', { exact: true })).toHaveCount(0)
})

test('a listening failure stays failed after practice; FSRS can repeat it before a different ability is assessed', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('wordforge-preferences-v1', JSON.stringify({ audioMode: 'tts' }))
    Object.defineProperty(window, 'speechSynthesis', { value: {
      cancel() {}, resume() {}, getVoices: () => [],
      speak(utterance: { onend: (() => void) | null }) { setTimeout(() => utterance.onend?.(), 10) },
    } })
  })
  await addWord(page)
  await page.goto('/study?mode=listening')
  await page.getByRole('button', { name: '开始练习' }).click()
  await page.getByRole('button', { name: '播放听写发音' }).click()
  await expect(page.getByText('可以再次播放')).toBeVisible()
  await page.getByLabel('英文拼写', { exact: true }).fill('mediatate')
  await page.getByRole('button', { name: '检查拼写' }).click()
  await page.getByText('再拼一遍，巩固记忆', { exact: true }).click()
  await page.getByLabel('再次练习拼写', { exact: true }).fill('meditate')
  await page.getByRole('button', { name: '检查', exact: true }).click()
  await expect(page.getByText('这次拼对了！本次首次作答仍记录为失败。', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /Good|Easy/ })).toHaveCount(0)
  await page.getByRole('button', { name: /Again/ }).click()
  await expect(page.getByText('已保存 1 次复习')).toBeVisible()
  const after = await snapshot(page)
  expect(after.events).toHaveLength(1)
  expect(after.events[0]).toMatchObject({ mode: 'listening', answerText: 'mediatate', isCorrect: false, rating: 1 })
  expect(after.cards.filter(card => card.cardType !== 'listening').every(card => card.reviewCount === 0 && card.version === 0)).toBe(true)
  await page.goto('/study?mode=all')
  await expect(page.getByRole('button', { name: '稍后再来复习', exact: true })).toBeDisabled()
  await page.clock.setFixedTime(new Date(now.getTime() + 60000))
  await page.reload()
  await page.getByRole('button', { name: '开始练习 · 1 张卡片', exact: true }).click()
  await expect(page.locator('.review-progress')).toContainText('听写训练')
  await page.clock.setFixedTime(new Date(now.getTime() + 10 * 60000))
  await page.goto('/study?mode=all')
  await page.getByRole('button', { name: '开始练习 · 1 张卡片', exact: true }).click()
  await expect(page.locator('.review-progress')).toContainText('拼写训练')
  expect((await snapshot(page)).events).toHaveLength(1)
})
