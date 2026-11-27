import type { Locator, Page } from '@playwright/test'
import { expect, test } from './fixtures'

async function scrollAt(page: Page, target: Locator, delta: number) {
  const box = await target.boundingBox()
  expect(box).not.toBeNull()
  const x = box!.x + box!.width / 2
  const y = Math.max(30, Math.min(page.viewportSize()!.height - 30, box!.y + box!.height / 2))
  await page.mouse.move(x, y)
  await page.mouse.wheel(0, delta)
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
}

async function touchScroll(page: Page, target: Locator) {
  const box = await target.boundingBox()
  expect(box).not.toBeNull()
  const session = await page.context().newCDPSession(page)
  try {
    const x = box!.x + box!.width / 2
    const y = Math.min(box!.y + box!.height - 30, page.viewportSize()!.height - 40)
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    for (let step = 1; step <= 10; step++) {
      await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - step * 25 }] })
    }
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  } finally { await session.detach() }
}

async function backgroundPosition(page: Page) {
  return page.locator('#main').evaluate(element => element.getBoundingClientRect().top)
}

test('pronunciation help scrolls to its last section while the page stays still and restores its position on close', async ({ page }, testInfo) => {
  await page.goto('/settings')
  await expect(page.getByRole('heading', { name: '数据与设置', exact: true })).toBeVisible()
  const scrollY = await page.evaluate(() => { window.scrollTo(0, 180); return window.scrollY })
  expect(scrollY).toBeGreaterThan(0)
  const top = await backgroundPosition(page)
  // Opening through the DOM avoids scrolling the page to a non-sticky trigger.
  await page.getByRole('button', { name: '音标帮助', exact: true }).evaluate(button => (button as HTMLButtonElement).click())
  const dialog = page.getByRole('dialog', { name: '音标与发音帮助', exact: true })
  await expect(dialog).toBeVisible()
  await expect(page.locator('body')).toHaveCSS('position', 'fixed')
  await expect.poll(() => backgroundPosition(page)).toBeCloseTo(top, 0)
  const body = dialog.locator('.pronunciation-help-content')
  await scrollAt(page, body, 350)
  await expect.poll(() => body.evaluate(element => element.scrollTop)).toBeGreaterThan(50)
  if (testInfo.project.name === 'mobile') {
    await body.evaluate(element => { element.scrollTop = 0 })
    await touchScroll(page, body)
    await expect.poll(() => body.evaluate(element => element.scrollTop)).toBeGreaterThan(50)
  }
  await body.evaluate(element => { element.scrollTop = element.scrollHeight })
  await expect(dialog.getByRole('link', { name: /Merriam-Webster 官方发音表/ })).toBeInViewport()
  const close = dialog.getByRole('button', { name: '关闭帮助', exact: true })
  await expect(close).toBeInViewport()
  await scrollAt(page, body, 1200)
  // Also try scrolling over the title and the backdrop at the content boundary.
  await scrollAt(page, dialog.getByRole('heading', { name: '音标与发音帮助', exact: true }), 500)
  await page.mouse.move(2, 2)
  await page.mouse.wheel(0, 500)
  await expect.poll(() => backgroundPosition(page)).toBeCloseTo(top, 0)
  await page.screenshot({ path: testInfo.outputPath('help-bottom.png') })
  if (testInfo.project.name.includes('mobile')) {
    await page.setViewportSize({ width: 320, height: 568 })
    await body.evaluate(element => { element.scrollTop = element.scrollHeight })
    await expect(dialog.getByRole('button', { name: '关闭音标帮助', exact: true })).toBeInViewport()
    await expect(close).toBeInViewport()
    expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  }
  await close.click()
  await expect(dialog).not.toBeVisible()
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(scrollY)
  await scrollAt(page, page.locator('#main'), 300)
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(scrollY)
})

test('the word editor contains scrolling at both boundaries and releases the page after dismissal', async ({ page }, testInfo) => {
  await page.route('**/api/learning-content?capabilities=1', route => route.fulfill({ json: { configured: false } }))
  await page.goto('/words')
  await expect(page.getByRole('heading', { name: /^我的词库/ })).toBeVisible()
  await page.evaluate(async () => {
    const path = '/src/adapters/database.ts'
    const { repository } = await import(/* @vite-ignore */ path)
    for (let i = 0; i < 20; i++) await repository.saveWord({ lemma: `scroll-${String.fromCharCode(97 + i)}`,
      meaningZh: '滚动测试', definition: 'A scrolling example.', exampleText: 'This is an example.', exampleTranslation: '这是一个示例。', phonetic: '', tags: [] })
  })
  await page.reload()
  await expect(page.locator('.word-row')).toHaveCount(20)
  const scrollY = await page.evaluate(() => { window.scrollTo(0, 160); return window.scrollY })
  const top = await backgroundPosition(page)
  await page.getByRole('button', { name: '添加单词', exact: true }).first().evaluate(button => (button as HTMLButtonElement).click())
  const dialog = page.getByRole('dialog', { name: '添加单词', exact: true })
  await expect(dialog).toBeVisible()
  await expect(page.locator('body')).toHaveCSS('position', 'fixed')
  await dialog.getByRole('button', { name: '手动填写', exact: true }).click()
  const body = dialog.locator('.editor-body')
  await body.evaluate(element => { element.scrollTop = 0 })
  await scrollAt(page, body, -500)
  await expect.poll(() => backgroundPosition(page)).toBeCloseTo(top, 0)
  await scrollAt(page, body, 400)
  await expect.poll(() => body.evaluate(element => element.scrollTop)).toBeGreaterThan(50)
  if (testInfo.project.name === 'mobile') {
    await body.evaluate(element => { element.scrollTop = 0 })
    await touchScroll(page, body)
    await expect.poll(() => body.evaluate(element => element.scrollTop)).toBeGreaterThan(50)
  }
  await body.evaluate(element => { element.scrollTop = element.scrollHeight })
  await scrollAt(page, body, 1000)
  await scrollAt(page, dialog.locator('.editor-header'), 500)
  await expect.poll(() => backgroundPosition(page)).toBeCloseTo(top, 0)
  await expect(dialog.getByRole('button', { name: '关闭', exact: true })).toBeInViewport()
  await expect(dialog.locator('.editor-footer')).toBeInViewport()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(scrollY)
  await scrollAt(page, page.locator('#main'), 300)
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(scrollY)
  if (testInfo.project.name === 'mobile') {
    await page.getByRole('button', { name: '音标帮助', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: '关闭音标帮助', exact: true }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.locator('body')).not.toHaveCSS('position', 'fixed')
  }
})
