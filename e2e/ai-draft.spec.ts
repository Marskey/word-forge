import { expect, test } from './fixtures'
import { handleAiDraft } from '../server/ai-draft'

test('a copied link accepts one external submission while preserving manual changes', async ({ page }, testInfo) => {
  const env = { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test', localDrafts: new Map() }
  const handle = (request: Request) => handleAiDraft(request, env, async () => Response.json({
    id: 'owner', email: 'owner@example.com', role: 'authenticated', email_confirmed_at: '2026-12-01',
  }))
  await page.route('**/api/ai-draft*', async route => {
    const req = route.request()
    const response = await handle(new Request(req.url(), { method: req.method(), headers: req.headers(), body: req.postData() }))
    await route.fulfill({ status: response.status, body: await response.text(), contentType: 'application/json' })
  })
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: (value: string) => sessionStorage.setItem('copied', value) },
  }))
  await page.goto('/words')
  await page.getByRole('button', { name: '添加单词', exact: true }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: '手动填写' }).click()
  await dialog.getByLabel('英文单词').fill('patch')
  const copy = dialog.getByRole('button', { name: '复制 AI 接口地址' })
  await copy.click()
  await expect(dialog.getByText(/等待 AI 提交/)).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('ai-draft.png') })
  const link = await page.evaluate(() => sessionStorage.getItem('copied')!)
  expect(link).toMatch(/^http:\/\/127\.0\.0\.1:4173\/api\/ai-draft\?token=[0-9a-f-]{36}$/)
  expect(await (await handle(new Request(link))).json()).toMatchObject({ lemma: 'patch' })
  await dialog.getByLabel('中文核心释义').fill('我的补丁')
  const post = (lemma: string) => handle(new Request(link, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lemma, meaningZh: '补丁', definition: 'A small software update.', exampleText: 'Test the patch.' }) }))
  expect((await post('edit')).status).toBe(410)
  expect((await post('patch')).status).toBe(200)
  expect((await post('patch')).status).toBe(410)
  await expect(dialog.getByLabel('简单英文解释')).toHaveValue('A small software update.')
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('我的补丁')
  await expect(dialog.getByRole('button', { name: '撤销链接' })).toHaveCount(0)
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).toHaveCount(0)
  await page.getByRole('link').filter({ has: page.getByRole('heading', { name: /^patch/ }) }).click()
  await page.getByRole('button', { name: '编辑单词', exact: true }).click()
  await copy.click()
  await expect(dialog.getByText(/等待 AI 提交/)).toBeVisible()
  const second = await page.evaluate(() => sessionStorage.getItem('copied')!)
  await dialog.getByRole('button', { name: '撤销链接' }).click()
  await expect.poll(async () => (await handle(new Request(second))).status).toBe(410)
})
