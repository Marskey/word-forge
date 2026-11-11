import { expect, test } from './fixtures'
import type { Locator, Page } from '@playwright/test'

async function setStreak(page: Page, days: number) {
  await page.evaluate(async days => {
    const repositoryPath = '/src/adapters/database.ts'
    const { repository } = await import(/* @vite-ignore */ repositoryPath)
    const snapshot = await repository.snapshot()
    if (!snapshot.words.length) await repository.saveWord({ lemma: 'flame', meaningZh: '火焰', definition: '', exampleText: '', exampleTranslation: '', phonetic: '', tags: [] })
    const card = (await repository.snapshot()).cards.find((card: { cardType: string }) => card.cardType === 'spelling')
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('wordforge-v1', 1)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('events', 'readwrite')
        const events = tx.objectStore('events')
        events.clear()
        for (let i = 0; i < days; i++) {
          const date = new Date()
          date.setDate(date.getDate() - i)
          const reviewedAt = date.toISOString()
          events.put({ id: crypto.randomUUID(), cardId: card.id, mode: card.cardType, reviewedAt, createdAt: reviewedAt, isCorrect: true, rating: 3, responseMs: 1000, answerText: 'flame', schedulerVersion: 'test', schedulerLog: {} })
        }
        tx.oncomplete = () => resolve()
        tx.onabort = () => reject(tx.error)
      })
    } finally { db.close() }
    const storePath = '/src/stores/library.ts'
    const { useLibrary } = await import(/* @vite-ignore */ storePath)
    await useLibrary().refresh()
  }, days)
}

const pixels = (canvas: Locator) => canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL())

test('home flame follows real streak records, grows colorful, and respects reduced motion', async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  const card = page.locator('.stat-card').filter({ hasText: '连续学习' })
  const canvas = card.locator('canvas')
  await expect(card.locator('strong')).toHaveText('0天')
  await expect(canvas).toBeHidden()
  const textLayout = () => card.evaluate(element => {
    const box = element.getBoundingClientRect()
    return [...element.querySelectorAll('div > span, strong')].map(text => {
      const bounds = text.getBoundingClientRect()
      const style = getComputedStyle(text)
      return { x: bounds.x - box.x, y: bounds.y - box.y, fontSize: style.fontSize, lineHeight: style.lineHeight }
    })
  })
  const originalText = await textLayout()
  await setStreak(page, 6)
  await expect(card.locator('strong')).toHaveText('6天')
  await expect(canvas).toBeVisible()
  const small = await pixels(canvas)
  await page.waitForTimeout(150)
  expect(await pixels(canvas)).toBe(small)
  await card.screenshot({ path: testInfo.outputPath('streak-6.png') })
  const measure = () => canvas.evaluate(element => {
    const c = element as HTMLCanvasElement
    const data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
    let area = 0, green = 0, leftRows = 0, edgeAlpha = 0, lastSolid = 0, lastVisible = 0
    for (let i = 0; i < data.length; i += 4) {
      const x = (i / 4) % c.width
      const alpha = data[i + 3]!
      if (x === 2 && alpha > 220) leftRows++
      if (x >= c.width - 4) edgeAlpha = Math.max(edgeAlpha, alpha)
      if (alpha > 240) lastSolid = Math.max(lastSolid, x)
      if (alpha > 8) lastVisible = Math.max(lastVisible, x)
      if (data[i + 3]! < 220) continue
      area++
      if (data[i + 1]! > data[i]! + 25 && data[i + 1]! > data[i + 2]! + 20) green++
    }
    return { area, green, leftCoverage: leftRows / c.height, edgeAlpha, fadeWidth: lastVisible - lastSolid }
  })
  const low = await measure()
  await setStreak(page, 100)
  await expect(card.locator('strong')).toHaveText('100天')
  const high = await measure()
  expect(high.area).toBeGreaterThan(low.area * 1.2)
  expect(high.green).toBeGreaterThan(50)
  for (const state of [low, high]) {
    expect(state.leftCoverage).toBeGreaterThan(.98)
    expect(state.edgeAlpha).toBeLessThanOrEqual(1)
    expect(state.fadeWidth).toBeGreaterThan(4)
  }
  expect(await textLayout()).toEqual(originalText)
  // The surface fills the card, with native backing resolution on Retina screens.
  const cardBounds = (await card.boundingBox())!
  const flameBounds = (await canvas.boundingBox())!
  expect(Math.abs(flameBounds.x - cardBounds.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(flameBounds.y - cardBounds.y)).toBeLessThanOrEqual(1)
  expect(Math.abs(flameBounds.width - cardBounds.width)).toBeLessThanOrEqual(2)
  expect(Math.abs(flameBounds.height - cardBounds.height)).toBeLessThanOrEqual(2)
  const resolutionError = () => canvas.evaluate(element => {
    const c = element as HTMLCanvasElement
    const bounds = c.getBoundingClientRect()
    return Math.max(Math.abs(c.width - bounds.width * devicePixelRatio), Math.abs(c.height - bounds.height * devicePixelRatio))
  })
  await expect.poll(resolutionError).toBeLessThanOrEqual(1)
  await card.screenshot({ path: testInfo.outputPath('streak-100.png') })
  await setStreak(page, 365)
  await expect(card.locator('strong')).toHaveText('365天')
  expect(await measure()).toEqual(high)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.setViewportSize({ width: 768, height: 900 })
  await expect.poll(resolutionError).toBeLessThanOrEqual(1)
  expect((await measure()).edgeAlpha).toBeLessThanOrEqual(1)
})

test('flame animation resumes and stops when offscreen or unmounted', async ({ page }) => {
  await page.goto('/')
  const canvas = page.locator('.streak-flame canvas')
  await expect(page.getByRole('heading', { name: '学习概览', exact: true })).toBeVisible()
  await setStreak(page, 100)
  await expect(canvas).toBeVisible()
  const first = await pixels(canvas)
  await expect.poll(() => pixels(canvas)).not.toBe(first)
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  await page.waitForTimeout(200)
  const offscreen = await pixels(canvas)
  await page.waitForTimeout(150)
  expect(await pixels(canvas)).toBe(offscreen)
  await canvas.scrollIntoViewIfNeeded()
  await expect.poll(() => pixels(canvas)).not.toBe(offscreen)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.waitForTimeout(100)
  const still = await pixels(canvas)
  await page.waitForTimeout(150)
  expect(await pixels(canvas)).toBe(still)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await expect.poll(() => pixels(canvas)).not.toBe(still)
  const element = await canvas.elementHandle()
  await page.getByRole('link', { name: '查看词库' }).click()
  await expect(page).toHaveURL(/\/words$/)
  const last = await element!.evaluate(c => (c as HTMLCanvasElement).toDataURL())
  await page.waitForTimeout(150)
  expect(await element!.evaluate(c => (c as HTMLCanvasElement).toDataURL())).toBe(last)
})
