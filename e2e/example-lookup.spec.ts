import { serveDictionary } from './local-dictionary'
import { expect, test } from './fixtures'
import type { Page } from '@playwright/test'
import { lookupFixture } from '../tests/fixtures/dictionary'

const sentence = 'I meditate every morning. Don’t rush—take your time!'
const definition = 'To think quietly; to MEDITATE, calmly.'
async function setup(page: Page) {
  await page.route('**/api/learning-content?capabilities=1', route => route.fulfill({ json: { configured: false } }))
  await serveDictionary(page, {
    morning: [['dt', 'the early part of the day', '早晨']], every: [['dt', '每个']], quietly: [['dt', '安静地；例如 think quietly。']], think: [['dt', '思考']],
  })
  await page.goto('/words')
  const id = await page.evaluate(async ({ sentence, definition }) => {
    const path = '/src/adapters/database.ts'
    const { repository } = await import(/* @vite-ignore */ path)
    const word = await repository.saveWord({ lemma: 'meditate', meaningZh: '冥想', definition,
      exampleText: sentence, exampleTranslation: '我每天早晨冥想。', phonetic: '', tags: [] })
    return word.id as string
  }, { sentence, definition })
  await page.goto(`/words/${id}`)
  await expect(page.locator('.example-box p[lang="en"]')).toHaveText(sentence)
  return id
}

async function counts(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/adapters/database.ts'
    const data = await (await import(/* @vite-ignore */ path)).repository.snapshot()
    return { words: data.words.length, events: data.events.length }
  })
}

test('downloads the dictionary from settings, reads it offline, and clears it', async ({ page }) => {
  const id = await setup(page)
  await serveDictionary(page, { morning: [['dt', 'the early part of the day']] })
  await page.goto('/settings')
  const settings = page.getByRole('region', { name: 'Merriam-Webster' })
  await settings.getByRole('button', { name: '下载词典' }).click()
  await expect(settings.getByText('已下载，可离线查词')).toBeVisible({ timeout: 20_000 })

  await page.route('**/api/local-dictionary?**', route => route.abort())
  await page.goto(`/words/${id}`)
  await page.getByRole('button', { name: '查询单词 morning', exact: true }).click()
  const sense = page.getByRole('dialog', { name: '查词', exact: true }).locator('.local-sense')
  await expect(sense).toContainText('the early part of the day')
  await expect(sense.locator('[lang="zh-Hans"]')).toHaveCount(0)

  await page.goto('/settings')
  await settings.getByRole('button', { name: '清除下载' }).click()
  await expect(settings.getByText('未下载', { exact: true })).toBeVisible()
  expect(await page.evaluate(async () => {
    const path = '/src/adapters/local-dictionary.ts'
    const { lookupLocalDictionary } = await import(/* @vite-ignore */ path)
    return lookupLocalDictionary('morning').then(() => true, () => false)
  })).toBe(false)
  await serveDictionary(page, { morning: [['dt', 'the early part of the day', '早晨']] })
  await settings.getByRole('button', { name: '下载词典' }).click()
  await expect(settings.getByText('已下载，可离线查词')).toBeVisible()
  await page.goto(`/words/${id}`)
  await page.route('**/api/local-dictionary?**', route => route.abort())
  await page.getByRole('button', { name: '查询单词 morning', exact: true }).click()
  await expect(sense).toContainText('the early part of the day')
  await expect(sense.locator('[lang="zh-Hans"]')).toHaveText('早晨')
})

test('an incomplete bilingual update keeps the English pack available until the update succeeds', async ({ page }) => {
  const id = await setup(page)
  await serveDictionary(page, { morning: [['dt', 'the early part of the day']] })
  await page.goto('/settings')
  const settings = page.getByRole('region', { name: 'Merriam-Webster' })
  await settings.getByRole('button', { name: '下载词典' }).click()
  await expect(settings.getByText('已下载，可离线查词')).toBeVisible()
  await serveDictionary(page, { morning: [['dt', 'the early part of the day', '早晨']] })
  let unavailable = true
  await page.route('**/api/local-dictionary?**', route => unavailable && route.request().url().endsWith('.gz') ? route.abort() : route.fallback())
  await page.reload()
  await settings.getByRole('button', { name: '更新词典' }).click()
  await expect(settings.getByRole('alert')).toBeVisible()
  await page.goto(`/words/${id}`)
  const target = page.getByRole('button', { name: '查询单词 morning', exact: true })
  await target.click()
  await expect(page.locator('.local-sense')).toHaveText(/the early part of the day/)
  await expect(page.locator('.local-meaning')).toHaveCount(0)
  unavailable = false
  await page.goto('/settings')
  await settings.getByRole('button', { name: '更新词典' }).click()
  await expect(settings.getByText('已下载，可离线查词')).toBeVisible()
  await page.goto(`/words/${id}`)
  await page.route('**/api/local-dictionary?**', route => route.abort())
  await target.click()
  await expect(page.locator('.local-meaning')).toHaveText('早晨')
})

