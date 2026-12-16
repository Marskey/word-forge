import { expect, test } from './fixtures'
import type { Page } from '@playwright/test'
import type { Snapshot } from '../src/domain/models'

const now = new Date('2026-11-13T12:00:00Z')
async function snapshot(page: Page): Promise<Snapshot> {
  return page.evaluate(async () => {
    const path = '/src/adapters/database.ts'
    return (await import(/* @vite-ignore */ path)).repository.snapshot()
  })
}
async function seed(page: Page) {
  await page.clock.install({ time: now })
  await page.clock.pauseAt(now)
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '学习概览', exact: true })).toBeVisible()
  await page.evaluate(async () => {
    const path = '/src/adapters/database.ts'
    const { repository } = await import(/* @vite-ignore */ path)
    const senses = [
      { id: 'nursery', partOfSpeech: 'noun', definition: 'A shallow tray for plants.', meaningZh: '育苗盘', level: 'specialized' },
      { id: 'apartment', partOfSpeech: 'noun', definition: 'An apartment.', meaningZh: '公寓', level: 'core' },
      { id: 'level', partOfSpeech: 'adjective', definition: 'Having a level surface.', meaningZh: '平坦的', level: 'core' },
    ].map(({ level, ...sense }) => ({ ...sense, exampleText: '', exampleTranslation: '', sources: {},
      learningPriority: { level, definition: sense.definition, meaningZh: sense.meaningZh, partOfSpeech: sense.partOfSpeech,
        source: { name: 'DeepSeek AI 生成', url: 'https://www.deepseek.com/' } } }))
    await repository.saveWord({ lemma: 'flat', meaningZh: '公寓', definition: 'An apartment.', phonetic: '',
      exampleText: '', exampleTranslation: '', tags: [], senses })
  })
  await page.reload()
}

test('explicit meaning practice preserves other abilities while mixed review stays the default', async ({ page }) => {
  await seed(page)
  const before = await snapshot(page)
  await expect(page.locator('.nav-count')).toHaveText('2')
  await page.goto('/study?mode=recognition')
  await page.getByRole('button', { name: /开始练习/ }).click()
  await expect(page.locator('.review-progress')).toContainText('词义识别')
  await expect(page.getByRole('heading', { name: 'flat', exact: true })).toBeVisible()
  await expect(page.getByLabel('英文拼写', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: '公寓', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '显示答案', exact: true }).click()
  await expect(page.getByRole('heading', { name: '公寓', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: '平坦的', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: '育苗盘', exact: true })).not.toBeVisible()
  await page.getByText('其他词义（1）', { exact: true }).click()
  await expect(page.getByRole('heading', { name: '平坦的', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: '育苗盘', exact: true })).toBeVisible()
  await page.getByRole('button', { name: /Good/ }).click()
  await expect(page.getByText('已保存 1 次复习')).toBeVisible()
  const after = await snapshot(page)
  expect(after.events).toHaveLength(1)
  expect(after.events[0]).toMatchObject({ mode: 'recognition', isCorrect: null, answerText: null, rating: 3 })
  expect(after.cards.filter(card => card.cardType !== 'recognition')).toEqual(before.cards.filter(card => card.cardType !== 'recognition'))
  await page.goto('/')
  await expect(page.locator('.stats-grid .stat-card').first().locator('strong')).toHaveText('0张')
  await expect(page.locator('.nav-count')).toHaveCount(0)
  await expect(page.getByRole('link', { name: '开始复习', exact: true })).toHaveCount(0)
  await expect(page.getByRole('link', { name: /拼写训练/ })).toContainText('1 张待学习')
  await expect(page.getByRole('link', { name: /听写训练/ })).toContainText('1 张待学习')
  await page.clock.fastForward(10 * 60000)
  await page.reload()
  await expect(page.locator('.stats-grid .stat-card').first().locator('strong')).toHaveText('0张')
  await expect(page.locator('.nav-count')).toHaveCount(0)
  await page.clock.fastForward(24 * 60 * 60000)
  await page.reload()
  await expect(page.locator('.stats-grid .stat-card').first().locator('strong')).toHaveText('1张')
  await expect(page.locator('.nav-count')).toHaveText('1')
})

test('direct and all-mode study entries default to mixed review while ability practice stays available', async ({ page }) => {
  await seed(page)
  for (const url of ['/study', '/study?mode=all']) {
    await page.goto(url)
    await expect(page.getByRole('button', { name: /综合复习/ })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('button', { name: /词义识别/ })).toHaveAttribute('aria-pressed', 'false')
  }
  await page.getByRole('button', { name: /拼写训练/ }).click()
  await page.getByRole('button', { name: /开始练习/ }).click()
  await expect(page.getByLabel('英文拼写', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: /跳过此卡片/ }).click()
  expect((await snapshot(page)).events).toHaveLength(0)
  await page.goto('/study?start=all')
  await expect(page.locator('.review-progress')).toContainText('听写训练')
  await expect(page.getByLabel('英文拼写', { exact: true })).toBeVisible()
})

test('a forgotten meaning repeats automatically and saves only its own subjective ratings', async ({ page }) => {
  await seed(page)
  const before = await snapshot(page)
  await page.goto('/study?mode=recognition')
  await page.getByRole('button', { name: /开始练习/ }).click()
  await page.getByRole('button', { name: '显示答案', exact: true }).click()
  await page.getByRole('button', { name: /Again/ }).click()
  await expect(page.locator('.review-progress')).toContainText('2 / 2')
  await page.clock.runFor(1)
  await expect(page.getByRole('button', { name: '显示答案', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: '公寓', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '显示答案', exact: true }).click()
  await page.getByRole('button', { name: /Good/ }).click()
  await expect(page.getByText('已保存 2 次复习')).toBeVisible()
  const after = await snapshot(page)
  expect(after.events.sort((a, b) => a.reviewedAt.localeCompare(b.reviewedAt)).map(event => [event.mode, event.rating, event.isCorrect, event.answerText])).toEqual([
    ['recognition', 1, null, null], ['recognition', 3, null, null],
  ])
  expect(after.cards.filter(card => card.cardType !== 'recognition')).toEqual(before.cards.filter(card => card.cardType !== 'recognition'))
})
