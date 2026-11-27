import { expect, test } from './fixtures'

test('startup is visible before JavaScript and the home page defers its dialogs', async ({ page }) => {
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route('**/src/main.ts', async route => { await gate; await route.continue() })
  const dialogs: string[] = []
  page.on('request', request => {
    if (/\/components\/(WordEditor|WordLookupDialog)\.vue(?:\?|$)/.test(request.url())) dialogs.push(request.url())
  })
  try {
    await page.goto('/', { waitUntil: 'commit' })
    await expect(page.getByRole('status')).toHaveText('正在打开 WordForge…')
    await expect(page.getByRole('status')).toBeVisible()
  } finally { release() }
  await expect(page.getByRole('heading', { name: '学习概览', exact: true })).toBeVisible()
  expect(dialogs).toEqual([])
  await page.getByRole('button', { name: '添加第一个单词' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
})
