import { expect, test } from './fixtures'
import type { Snapshot } from '../src/domain/models'
import { fullBackupDraft } from '../tests/fixtures/backup'

test('the word editor keeps actions visible while long content scrolls and preserves learning records', async ({ page }, testInfo) => {
  await page.route('**/api/learning-content?capabilities=1', route => route.fulfill({ json: { configured: false, model: 'test', promptVersion: 'test' } }))
  await page.goto('/words')
  await expect(page.getByRole('heading', { name: /^我的词库/ })).toBeVisible()
  const original: Snapshot = await page.evaluate(async draft => {
    const path = '/src/adapters/database.ts'
    const { repository } = await import(/* @vite-ignore */ path)
    await repository.saveWord(draft)
    const card = (await repository.snapshot()).cards.find((value: { cardType: string }) => value.cardType === 'spelling')
    await repository.review({ id: crypto.randomUUID(), cardId: card.id, expectedVersion: card.version, reviewedAt: new Date().toISOString(),
      isCorrect: true, answerText: draft.lemma, rating: 3, responseMs: 800 })
    return repository.snapshot()
  }, fullBackupDraft)
  await page.reload()
  await page.getByRole('link').filter({ has: page.getByRole('heading', { name: /^meditate/ }) }).click()
  await page.getByRole('button', { name: '编辑单词', exact: true }).click()
  const dialog = page.getByRole('dialog'), close = dialog.getByRole('button', { name: '关闭', exact: true }), save = dialog.getByRole('button', { name: '保存修改', exact: true })
  await expect(dialog.getByLabel('英文单词')).toHaveValue('meditate')
  await page.screenshot({ path: testInfo.outputPath('editor.png') })
  await expect(close).toBeInViewport()
  await expect(save).toBeInViewport()
  const fits = () => dialog.evaluate(element => {
    const box = element.getBoundingClientRect()
    return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight && element.scrollWidth <= element.clientWidth
  })
  expect(await fits()).toBe(true)
  const body = dialog.locator('.editor-body')
  expect(await body.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true)
  await dialog.getByLabel('词义 2 例句翻译').fill('仔细考虑这个问题，再作决定。')
  await expect(close).toBeInViewport()
  await expect(save).toBeInViewport()
  if (testInfo.project.name === 'mobile') {
    await page.setViewportSize({ width: 320, height: 568 })
    await expect.poll(fits).toBe(true)
    await expect(close).toBeInViewport()
    await expect(save).toBeInViewport()
  }
  await body.evaluate(element => { element.scrollTop = element.scrollHeight })
  await page.screenshot({ path: testInfo.outputPath('editor-bottom.png') })
  await expect(close).toBeInViewport()
  await expect(save).toBeInViewport()
  await save.click()
  await expect(dialog).toHaveCount(0)
  const restored: Snapshot = await page.evaluate(async () => {
    const path = '/src/adapters/database.ts'
    const { repository } = await import(/* @vite-ignore */ path)
    return repository.snapshot()
  })
  expect(restored.words[0]!.senses![1]!.exampleTranslation).toBe('仔细考虑这个问题，再作决定。')
  expect(restored.words[0]!.phonetic).toBe(original.words[0]!.phonetic)
  expect(restored.cards).toEqual(original.cards)
  expect(restored.events).toEqual(original.events)
})
