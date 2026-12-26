import { existsSync, readFileSync } from 'node:fs'
import { expect, test } from './fixtures'
import { serveDictionary } from './local-dictionary'

test('upgrades a definitions-only pack to bilingual examples for offline use', async ({ page, context }) => {
  await serveDictionary(page, { run: [['pos', 'verb'], ['dt', 'move quickly', '跑步'], ['vi', 'I run.']] })
  await page.goto('/settings')
  const settings = page.getByRole('region', { name: 'Merriam-Webster' })
  await settings.getByRole('button', { name: '下载词典' }).click()
  await expect(settings.getByText('已下载，可离线查词')).toBeVisible()
  await serveDictionary(page, { run: [['pos', 'verb'], ['dt', 'move quickly', '跑步'], ['vi', 'I run.', '我跑步。']] })
  await page.reload()
  await settings.getByRole('button', { name: '更新词典' }).click()
  await expect(settings.getByText('已下载，可离线查词')).toBeVisible()
  await page.goto('/words')
  await page.getByRole('button', { name: '添加单词', exact: true }).first().click()
  const editor = page.getByRole('dialog')
  await expect(editor.getByLabel('英文单词')).toBeVisible()
  await context.setOffline(true)
  await editor.getByLabel('英文单词').fill('run')
  await editor.getByLabel('英文单词').press('Enter')
  await expect(editor.getByLabel('英文例句')).toHaveValue('I run.')
  await expect(editor.getByLabel('例句翻译')).toHaveValue('我跑步。')
})

const directory = '.local-data/merriam-webster'
test('checks, resumes and reads all locally exported MW shards offline', async ({ page }, info) => {
  test.skip(!existsSync(directory + '/manifest.json'), 'Run dictionary:export to verify the complete local pack')
  const manifest = JSON.parse(readFileSync(directory + '/manifest.json', 'utf8'))
  const requests = new Map<string, number>()
  const broken = manifest.shards[1] + '.gz'
  await page.route('**/api/local-dictionary?**', route => {
    expect(route.request().headers().authorization).toMatch(/^Bearer /)
    const file = new URL(route.request().url()).searchParams.get('file')!
    expect(file).toMatch(/^(manifest\.json|[0-9a-f]{64}\.gz)$/)
    const count = (requests.get(file) ?? 0) + 1
    requests.set(file, count)
    const body = file === broken && count === 1 ? Buffer.from('truncated') : readFileSync(directory + '/' + file)
    return route.fulfill({ body })
  })
  await page.goto('/settings')
  const settings = page.getByRole('region', { name: 'Merriam-Webster' })
  await settings.getByRole('button', { name: '下载词典' }).click()
  await expect(settings.getByText('下载未完成')).toBeVisible()
  await page.reload()
  await settings.getByRole('button', { name: '继续下载' }).click()
  await expect(settings.getByText('已下载，可离线查词')).toBeVisible({ timeout: 20000 })
  for (const hash of manifest.shards) expect(requests.get(hash + '.gz')).toBe(hash + '.gz' === broken ? 2 : 1)
  await settings.screenshot({ path: info.outputPath('dictionary-settings.png') })
  await page.goto('/words')
  const id = await page.evaluate(async () => {
    const path = '/src/adapters/database.ts'
    const { repository } = await import(/* @vite-ignore */ path)
    return (await repository.saveWord({ lemma: 'test', meaningZh: '测试', definition: 'test a server',
      exampleText: 'I test every morning.', exampleTranslation: '', phonetic: '', tags: [] })).id
  })
  await page.goto(`/words/${id}`)
  const target = page.getByRole('button', { name: '查询单词 server', exact: true })
  await expect(target).toBeVisible()
  requests.clear()
  await page.context().setOffline(true)
  await target.click()
  const dialog = page.getByRole('dialog', { name: '查词', exact: true })
  await expect(dialog.locator('.local-entry')).toContainText('one that serves food or drink')
  if (manifest.translatedDefinitions >= 204985) {
    const senses = dialog.locator('.local-sense')
    await expect(senses.first().locator('[lang="zh-Hans"]')).toHaveText(/[\u3400-\u9fff]/)
    await expect(senses.filter({ hasText: 'a computer in a network' }).locator('[lang="zh-Hans"]')).toContainText('服务器')
  }
  if (manifest.translatedExamples) {
    await dialog.locator('summary').click()
    await expect(dialog.locator('details .local-example [lang="zh-Hans"]').first()).toHaveText(/[\u3400-\u9fff]/)
    await expect(dialog.locator('details .local-sense [lang="zh-Hans"]').first()).toHaveText(/[\u3400-\u9fff]/)
  }
  await expect(dialog.locator('.local-pronunciation').first()).toContainText('ˈsər-vər')
  await expect(dialog.getByText('Merriam-Webster 美式真人录音')).toBeVisible()
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await dialog.screenshot({ path: info.outputPath('server.png') })
  const results = await page.evaluate(async () => {
    const path = '/src/adapters/local-dictionary.ts'
    const { lookupLocalDictionary } = await import(/* @vite-ignore */ path)
    return Promise.all(['  ＳＥＲＶＥＲ ', 'ceremonies', 'apples', 'absentee ballot', 'ran', 'morning'].map(async word =>
      (await lookupLocalDictionary(word)).map((entry: { headword: string }) => entry.headword)))
  })
  expect(results).toEqual([['server'], ['ceremonies'], ['apple'], ['absentee ballot'], ['ran'], ['morning']])
  expect(requests.size).toBe(0)
})

test('adding a word saves local bilingual senses without waiting for examples or an online dictionary', async ({ page }) => {
  test.skip(!existsSync(directory + '/manifest.json') || !JSON.parse(readFileSync(directory + '/manifest.json', 'utf8')).translatedDefinitions)
  const calls: string[] = []
  await page.route('**/api/local-dictionary?**', route => {
    const file = new URL(route.request().url()).searchParams.get('file')!
    return route.fulfill({ body: readFileSync(directory + '/' + file) })
  })
  await page.route('**/api/learning-content?capabilities=1', route => route.fulfill({ json: { configured: false, model: '', promptVersion: '' } }))
  await page.route('**/api/dictionary?**', route => { calls.push(route.request().url()); return route.abort() })
  await page.goto('/words')
  await page.getByRole('button', { name: '添加单词', exact: true }).first().click()
  const editor = page.getByRole('dialog')
  await editor.getByLabel('英文单词').fill('server')
  await editor.getByLabel('英文单词').press('Enter')
  await expect(editor.getByLabel('中文核心释义')).toHaveValue(/侍者/)
  await expect(editor.getByLabel('词义 6 中文释义')).toHaveValue(/服务器/)
  await editor.getByLabel('主要复习词义').selectOption({ index: 5 })
  await editor.getByRole('button', { name: '添加到词库' }).click()
  await expect(editor).toHaveCount(0)
  await page.reload()
  await expect(page.locator('.word-row').first()).toContainText('服务器')
  expect(calls).toEqual([])
})
