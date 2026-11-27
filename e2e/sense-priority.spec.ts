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

test('choosing a specialist sense makes it the first editor and review sense', async ({ page }) => {
  await page.route('**/api/learning-content', route => route.fulfill({ json: { senses, model: 'priority-e2e', promptVersion: 'priority-v1' } }))
  const dialog = await setup(page)
  await expect(dialog.getByRole('status')).toContainText('已评估 3 个词义')
  await dialog.getByLabel('主要复习词义').selectOption('tray')
  await expect(dialog.locator('.editor-sense').first().getByRole('heading')).toHaveText('词义 1')
  await expect(dialog.locator('.editor-sense').first().getByLabel('中文核心释义')).toHaveValue('育苗浅盘')
  await dialog.locator('.editor-sense').first().screenshot({ path: test.info().outputPath('chosen-primary-sense.png') })
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  await page.reload()
  await expect(page.locator('.word-row').first()).toContainText('育苗浅盘')
  await page.locator('.word-row').first().click()
  await expect(page.locator('.sense-content').first().getByRole('heading')).toHaveText('育苗浅盘')
  await page.goto('/study?mode=spelling')
  await page.getByRole('button', { name: '开始练习' }).click()
  await expect(page.locator('.spelling-hint').first().getByRole('heading')).toHaveText('育苗浅盘')
  await page.goto('/study?mode=recognition')
  await page.getByRole('button', { name: '开始练习' }).click()
  await page.getByRole('button', { name: '显示答案', exact: true }).click()
  await expect(page.locator('.sense-content').first().getByRole('heading')).toHaveText('育苗浅盘')
})

test('manual selection survives an in-flight AI assessment and a dictionary refresh', async ({ page }) => {
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  let pending = false
  await page.route('**/api/learning-content', async route => {
    pending = true
    await gate
    await route.fulfill({ json: { senses, model: 'priority-e2e', promptVersion: 'priority-v1' } })
  })
  const dialog = await setup(page)
  await expect.poll(() => pending).toBe(true)
  await dialog.getByLabel('主要复习词义').selectOption('dull')
  release()
  await expect(dialog.getByRole('status')).toContainText('已评估 3 个词义')
  await expect(dialog.getByLabel('主要复习词义')).toHaveValue('dull')
  await expect(dialog.locator('.editor-sense').first().getByLabel('中文核心释义')).toHaveValue('乏味的')
  await dialog.getByLabel('中文核心释义').fill('乏味的（我的释义）')
  await dialog.getByLabel('主要复习词义').selectOption('tray')
  await dialog.getByLabel('主要复习词义').selectOption('dull')
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('乏味的（我的释义）')
  await dialog.getByRole('button', { name: '重新查词', exact: true }).click()
  await expect(dialog.getByRole('button', { name: '添加到词库' })).toBeEnabled()
  await expect(dialog.getByLabel('主要复习词义')).toHaveValue('dull')
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('乏味的（我的释义）')
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  await page.reload()
  await expect(page.locator('.word-row').first()).toContainText('乏味的（我的释义）')
})

