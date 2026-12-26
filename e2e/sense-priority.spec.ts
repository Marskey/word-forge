import { expect, test } from './fixtures'
import type { Page } from '@playwright/test'

const senses = [
  { id: 'tray', partOfSpeech: 'noun', definition: 'A shallow tray for young plants.', meaningZh: '育苗浅盘', exampleText: 'Put the plants in a flat.', exampleTranslation: '把植物放进育苗盘。', priority: 'specialized' },
  { id: 'home', partOfSpeech: 'noun', definition: 'An apartment.', meaningZh: '公寓', exampleText: 'She rents a flat.', exampleTranslation: '她租了一套公寓。', priority: 'core' },
  { id: 'dull', partOfSpeech: 'adjective', definition: 'Lacking interest or energy.', meaningZh: '乏味的', exampleText: 'The ending felt flat.', exampleTranslation: '结尾显得乏味。', priority: 'useful' },
]
const phraseSenses = [
  { id: 'dismissal', partOfSpeech: 'intj', definition: 'Used to express disbelief.', meaningZh: '才怪；怎么可能', exampleText: 'As if!', exampleTranslation: '怎么可能！', priority: 'useful' },
  { id: 'comparison', partOfSpeech: 'conj', definition: 'As though; in a manner suggesting.', meaningZh: '好像；仿佛', exampleText: 'He acts as if he knows everything.', exampleTranslation: '他表现得仿佛什么都知道。', priority: 'core' },
]
async function setup(page: Page, automatic = true, entries = senses, lemma = 'flat') {
  await page.route('**/api/pronunciation?**', route => route.fulfill({ json: { choices: [], warnings: [] } }))
  await page.route('**/api/learning-content?capabilities=1', route => route.fulfill({ json: { configured: automatic, model: 'priority-e2e', promptVersion: 'priority-v1' } }))
  await page.route('**/api/dictionary?**', route => route.fulfill({ json: { entries: entries.map(sense => ({ ...sense, lemma, phonetic: '',
    enrichment: { lemma, entryId: sense.id, sources: { definition: { name: 'Wiktionary', url: `https://en.wiktionary.org/wiki/${encodeURIComponent(lemma)}#${sense.id}` } } } })), warnings: [] } }))
  await page.goto('/words')
  await page.getByRole('button', { name: '添加单词', exact: true }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('英文单词').fill(lemma)
  return dialog
}

test('choosing a primary sense makes it the first editor and review sense', async ({ page }) => {
  await page.route('**/api/learning-content', route => route.fulfill({ json: { senses, model: 'priority-e2e', promptVersion: 'priority-v1' } }))
  const dialog = await setup(page)
  await expect(dialog.locator('.editor-sense')).toHaveCount(3)
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('育苗浅盘')
  await expect(dialog.locator('.other-senses')).toHaveCount(0)
  await dialog.getByLabel('主要复习词义').selectOption('home')
  await expect(dialog.locator('.editor-sense').first().getByRole('heading')).toHaveText('词义 1')
  await expect(dialog.locator('.editor-sense').first().getByLabel('中文核心释义')).toHaveValue('公寓')
  await dialog.locator('.editor-sense').first().screenshot({ path: test.info().outputPath('chosen-primary-sense.png') })
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  await page.reload()
  await expect(page.locator('.word-row').first()).toContainText('公寓')
  await page.locator('.word-row').first().click()
  await expect(page.locator('.sense-content').first().getByRole('heading')).toHaveText('公寓')
  await page.goto('/study?mode=spelling')
  await page.getByRole('button', { name: '开始练习' }).click()
  await expect(page.locator('.spelling-hint').first().getByRole('heading')).toHaveText('公寓')
  await page.goto('/study?mode=recognition')
  await page.getByRole('button', { name: '开始练习' }).click()
  await page.getByRole('button', { name: '显示答案', exact: true }).click()
  await expect(page.locator('.sense-content').first().getByRole('heading')).toHaveText('公寓')
})

test('saved words allow changing the primary sense without a lookup or resetting progress', async ({ page }) => {
  await page.route('**/api/learning-content?capabilities=1', route => route.fulfill({ json: { configured: false } }))
  await page.goto('/words')
  const before = await page.evaluate(async meanings => {
    const path = '/src/adapters/database.ts'
    const { repository } = await import(/* @vite-ignore */ path)
    const senses = meanings.map(sense => ({ ...sense, sources: {}, learningPriority: { level: sense.priority,
      definition: sense.definition, partOfSpeech: sense.partOfSpeech,
      source: { name: 'DeepSeek AI 生成', url: 'https://www.deepseek.com/' } } }))
    await repository.saveWord({ ...senses[0], lemma: 'as if', phonetic: '', tags: [], senses })
    const card = (await repository.snapshot()).cards.find((card: { cardType: string }) => card.cardType === 'spelling')
    await repository.review({ id: crypto.randomUUID(), cardId: card.id, expectedVersion: 0, rating: 3, isCorrect: true,
      answerText: 'as if', responseMs: 100, reviewedAt: new Date().toISOString() })
    return repository.snapshot()
  }, phraseSenses)
  expect(before.words[0].partOfSpeech).toBe('intj') // The old persisted shape.
  await page.goto('/')
  await expect(page.locator('.recent-word')).toContainText('才怪；怎么可能')
  await page.goto('/words')
  const row = page.getByRole('link').filter({ has: page.getByRole('heading', { name: /^as if/ }) })
  await expect(row).toContainText('才怪；怎么可能')
  await row.click()
  await page.getByRole('button', { name: '编辑单词', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel('词性（Part of Speech）')).toHaveValue('intj')
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('才怪；怎么可能')
  await expect(dialog.getByLabel('主要复习词义').getByRole('option')).toHaveCount(2)
  await dialog.getByLabel('主要复习词义').selectOption('comparison')
  await expect(dialog.locator('.editor-sense').first().getByLabel('中文核心释义')).toHaveValue('好像；仿佛')
  await dialog.getByRole('button', { name: '保存修改', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  const after = await page.evaluate(async () => {
    const path = '/src/adapters/database.ts'
    const { repository } = await import(/* @vite-ignore */ path)
    return repository.snapshot()
  })
  expect(after.cards).toEqual(before.cards)
  expect(after.events).toEqual(before.events)
  expect(after.words[0]).toMatchObject({ id: before.words[0].id, partOfSpeech: 'conj', meaningZh: '好像；仿佛' })
  expect(after.words[0].senses.map((sense: { id: string }) => sense.id)).toEqual(['comparison', 'dismissal'])
  expect(after.words[0].senses[0].isPrimary).toBe(true)
  await page.reload()
  await page.getByRole('button', { name: '编辑单词', exact: true }).click()
  await expect(dialog.getByLabel('主要复习词义')).toHaveValue('comparison')
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('好像；仿佛')
})
