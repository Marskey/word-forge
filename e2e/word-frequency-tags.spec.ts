import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'
import { lookupFixture } from '../tests/fixtures/dictionary'
import { frequencyDataset, frequencySource } from '../src/domain/word-frequency'

const frequency = (zipf: number | null) => ({ zipf, dataset: frequencyDataset, source: frequencySource })

async function openEditor(page: Page) {
  await page.route('**/api/pronunciation?**', route => route.fulfill({ json: { choices: [], warnings: [] } }))
  await page.route('**/api/learning-content**', route => route.fulfill({ json: { configured: false, model: 'test' } }))
  await page.goto('/words')
  await page.getByRole('button', { name: '添加单词', exact: true }).first().click()
  return page.getByRole('dialog')
}

test('frequency and quick/custom tags persist through save, reload and editing', async ({ page }, testInfo) => {
  await page.route('**/api/dictionary?**', route => route.fulfill({ json: { ...lookupFixture, frequency: frequency(3.26) } }))
  const dialog = await openEditor(page)
  await dialog.getByLabel('英文单词').fill('meditate')
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('冥想；沉思')
  await expect(dialog.getByLabel('词频：较少见', { exact: true })).toBeVisible()
  await dialog.getByLabel('词频：较少见', { exact: true }).click()
  await expect(dialog.getByText(/Zipf 3.26/)).toBeVisible()
  await expect(dialog.getByRole('link', { name: 'wordfreq', exact: true })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('frequency.png') })
  const choices = dialog.getByRole('group', { name: '常用标签' })
  await choices.getByRole('button', { name: 'daily', exact: true }).click()
  await choices.getByRole('button', { name: 'work', exact: true }).click()
  await choices.getByRole('button', { name: 'daily', exact: true }).click()
  await expect(dialog.getByRole('textbox', { name: '标签' })).toHaveValue('work')
  await dialog.getByRole('textbox', { name: '标签' }).fill('work, 自选')
  await choices.getByRole('button', { name: 'backend', exact: true }).click()
  await page.screenshot({ path: testInfo.outputPath('tags.png') })
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  await page.getByRole('link').filter({ has: page.getByRole('heading', { name: /^meditate/ }) }).click()
  await expect(page).toHaveURL(/\/words\/[\w-]+$/)
  await expect(page.getByLabel('词频：较少见', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('词频：较少见', { exact: true })).toBeVisible()
  for (const tag of ['work', '自选', 'backend']) await expect(page.locator('.detail-panel .tag').filter({ hasText: tag })).toBeVisible()
  await page.getByRole('button', { name: '编辑单词', exact: true }).click()
  await expect(dialog.getByRole('textbox', { name: '标签' })).toHaveValue('work, 自选, backend')
  await expect(dialog.getByRole('group', { name: '常用标签' }).getByRole('button', { name: 'backend', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  await page.goto('/words')
  await page.getByRole('button', { name: '添加单词', exact: true }).first().click()
  await dialog.getByRole('button', { name: '手动填写', exact: true }).click()
  await expect(dialog.getByRole('group', { name: '常用标签' }).getByRole('button', { name: '自选', exact: true })).toBeVisible()
})

test('unlisted spelling stays unknown, while an inflected word without definitions can still show frequency', async ({ page }) => {
  await page.route('**/api/dictionary?**', route => {
    const word = new URL(route.request().url()).searchParams.get('word')
    return route.fulfill({ json: { entries: [], warnings: ['没有释义'], frequency: frequency(word === 'running' ? 5.23 : null) } })
  })
  const dialog = await openEditor(page)
  await dialog.getByLabel('英文单词').fill('nonexistentwordzzzz')
  await expect(dialog.getByLabel('词频：暂无词频数据', { exact: true })).toBeVisible()
  await expect(dialog.getByLabel('词频：低频', { exact: true })).toHaveCount(0)
  await dialog.getByLabel('英文单词').fill('running')
  await expect(dialog.getByLabel('词频：暂无词频数据', { exact: true })).toHaveCount(0)
  await expect(dialog.getByLabel('词频：高频', { exact: true })).toBeVisible()
})

test('quick tags respect the ten-tag limit and let users deselect at the limit', async ({ page }) => {
  const dialog = await openEditor(page)
  await dialog.getByRole('button', { name: '手动填写', exact: true }).click()
  await dialog.getByRole('textbox', { name: '标签' }).fill('one, two, three, four, five, six, seven, eight, nine, DAILY')
  const choices = dialog.getByRole('group', { name: '常用标签' })
  await expect(choices.getByRole('button', { name: 'work', exact: true })).toBeDisabled()
  await expect(choices.getByRole('button', { name: 'daily', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await choices.getByRole('button', { name: 'daily', exact: true }).click()
  await choices.getByRole('button', { name: 'work', exact: true }).click()
  await expect(dialog.getByRole('textbox', { name: '标签' })).toHaveValue('one, two, three, four, five, six, seven, eight, nine, work')
  const bounds = await dialog.evaluate(element => ({ width: element.clientWidth, scroll: element.scrollWidth }))
  expect(bounds.scroll).toBeLessThanOrEqual(bounds.width + 1)
})
