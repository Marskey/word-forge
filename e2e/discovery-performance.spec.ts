import { expect, test } from './fixtures'

test('discovery reuses its validated snapshot when returning from settings', async ({ page }, info) => {
  const requests: string[] = []
  page.on('request', request => {
    if (/\/data\/oxford-5000(?:-examples)?\.json$/.test(request.url())) requests.push(request.url())
  })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '学习概览', exact: true })).toBeVisible()
  const navigation = page.getByRole('navigation', { name: '主导航' })
  const started = Date.now()
  await navigation.getByRole('link', { name: '发现单词', exact: true }).click()
  await expect(page.getByTestId('oxford-sentence')).toBeVisible({ timeout: 15000 })
  const firstCardMs = Date.now() - started
  expect(requests).toHaveLength(2)
  await navigation.getByRole('link', { name: '数据与设置', exact: true }).click()
  const settings = page.getByRole('region', { name: '发现单词', exact: true })
  await settings.getByLabel('CEFR 等级', { exact: true }).selectOption('A1')

  // A return visit must work even if fetching the same public files now fails.
  await page.route('**/data/oxford-5000*.json', route => route.abort())
  const returning = Date.now()
  await settings.getByRole('link', { name: '重新抽取', exact: true }).click()
  await expect(page.getByTestId('oxford-sentence')).toBeVisible()
  expect(requests).toHaveLength(2)
  const metrics = { project: info.project.name, firstCardMs, returnCardMs: Date.now() - returning }
  await info.attach('discovery-loading.json', { body: JSON.stringify(metrics), contentType: 'application/json' })
})
