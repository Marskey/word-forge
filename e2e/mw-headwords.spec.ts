import { expect, test } from './fixtures'
import type { Page } from '@playwright/test'
import { handleLookup } from '../server/lookup'
import { handlePronunciation } from '../server/pronunciation'
import { rawMwCeremony } from '../tests/fixtures/mw-headwords'

async function setup(page: Page, aiConfigured = false) {
  const queries: { word: string; product: string }[] = []
  const upstream: typeof fetch = async input => {
    const url = new URL(String(input))
    if (url.hostname === 'www.dictionaryapi.com') {
      const word = url.pathname.split('/').pop()!
      const product = url.pathname.split('/')[4]!
      queries.push({ word, product })
      return Response.json(rawMwCeremony)
    }
    return new Response(null, { status: 404 })
  }
  await page.addInitScript(() => localStorage.setItem('wordforge-preferences-v1', JSON.stringify({ pronunciationSource: 'merriam-webster' })))
  await page.route('**/api/learning-content?capabilities=1', route => route.fulfill({ json: { configured: aiConfigured, model: 'test-model', promptVersion: 'test-v1' } }))
  await page.route('**/api/dictionary?**', async route => {
    const result = await handleLookup(new Request(route.request().url()), upstream, { MERRIAM_WEBSTER_LEARNERS_API_KEY: 'test-learner-key', MERRIAM_WEBSTER_API_KEY: 'test-primary-key' })
    await route.fulfill({ status: result.status, headers: Object.fromEntries(result.headers), body: await result.text() })
  })
  await page.route('**/api/pronunciation?**', async route => {
    const result = await handlePronunciation(new Request(route.request().url()), { MERRIAM_WEBSTER_API_KEY: 'test-primary-key' }, upstream)
    await route.fulfill({ status: result.status, headers: Object.fromEntries(result.headers), body: await result.text() })
  })
  return queries
}
async function openEditor(page: Page) {
  await page.goto('/words')
  await page.getByRole('button', { name: '添加单词', exact: true }).first().click()
  return page.getByRole('dialog')
}

test('ceremonies offers ceremony; switching retrieves Learners meaning and paired Collegiate audio without creating a plural word', async ({ page }) => {
  const queries = await setup(page, true)
  let generations = 0
  await page.route('**/api/learning-content', route => {
    generations++
    const body = route.request().postDataJSON()
    expect(body.lemma).toBe('ceremony')
    return route.fulfill({ json: { senses: body.senses.map((sense: object) => ({ ...sense, meaningZh: '特殊场合的正式仪式', exampleTranslation: '我们参加了一个婚礼。' })), model: 'test-model', promptVersion: 'test-v1' } })
  })
  const dialog = await openEditor(page)
  await dialog.getByLabel('英文单词').fill('ceremonies')
  await expect(dialog.getByRole('region', { name: 'MW 候选词头' })).toBeVisible()
  await expect(dialog.getByLabel('英文单词')).toHaveValue('ceremonies')
  await expect(dialog.getByLabel('发音标注')).toHaveCount(0)
  expect(generations).toBe(0)
  await dialog.getByRole('button', { name: '改查 ceremony', exact: true }).click()
  await expect(dialog.getByLabel('英文单词')).toHaveValue('ceremony')
  await expect(dialog.getByLabel('简单英文解释')).toHaveValue('a formal event on a special occasion')
  await expect(dialog.getByLabel('英文例句')).toHaveValue('We attended a wedding ceremony.')
  await expect(dialog.getByLabel('发音标注')).toHaveValue('ˈser-ə-ˌmō-nē')
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('')
  await dialog.getByLabel('中文核心释义').fill('特殊场合的正式仪式')
  await expect(dialog.getByRole('region', { name: 'MW 候选词头' })).toHaveCount(0)
  expect(queries).toEqual([{ word: 'ceremonies', product: 'learners' }, { word: 'ceremonies', product: 'collegiate' }, { word: 'ceremony', product: 'learners' }, { word: 'ceremony', product: 'collegiate' }])
  expect(generations).toBe(0)
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: /^ceremony\b/ })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'ceremonies', exact: true })).toHaveCount(0)
  await page.getByRole('link').filter({ has: page.getByRole('heading', { name: /^ceremony\b/ }) }).click()
  await expect(page.locator('.detail-phonetic')).toContainText('ˈser-ə-ˌmō-nē')
  await expect(page.locator('.detail-phonetic')).toContainText('Collegiate')
  await expect(page.getByRole('article')).toHaveCount(3)
  await page.goto('/words')
  await page.getByRole('button', { name: '添加单词', exact: true }).first().click()
  await dialog.getByLabel('英文单词').fill('ceremonies')
  await dialog.getByRole('button', { name: '改查 ceremony', exact: true }).click()
  await expect(dialog.getByText('此单词已在词库中，请编辑已有单词。')).toBeVisible()
  await expect(dialog.getByRole('button', { name: '查词并补全' })).toBeDisabled()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('pronunciation-only lookup offers a headword and clears stale candidates when the spelling changes', async ({ page }) => {
  await setup(page)
  const dialog = await openEditor(page)
  await dialog.getByRole('button', { name: '手动填写', exact: true }).click()
  await dialog.getByLabel('英文单词').fill('ceremonies')
  await dialog.getByRole('button', { name: '查询此来源的读音' }).click()
  await expect(dialog.getByRole('button', { name: '改查 ceremony', exact: true })).toBeVisible()
  await expect(dialog.getByLabel('发音标注')).toHaveValue('')
  await dialog.getByLabel('英文单词').fill('meditate')
  await expect(dialog.getByRole('region', { name: 'MW 候选词头' })).toHaveCount(0)
  await dialog.getByLabel('英文单词').fill('ceremonies')
  await dialog.getByRole('button', { name: '查询此来源的读音' }).click()
  await dialog.getByRole('button', { name: '改查 ceremony', exact: true }).click()
  await expect(dialog.getByLabel('英文单词')).toHaveValue('ceremony')
  await expect(dialog.getByLabel('发音标注')).toHaveValue('ˈser-ə-ˌmō-nē')
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('')
})
