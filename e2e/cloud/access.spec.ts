import { expect, test } from '@playwright/test'
import { addWord, cloudFixture, login } from './fixtures'

test('all study routes require login and do not issue feature requests while logged out', async ({ page }) => {
  const cloud = cloudFixture(); await cloud.install(page)
  let calls = 0
  await page.route('**/api/**', route => { calls++; return route.fallback() })
  for (const path of ['/', '/words', '/words/old-word', '/study?mode=spelling', '/settings']) {
    await page.goto(path)
    await expect(page.getByRole('heading', { name: '登录', exact: true })).toBeVisible()
    await expect(page.getByRole('navigation', { name: '主导航' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '音标帮助' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '添加单词', exact: true })).toHaveCount(0)
  }
  expect(calls).toBe(0)
})

test('login returns to the requested page and accepts only internal return paths', async ({ page }) => {
  const cloud = cloudFixture(); await cloud.install(page)
  await page.goto('/words')
  await page.getByLabel('邮箱', { exact: true }).fill('one@example.com')
  await page.getByLabel('密码', { exact: true }).fill('correct-password')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page).toHaveURL(/\/words$/)
  await expect(page.getByRole('button', { name: '添加单词', exact: true }).first()).toBeVisible()
  await page.goto('/settings'); await page.getByRole('button', { name: '退出登录' }).click()
  await page.goto('/account?next=https%3A%2F%2Funtrusted.example')
  await page.getByLabel('邮箱', { exact: true }).fill('one@example.com')
  await page.getByLabel('密码', { exact: true }).fill('correct-password')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page).toHaveURL(/\/settings#cloud-sync$/)
})

test('logout removes private content in every tab and browser back cannot reopen it', async ({ page, context }) => {
  const cloud = cloudFixture(); await cloud.install(page); await login(page); await addWord(page)
  await page.getByRole('searchbox', { name: '搜索词库' }).fill('meditate')
  const second = await context.newPage(); await cloud.install(second); await second.goto('/words')
  await expect(second.getByRole('heading', { name: 'meditate', exact: true })).toBeVisible()
  await page.goto('/settings'); await page.getByRole('button', { name: '退出登录' }).click()
  for (const tab of [page, second]) {
    await expect(tab.getByRole('heading', { name: '登录', exact: true })).toBeVisible()
    await expect(tab.getByRole('heading', { name: 'meditate', exact: true })).toHaveCount(0)
    await expect(tab.getByRole('navigation', { name: '主导航' })).toHaveCount(0)
  }
  await page.goBack(); await expect(page.getByRole('heading', { name: '登录', exact: true })).toBeVisible()
  await second.close()
  await login(page, 'two@example.com')
  await page.goto('/words')
  await expect(page.getByRole('searchbox', { name: '搜索词库' })).toHaveValue('')
  await expect(page.getByRole('button', { name: '全部单词', exact: true })).toHaveAttribute('aria-pressed', 'true')
  expect(await page.evaluate(() => scrollY)).toBe(0)
})

test('the actual Vite API rejects anonymous requests including capabilities', async ({ request }) => {
  for (const path of ['/api/dictionary?word=meditate', '/api/pronunciation?word=meditate&source=merriam-webster', '/api/audio-download?capabilities=1', '/api/learning-content?capabilities=1']) {
    const response = await request.get(path)
    expect(response.status()).toBe(401)
    expect((await response.json()).code).toBe('auth-required')
  }
  const response = await request.post('/api/learning-content', { data: { lemma: 'meditate', senses: [] } })
  expect(response.status()).toBe(401)
})
