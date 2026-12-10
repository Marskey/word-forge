import { expect, test } from './fixtures'
import type { Page } from '@playwright/test'
import type { WordDraft } from '../src/domain/models'
import { fullBackupDraft } from '../tests/fixtures/backup'

async function openEditor(page: Page, draft: WordDraft) {
  await page.goto('/words')
  const id = await page.evaluate(async draft => {
    const path = '/src/adapters/database.ts'
    const { repository } = await import(/* @vite-ignore */ path)
    return (await repository.saveWord(draft)).id as string
  }, draft)
  await page.goto(`/words/${id}`)
  await page.getByRole('button', { name: '编辑单词', exact: true }).click()
  return page.getByRole('dialog', { name: '编辑单词' })
}

test('personal examples follow their sense through lookup, editing and review', async ({ page }) => {
  // The second saved sense is missing from the refreshed dictionary.
  const first = fullBackupDraft.senses![0]!
  await page.route('**/api/dictionary?**', route => route.fulfill({ json: { entries: [
    { ...first, lemma: fullBackupDraft.lemma, phonetic: '', enrichment: fullBackupDraft.enrichment },
  ], warnings: [] } }))
  await page.route('**/api/learning-content?capabilities=1', route => route.fulfill({ json: { configured: false, model: 'test', promptVersion: 'test' } }))
  const dialog = await openEditor(page, fullBackupDraft)
  const primary = dialog.locator('.editor-sense').first()
  const second = dialog.locator('.editor-sense').nth(1)
  const sentence = 'I meditate before a long shift.'
  const translation = '上长班之前我会冥想。'
  const other = 'We meditate on the decision.'
  await primary.getByRole('button', { name: '添加例句' }).click()
  await expect(primary.getByLabel('自定义例句 1', { exact: true })).toBeFocused()
  await primary.getByLabel('自定义例句 1', { exact: true }).fill(sentence)
  await primary.getByLabel('中文译文（选填）').fill(translation)
  await primary.getByRole('button', { name: '添加例句' }).click()
  await primary.getByLabel('自定义例句 2', { exact: true }).fill('Remove this example.')
  await primary.getByRole('button', { name: '移除自定义例句 2' }).click()
  await second.getByRole('button', { name: '添加例句' }).click()
  await second.getByLabel('自定义例句 1', { exact: true }).fill(other)
  await dialog.getByLabel('主要复习词义').selectOption('consider')
  await dialog.getByRole('button', { name: '重新查词', exact: true }).click()
  await expect(primary.getByLabel('自定义例句 1', { exact: true })).toHaveValue(other)
  await expect(second.getByLabel('自定义例句 1', { exact: true })).toHaveValue(sentence)
  await dialog.getByRole('button', { name: '保存修改' }).click()
  await expect(dialog).toHaveCount(0)
  await page.reload()
  const originalSense = page.getByRole('region', { name: '词义 2', exact: true })
  const example = originalSense.locator('.example-box').filter({ hasText: sentence })
  await expect(originalSense.getByText('I meditate every morning.', { exact: true })).toBeVisible()
  await expect(example.getByRole('button', { name: '朗读英文例句' })).toBeVisible()
  await example.getByRole('button', { name: '查看例句翻译' }).click()
  await expect(example.getByText(translation, { exact: true })).toBeVisible()
  await expect(originalSense.getByRole('button', { name: '查看例句翻译' })).toHaveCount(1)
  await page.getByRole('button', { name: '编辑单词', exact: true }).click()
  await primary.getByLabel('自定义例句 1', { exact: true }).fill('Unsaved edit.')
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(page.getByText(other, { exact: true })).toBeVisible()
  await page.goto('/study?start=recognition')
  await expect(page.getByText(sentence, { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '显示答案' }).click()
  await expect(page.getByText(sentence, { exact: true })).toBeVisible()
  await expect(page.getByText(other, { exact: true })).toBeVisible()
  await expect(page.getByText('Remove this example.', { exact: true })).toHaveCount(0)
})

test('a personal sentence alone fills the example for a legacy word', async ({ page }) => {
  const dialog = await openEditor(page, { lemma: 'defer', meaningZh: '推迟', definition: 'To postpone.',
    exampleText: '', exampleTranslation: '', phonetic: '', tags: [] })
  await dialog.getByRole('button', { name: '添加例句' }).click()
  await dialog.getByLabel('自定义例句 1', { exact: true }).fill('We can defer the update.')
  await dialog.getByRole('button', { name: '保存修改' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText('We can defer the update.', { exact: true })).toBeVisible()
  await expect(page.getByText(/学习内容待补全/)).toHaveCount(0)
})