test('detail definitions and examples preserve text, support keyboard lookup, and restore focus without online requests', async ({ page }) => {
  await setup(page)
  const calls: string[] = []
  page.on('request', request => { if (/\/api\/(dictionary|pronunciation|learning-content)/.test(request.url())) calls.push(request.url()) })
  const lookup = page.getByRole('dialog', { name: '查词', exact: true })
  for (const [word, meaning] of [['morning', '早晨'], ['quietly', '安静地']] as const) {
    const target = page.getByRole('button', { name: `查询单词 ${word}`, exact: true })
    await target.focus()
    await target.press('Enter')
    await expect(lookup.locator('.local-entry')).toContainText(meaning)
    await page.keyboard.press('Escape')
    await expect(lookup).toHaveCount(0)
    await expect(target).toBeFocused()
  }
  expect(calls).toEqual([])
  expect(await counts(page)).toEqual({ words: 1, events: 0 })
  await expect(page.locator('.detail-block p[lang="en"]')).toHaveText(definition)
  await expect(page.locator('.example-box p[lang="en"]')).toHaveText(sentence)
  await expect(page.locator('body')).not.toHaveCSS('position', 'fixed')
})

test('collecting a local word reuses the preview and avoids the online dictionary', async ({ page }) => {
  await setup(page)
  let calls = 0
  await page.route('**/api/dictionary?**', route => {
    calls++
    const result = structuredClone(lookupFixture)
    const entry = result.entries[0]!
    entry.lemma = entry.enrichment.lemma = 'morning'
    entry.meaningZh = '早晨'
    return route.fulfill({ json: result })
  })
  await page.getByRole('button', { name: '查询单词 morning', exact: true }).click()
  const lookup = page.getByRole('dialog', { name: '查词', exact: true })
  await expect(lookup.locator('.local-entry')).toContainText('早晨')
  expect(calls).toBe(0)
  await lookup.getByRole('button', { name: '收藏', exact: true }).click()
  const editor = page.getByRole('dialog', { name: '添加单词', exact: true })
  await expect(editor.getByLabel('中文核心释义')).toHaveValue('早晨')
  await expect(editor.getByLabel('简单英文解释')).toHaveValue('the early part of the day')
  expect(calls).toBe(0)
  expect(await counts(page)).toEqual({ words: 1, events: 0 })
  await editor.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(page.locator('.example-box p[lang="en"]')).toHaveText(sentence)
})

test('review definitions and examples allow lookup without exposing masked answers, grading or stacking dialogs', async ({ page }) => {
  await setup(page)
  await page.goto('/study?mode=spelling')
  await page.getByRole('button', { name: '开始练习' }).click()
  const input = page.getByLabel('英文拼写', { exact: true })
  await input.fill('med')
  const hint = page.locator('.spelling-english')
  await expect(hint).toHaveText('To think quietly; to ____, calmly.')
  await expect(hint.getByRole('button', { name: '查询单词 meditate', exact: true })).toHaveCount(0)
  await hint.getByRole('button', { name: '查询单词 quietly', exact: true }).click()
  const lookup = page.getByRole('dialog', { name: '查词', exact: true })
  await expect(lookup.locator('.local-entry')).toContainText('安静地')
  await lookup.getByRole('button', { name: '查询单词 think', exact: true }).click()
  await expect(lookup.locator('.local-entry')).toContainText('思考')
  await expect(page.locator('dialog[open]')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(lookup).toHaveCount(0)
  await expect(input).toHaveValue('med')
  await expect(hint).toBeVisible()
  expect(await counts(page)).toEqual({ words: 1, events: 0 })
  await page.getByRole('button', { name: '想不起来', exact: true }).click()
  await page.locator('.example-box').getByRole('button', { name: '查询单词 meditate', exact: true }).click()
  await expect(lookup.getByRole('link', { name: '查看已收藏', exact: true })).toBeVisible()
  await expect(lookup.locator('.detail-block').getByRole('button', { name: '查询单词 quietly', exact: true })).toBeVisible()
  await lookup.getByRole('button', { name: '查询单词 every', exact: true }).click()
  await expect(lookup.locator('.local-entry')).toContainText('每个')
  await expect(lookup).toHaveCount(1)
  await page.keyboard.press('3')
  expect(await counts(page)).toEqual({ words: 1, events: 0 })
  await page.keyboard.press('Escape')
  await expect(lookup).toHaveCount(0)
  await expect(page.getByText('想不起来，先看答案再巩固。', { exact: true })).toBeVisible()
  await expect(page.locator('body')).not.toHaveCSS('position', 'fixed')
})
