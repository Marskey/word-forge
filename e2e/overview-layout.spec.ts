import { expect, test } from './fixtures'

test('the weekly chart and primary actions stay accessible on narrow screens', async ({ page }, info) => {
  await page.goto('/settings')
  await page.getByLabel('界面语言').selectOption('en')
  await page.goto('/')
  const navigation = page.getByRole('navigation', { name: 'Main navigation' })
  await expect(navigation.getByRole('link')).toHaveCount(5)
  for (const width of info.project.use.isMobile ? [320, 390] : [920, 1280]) {
    await page.setViewportSize({ width, height: 760 })
    await expect(page.locator('.hero-actions button')).toBeInViewport({ ratio: 1 })
    await expect(page.locator('.week-chart')).toBeVisible()
    await expect(page.locator('.chart-column')).toHaveCount(7)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect(await navigation.getByRole('link').evaluateAll(links => links.every(link =>
      link.scrollWidth <= link.clientWidth + 1 && link.scrollHeight <= link.clientHeight + 1))).toBe(true)
  }
  const library = page.locator('.recent-panel a').first()
  await library.scrollIntoViewIfNeeded()
  await library.click()
  await expect(page).toHaveURL(/\/words$/)
})