test('AI promotes the preferred phrase sense into the main fields and saved library summary', async ({ page }) => {
  const meanings = phraseSenses
  await page.route('**/api/learning-content', route => route.fulfill({ json: { senses: meanings, model: 'priority-e2e', promptVersion: 'priority-v1' } }))
  const dialog = await setup(page, true, meanings, 'as if')
  await expect(dialog.getByRole('status')).toContainText('已评估 2 个词义')
  await expect(dialog.getByLabel('词性（Part of Speech）')).toHaveValue('conj')
  await expect(dialog.getByLabel('中文核心释义')).toBeVisible()
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('好像；仿佛')
  await expect(dialog.getByLabel('简单英文解释')).toHaveValue(meanings[1]!.definition)
  await expect(dialog.getByLabel(/^英文例句/)).toHaveValue(meanings[1]!.exampleText)
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  const saved = await page.evaluate(async () => {
    const path = '/src/adapters/database.ts'
    const { repository } = await import(/* @vite-ignore */ path)
    return (await repository.snapshot()).words.find((word: { lemma: string }) => word.lemma === 'as if')
  })
  expect(saved).toMatchObject({ partOfSpeech: 'conj', meaningZh: meanings[1]!.meaningZh, definition: meanings[1]!.definition,
    exampleText: meanings[1]!.exampleText, exampleTranslation: meanings[1]!.exampleTranslation })
  expect(saved.senses.map((sense: { id: string }) => sense.id)).toEqual(['comparison', 'dismissal'])
  expect(saved.enrichment.sources.definition.url).toContain('#comparison')
  await page.reload()
  const row = page.getByRole('link').filter({ has: page.getByRole('heading', { name: /^as if/ }) })
  await expect(row).toContainText('好像；仿佛')
  await row.click()
  await page.getByRole('button', { name: '编辑单词', exact: true }).click()
  await expect(dialog.getByLabel('词性（Part of Speech）')).toHaveValue('conj')
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('好像；仿佛')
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
  await expect(page.locator('.recent-word')).toContainText('好像；仿佛')
  await page.goto('/words')
  const row = page.getByRole('link').filter({ has: page.getByRole('heading', { name: /^as if/ }) })
  await expect(row).toContainText('好像；仿佛')
  await row.click()
  await page.getByRole('button', { name: '编辑单词', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel('词性（Part of Speech）')).toHaveValue('conj')
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('好像；仿佛')
  await expect(dialog.getByLabel('主要复习词义').getByRole('option')).toHaveCount(2)
  await dialog.getByLabel('主要复习词义').selectOption('dismissal')
  await expect(dialog.locator('.editor-sense').first().getByLabel('中文核心释义')).toHaveValue('才怪；怎么可能')
  await dialog.getByRole('button', { name: '保存修改', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  const after = await page.evaluate(async () => {
    const path = '/src/adapters/database.ts'
    const { repository } = await import(/* @vite-ignore */ path)
    return repository.snapshot()
  })
  expect(after.cards).toEqual(before.cards)
  expect(after.events).toEqual(before.events)
  expect(after.words[0]).toMatchObject({ id: before.words[0].id, partOfSpeech: 'intj', meaningZh: '才怪；怎么可能' })
  expect(after.words[0].senses.map((sense: { id: string }) => sense.id)).toEqual(['dismissal', 'comparison'])
  expect(after.words[0].senses[0].isPrimary).toBe(true)
  await page.reload()
  await page.getByRole('button', { name: '编辑单词', exact: true }).click()
  await expect(dialog.getByLabel('主要复习词义')).toHaveValue('dismissal')
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('才怪；怎么可能')
})

test('AI assesses complete senses in one request; collapsed senses survive saving, reload and spelling practice', async ({ page }) => {
  let requests = 0
  await page.route('**/api/learning-content', route => {
    requests++
    const body = route.request().postDataJSON()
    expect(body.senses.map((sense: { id: string }) => sense.id)).toEqual(senses.map(sense => sense.id))
    return route.fulfill({ json: { senses, model: 'priority-e2e', promptVersion: 'priority-v1' } })
  })
  const dialog = await setup(page)
  await expect(dialog.getByRole('status')).toHaveText('已评估 3 个词义的学习优先级，请核对内容并添加到词库。')
  await expect(dialog.getByLabel('中文核心释义')).toBeVisible()
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('公寓')
  await expect(dialog.getByLabel('词义 2 中文释义')).not.toBeVisible()
  await expect(dialog.getByLabel('词义 3 中文释义')).not.toBeVisible()
  await expect(dialog.locator('.other-senses')).not.toHaveAttribute('open')
  await expect(dialog.locator('.ai-completion button')).toBeDisabled()
  await page.screenshot({ path: test.info().outputPath('priority-editor.png') })
  await dialog.getByLabel('主要复习词义').selectOption('dull')
  await expect(dialog.getByLabel('中文核心释义')).toBeVisible()
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('乏味的')
  await dialog.getByLabel('主要复习词义').selectOption('tray')
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('育苗浅盘')
  await dialog.getByLabel('主要复习词义').selectOption('home')
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  await page.getByRole('link').filter({ has: page.getByRole('heading', { name: /^flat/ }) }).click()
  await expect(page).toHaveURL(/\/words\/[\w-]+$/)
  await page.reload()
  await expect(page.getByRole('heading', { name: '公寓', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: '育苗浅盘', exact: true })).not.toBeVisible()
  await expect(page.getByRole('heading', { name: '乏味的', exact: true })).not.toBeVisible()
  await page.getByText('其他词义（2）', { exact: true }).click()
  await expect(page.getByRole('heading', { name: '育苗浅盘', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: '乏味的', exact: true })).toBeVisible()

  await page.getByRole('button', { name: '编辑单词', exact: true }).click()
  await dialog.getByText('其他词义（2）', { exact: true }).click()
  const definition = dialog.getByLabel('简单英文解释')
  await definition.focus()
  await definition.press('End')
  await definition.pressSequentially(' Changed meaning.')
  await expect(definition).toHaveValue(senses[1]!.definition + ' Changed meaning.')
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()

  await page.goto('/study?mode=spelling')
  await page.getByRole('button', { name: '开始练习' }).click()
  await expect(page.getByRole('heading', { name: '公寓', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: '育苗浅盘', exact: true })).not.toBeVisible()
  await page.getByText('其他词义（2）', { exact: true }).click()
  await expect(page.getByRole('heading', { name: '育苗浅盘', exact: true })).toBeVisible()
  expect(await page.locator('.review-card').innerText()).not.toMatch(/flat/i)
  expect(requests).toBe(1)
})

test('saved words with complete text can request priority assessment, and failures keep all meanings readable', async ({ page }) => {
  const dialog = await setup(page, false)
  await expect(dialog.getByLabel('词义 2 中文释义')).toHaveValue('公寓')
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  await page.getByRole('link').filter({ has: page.getByRole('heading', { name: /^flat/ }) }).click()
  await expect(page).toHaveURL(/\/words\/[\w-]+$/)
  await page.getByRole('button', { name: '编辑单词', exact: true }).click()
  let fail = true
  await page.route('**/api/learning-content', route => fail
    ? route.fulfill({ status: 502, json: { error: 'DeepSeek 暂不可用' } })
    : route.fulfill({ json: { senses, model: 'priority-e2e', promptVersion: 'priority-v1' } }))
  await page.route('**/api/learning-content?capabilities=1', route => route.fulfill({ json: { configured: true, model: 'priority-e2e', promptVersion: 'priority-v1' } }))
  // Reopen to load the newly configured capability instead of a cached value.
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  await page.getByRole('button', { name: '编辑单词', exact: true }).click()
  await dialog.getByRole('button', { name: 'DeepSeek 评估学习优先级' }).click()
  await expect(dialog.getByRole('alert')).toHaveText('DeepSeek 暂不可用')
  await expect(dialog.getByLabel('中文核心释义')).toBeVisible()
  await expect(dialog.getByLabel('词义 2 中文释义')).toBeVisible()
  await expect(dialog.getByLabel('词义 3 中文释义')).toBeVisible()
  fail = false
  await dialog.getByRole('button', { name: 'DeepSeek 评估学习优先级' }).click()
  await expect(dialog.getByText('其他词义（2）', { exact: true })).toBeVisible()
  await expect(dialog.getByLabel('中文核心释义')).toBeVisible()
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('公寓')
  await dialog.getByRole('button', { name: '保存修改', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: '公寓', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: '育苗浅盘', exact: true })).not.toBeVisible()
})
