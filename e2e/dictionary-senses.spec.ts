import { expect, test } from './fixtures'
import { handleLookup } from '../server/lookup'

test('all returned senses, including a later noun, remain editable and survive saving and reload', async ({ page }) => {
  const adjectives = Array.from({ length: 14 }, (_, index) => ({
    glosses: [`Adjective meaning ${index + 1}.`],
    translations: [{ lang_code: 'zh', word: `形容词义 ${index + 1}` }],
    examples: [{ type: 'example', text: `This is flat example ${index + 1}.` }],
  }))
  const raw = [
    { word: 'flat', lang_code: 'en', pos: 'adj', senses: adjectives },
    { word: 'flat', lang_code: 'en', pos: 'noun', senses: [{ glosses: ['An apartment.'], translations: [{ lang_code: 'zh', word: '公寓' }], examples: [{ type: 'example', text: 'They live in a flat.' }] }] },
  ].map(entry => JSON.stringify(entry)).join('\n')
  await page.route('**/api/dictionary?**', async route => {
    const response = await handleLookup(new Request(route.request().url()), async input =>
      new URL(String(input)).hostname === 'kaikki.org' ? new Response(raw) : new Response(null, { status: 404 }))
    await route.fulfill({ status: response.status, json: await response.json() })
  })
  await page.route('**/api/learning-content?capabilities=1', route => route.fulfill({ json: { configured: false, model: 'test', promptVersion: 'test' } }))
  await page.route('**/api/pronunciation?**', route => route.fulfill({ json: { choices: [], warnings: [] } }))
  await page.goto('/words')
  await page.getByRole('button', { name: '添加单词', exact: true }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('英文单词').fill('flat')
  await dialog.getByLabel('英文单词').press('Enter')
  await expect(dialog.getByLabel('选择词性 / 词义').getByRole('option')).toHaveCount(15)
  await expect(dialog.getByRole('option', { name: 'noun · An apartment.' })).toHaveCount(1)
  await expect(dialog.getByLabel('词义 15 词性', { exact: true })).toHaveValue('noun')
  await dialog.getByRole('button', { name: '添加另一个词义' }).click()
  await expect(dialog.getByLabel('词义 16 词性', { exact: true })).toBeVisible()
  await dialog.locator('.additional-sense').last().getByRole('button', { name: '移除此词义' }).click()
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  await page.getByRole('link').filter({ has: page.getByRole('heading', { name: /^flat/ }) }).click()
  await expect(page).toHaveURL(/\/words\/[\w-]+$/)
  await page.reload()
  await expect(page.getByRole('region', { name: /^词义 \d+$/ })).toHaveCount(15)
  const noun = page.getByRole('region', { name: '词义 15', exact: true })
  await expect(noun.getByText('noun', { exact: true })).toBeVisible()
  await expect(noun.getByRole('heading', { name: '公寓', exact: true })).toBeVisible()
  await expect(noun.getByText('They live in a flat.', { exact: true })).toBeVisible()
})
