import { expect, test } from './fixtures'
import { addWord } from './cloud/fixtures'

test('word progress and actions fit in English and Chinese', async ({ page }, info) => {
  await addWord(page)
  const detail = await page.locator('.word-row').getAttribute('href')
  const actions = page.locator('.detail-actions')
  const mobile = page.viewportSize()!.width < 600

  for (const language of ['en', 'zh-CN']) {
    await page.goto('/settings')
    await page.getByLabel(/界面语言|Interface language/).selectOption(language)
    await page.goto(detail!)
    await expect(actions.getByRole('button')).toHaveCount(2)
    for (const width of mobile ? [393, 320] : [1280]) {
      await page.setViewportSize({ width, height: width === 320 ? 568 : 852 })
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
      const progress = await page.locator('.card-schedules').boundingBox()
      const bar = await actions.boundingBox()
      const bottom = bar!.y + bar!.height
      if (mobile) expect(bottom).toBeLessThanOrEqual((await page.locator('.sidebar').boundingBox())!.y)
      await page.screenshot({ path: info.outputPath(`detail-${language}-${width}.png`), scale: 'css',
        clip: { x: 0, y: progress!.y - 18, width, height: bottom - progress!.y + 36 } })
      expect(await actions.evaluate(row => row.scrollWidth - row.clientWidth)).toBeLessThanOrEqual(1)
      for (const button of await actions.getByRole('button').all()) {
        await expect(button).toBeInViewport({ ratio: 1 })
        expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      }
    }
    const modes = page.locator('.card-schedules details')
    await expect(modes).toHaveCount(3)
    await expect(modes.first().locator('summary')).toContainText(language === 'en' ? '0 reviews' : '0 次')
    await expect(modes.first().locator('dl')).not.toBeVisible()
    await modes.first().locator('summary').click()
    await expect(modes.first().locator('dl')).toBeVisible()
    await expect(modes.first().locator('dd')).toHaveCount(2)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width)
    page.once('dialog', dialog => dialog.dismiss())
    await actions.getByRole('button', { name: /永久删除|Delete permanently/ }).click()
    await expect(page.getByRole('heading', { name: 'meditate', exact: true })).toBeVisible()
  }
})
