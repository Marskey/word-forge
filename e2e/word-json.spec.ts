import { expect, test } from './fixtures'
import type { Snapshot } from '../src/domain/models'
import { fullBackupDraft } from '../tests/fixtures/backup'

test('paste AI JSON, review the form and save a word with multiple senses', async ({ page }, testInfo) => {
  await page.goto('/words')
  await page.getByRole('button', { name: '添加单词', exact: true }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'JSON' }).click()
  const input = dialog.getByLabel('单词 JSON')
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('')
  await page.screenshot({ path: testInfo.outputPath('json-add.png') })
  const word = {
    lemma: 'patch', phonetic: 'pætʃ', tags: ['backend', 'work'],
    senses: [
      { partOfSpeech: 'noun', definition: 'A small software update.', meaningZh: '软件补丁',
        exampleText: 'We released a patch.', exampleTranslation: '我们发布了一个补丁。',
        personalExamples: [{ text: 'Test the patch first.', translation: '先测试补丁。' }] },
      { partOfSpeech: 'verb', definition: 'To fix a problem.', meaningZh: '修补', exampleText: 'We patched the server.' },
    ],
  }
  await input.fill('```json\n' + JSON.stringify(word) + '\n```')
  await dialog.getByRole('button', { name: '填入表单' }).click()
  await expect(dialog.getByLabel('英文单词')).toHaveValue('patch')
  await expect(dialog.getByLabel('发音标注')).toHaveValue('pætʃ')
  await expect(dialog.getByLabel('词义 2 词性')).toHaveValue('verb')
  await expect(dialog.getByLabel('自定义例句 1', { exact: true })).toHaveValue('Test the patch first.')
  await expect(dialog.getByRole('textbox', { name: '标签' })).toHaveValue('backend, work')
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).toHaveCount(0)
  await page.reload()
  await page.getByRole('link').filter({ has: page.getByRole('heading', { name: /^patch/ }) }).click()
  await expect(page.getByText('We patched the server.', { exact: true })).toBeVisible()
  await expect(page.getByText('Test the patch first.', { exact: true })).toBeVisible()
})

test('the English prompt uses the typed lemma and supports manual copying', async ({ page }, testInfo) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }))
  await page.goto('/settings')
  await page.getByLabel('界面语言').selectOption('en')
  await page.goto('/words')
  await page.getByRole('button', { name: 'Add word', exact: true }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Enter manually' }).click()
  await dialog.getByLabel('English word').fill('roll back')
  await dialog.getByRole('button', { name: 'JSON' }).click()
  if (testInfo.project.name === 'mobile') await page.setViewportSize({ width: 320, height: 568 })
  await dialog.getByRole('button', { name: 'Copy AI prompt' }).click()
  await expect(dialog.getByLabel('Copy the prompt manually')).toHaveValue(/"lemma": "roll back"/)
  await expect(dialog.getByRole('button', { name: 'Fill form' })).toBeInViewport()
  expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  await dialog.getByLabel('Word JSON').fill('{"tags":false}')
  await dialog.getByRole('button', { name: 'Fill form' }).click()
  await expect(dialog.getByRole('alert')).toHaveText('tags must be an array.')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog.getByLabel('English word')).toHaveValue('roll back')
})

test('partial JSON edits preserve dictionary audio, other senses and learning progress', async ({ page }) => {
  await page.goto('/words')
  const before: Snapshot = await page.evaluate(async draft => {
    const path = '/src/adapters/database.ts'
    const { repository } = await import(/* @vite-ignore */ path)
    await repository.saveWord(draft)
    return repository.snapshot()
  }, fullBackupDraft)
  await page.goto('/words/' + before.words[0]!.id)
  await page.getByRole('button', { name: '编辑单词', exact: true }).click()
  const dialog = page.getByRole('dialog')
  const json = dialog.getByRole('button', { name: 'JSON' })
  await json.click()
  const input = dialog.getByLabel('单词 JSON')
  expect(JSON.parse(await input.inputValue()).senses[1].meaningZh).toBe('仔细考虑')
  await input.fill('{"meaningZh":12}')
  await dialog.getByRole('button', { name: '填入表单' }).click()
  await expect(dialog.getByRole('alert')).toContainText('meaningZh')
  await expect(input).toHaveValue('{"meaningZh":12}')
  await input.press('Escape')
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('冥想')
  await json.click()
  await input.fill('{"meaningZh":"静思"}')
  await dialog.getByRole('button', { name: '填入表单' }).click()
  await dialog.getByRole('button', { name: '保存修改' }).click()
  await expect(dialog).toHaveCount(0)
  const after: Snapshot = await page.evaluate(async () => {
    const path = '/src/adapters/database.ts'
    const { repository } = await import(/* @vite-ignore */ path)
    return repository.snapshot()
  })
  expect(after.words[0]!.meaningZh).toBe('静思')
  expect(after.words[0]!.senses![0]!.sources.meaningZh?.modified).toBe(true)
  expect(after.words[0]!.senses![1]).toEqual(before.words[0]!.senses![1])
  expect(after.words[0]!.enrichment?.pronunciation).toEqual(before.words[0]!.enrichment?.pronunciation)
  expect(after.cards).toEqual(before.cards)
})
