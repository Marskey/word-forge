import { expect, test, installStudyFixture } from './fixtures'
import type { Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { lookupFixture } from '../tests/fixtures/dictionary'
import { audioCredit } from '../tests/fixtures/audio'
import { fullBackupDraft, mwAudioCredit, mwPronunciation } from '../tests/fixtures/backup'

const csv = 'word,meaningZh,definition,exampleText\r\nmeditate,冥想,to think quietly,I meditate every morning.\r\ngrow,成长,to become larger,Plants grow.\r\n MEDITATE ,重复词条,,\r\n'
function file(name: string, text: string) { return { name, mimeType: 'application/octet-stream', buffer: Buffer.from(text) } }
async function mocks(page: Page) {
  await page.route('**/api/learning-content?**', route => route.fulfill({ json: { configured: false, model: 'test', promptVersion: 'test' } }))
  await page.route('**/api/dictionary?**', route => route.fulfill({ json: lookupFixture }))
  await page.route('**/api/audio-download?**', route => {
    if (new URL(route.request().url()).searchParams.has('capabilities')) return route.fulfill({ json: { merriamWebster: false } })
    return route.fulfill({ headers: { 'Content-Type': 'audio/mpeg', 'X-WordForge-Audio-Credit': encodeURIComponent(JSON.stringify(audioCredit)) },
      body: readFileSync(new URL('../tests/fixtures/audio-tone.mp3', import.meta.url)) })
  })
}
test.beforeEach(async ({ page }) => { await mocks(page) })

test('previews CSV, cancels without writing, imports and safely skips duplicates', async ({ page }) => {
  await page.goto('/words')
  await page.getByRole('link', { name: '批量导入' }).click()
  await expect(page).toHaveURL(/\/settings#import-data$/)
  await page.getByLabel('导入文件', { exact: true }).setInputFiles(file('words.csv', csv))
  await expect(page.getByRole('region', { name: 'words.csv' })).toBeVisible()
  await expect(page.getByRole('table').getByRole('row')).toHaveCount(3)
  await page.getByRole('button', { name: '取消', exact: true }).click()
  await page.goto('/words')
  await expect(page.getByRole('heading', { name: /^meditate/ })).toHaveCount(0)
  await page.getByRole('link', { name: '批量导入' }).click()
  await page.getByLabel('导入文件', { exact: true }).setInputFiles(file('words.csv', csv))
  await page.getByRole('button', { name: '确认导入', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: '已导入 2 个单词' })).toContainText('跳过 1 个重复单词')
  await page.getByLabel('导入文件', { exact: true }).setInputFiles(file('words.csv', csv))
  await expect(page.getByRole('table').getByText('保留已有')).toHaveCount(2)
  await page.getByRole('button', { name: '确认导入', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: '已导入 0 个单词' })).toContainText('跳过 3 个重复单词')
  await page.reload()
  await page.goto('/words')
  await expect(page.getByRole('heading', { name: /^meditate/ })).toBeVisible()
  await expect(page.getByRole('heading', { name: /^grow/ })).toBeVisible()
})

test('imports TXT words as pending content and rejects a broken file without changing the library', async ({ page }) => {
  await page.goto('/settings')
  await page.getByLabel('导入文件', { exact: true }).setInputFiles(file('words.txt', 'meditate\ngrow'))
  await expect(page.getByText('2 个单词缺少释义，补全前暂不参加词义与拼写练习。')).toBeVisible()
  await page.getByRole('button', { name: '确认导入' }).click()
  await expect(page.getByRole('status').filter({ hasText: '已导入 2 个单词' })).toBeVisible()
  await page.getByLabel('导入文件', { exact: true }).setInputFiles(file('broken.json', '{broken'))
  await expect(page.getByRole('region', { name: '导入与备份' }).getByRole('alert')).toContainText('JSON 文件无法读取')
  await expect(page.getByRole('button', { name: '确认导入' })).toHaveCount(0)
  await page.goto('/study?mode=spelling')
  await expect(page.getByRole('button', { name: '当前没有到期卡片' })).toBeDisabled()
  await page.goto('/words')
  await expect(page.getByRole('heading', { name: /^meditate/ })).toBeVisible()
  await expect(page.getByRole('heading', { name: /^grow/ })).toBeVisible()
})

test('migrates a downloaded recording and study progress through a JSON file into a fresh browser', async ({ page, browser }) => {
  await page.goto('/words')
  await page.getByRole('button', { name: '添加单词', exact: true }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('英文单词').fill('meditate')
  await expect(dialog.getByLabel('英文例句')).toHaveValue('I meditate every morning.')
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  await page.getByRole('link').filter({ has: page.getByRole('heading', { name: /^meditate/ }) }).click()
  await page.getByRole('button', { name: '下载录音，离线播放' }).click()
  await expect(page.getByText(/录音已下载/)).toBeVisible()
  await page.goto('/study?mode=spelling')
  await page.getByRole('button', { name: '开始练习' }).click()
  await page.getByLabel('英文拼写', { exact: true }).fill('meditate')
  await page.getByRole('button', { name: '检查拼写' }).click()
  await page.getByRole('button', { name: /Good/ }).click()
  await expect(page.getByText('已保存 1 次复习')).toBeVisible()
  await page.goto('/settings')
  const downloading = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 JSON 备份' }).click()
  const download = await downloading
  const stream = await download.createReadStream()
  const chunks: Buffer[] = []
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk))
  const backup = Buffer.concat(chunks)
  expect(JSON.parse(backup.toString()).audio).toHaveLength(1)

  const context = await browser.newContext({ baseURL: 'http://127.0.0.1:4173', viewport: page.viewportSize()! })
  try {
    await installStudyFixture(context)
    const target = await context.newPage()
    await mocks(target)
    await target.goto('/settings')
    await target.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: backup })
    await target.getByRole('button', { name: '确认导入' }).click()
    await expect(target.getByRole('status').filter({ hasText: '已导入' })).toContainText('1 条复习记录、1 份录音')
    await target.reload()
    await target.goto('/words')
    await target.getByRole('link').filter({ has: target.getByRole('heading', { name: /^meditate/ }) }).click()
    await expect(target.getByText(/录音已下载/)).toBeVisible()
    await expect(target.getByRole('article').filter({ has: target.getByRole('heading', { name: '拼写训练' }) }).getByText('1 次')).toBeVisible()
    await context.setOffline(true)
    await target.getByRole('button', { name: '播放发音', exact: true }).click()
    await expect(target.getByText(/Wiktionary 美式真人录音 · 本地离线/)).toBeVisible()
    await expect(target.getByRole('button', { name: '播放发音', exact: true })).toBeEnabled()
    await expect(target.getByRole('alert')).toHaveCount(0)
  } finally { await context.close() }
})

for (const includeAudio of [false, true]) test(`restores complete MW and AI content in a fresh browser (include audio: ${includeAudio})`, async ({ page, browser }) => {
  await page.goto('/settings')
  await expect(page.getByRole('button', { name: '导出 JSON 备份' })).toBeVisible()
  const original = await page.evaluate(async ({ draft, credit, url, bytes }) => {
    const databasePath = '/src/adapters/database.ts', audioPath = '/src/adapters/audio-cache.ts'
    const { repository } = await import(/* @vite-ignore */ databasePath)
    const { audioCacheRepository } = await import(/* @vite-ignore */ audioPath)
    await repository.saveWord(draft)
    const card = (await repository.snapshot()).cards.find((card: { cardType: string }) => card.cardType === 'spelling')
    await repository.review({ id: crypto.randomUUID(), cardId: card.id, expectedVersion: card.version, reviewedAt: new Date().toISOString(),
      isCorrect: true, answerText: 'meditate', rating: 3, responseMs: 600 })
    await audioCacheRepository.put({ url, source: 'merriam-webster', credit, bytes: bytes.length, savedAt: new Date().toISOString(), data: new Uint8Array(bytes).buffer })
    return repository.snapshot()
  }, { draft: fullBackupDraft, credit: mwAudioCredit, url: mwPronunciation.recordingUrl!, bytes: Array.from(readFileSync(new URL('../tests/fixtures/audio-tone.mp3', import.meta.url))) })
  await page.getByLabel('包含已下载的录音', { exact: true }).setChecked(includeAudio)
  const downloading = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 JSON 备份' }).click()
  const stream = await (await downloading).createReadStream(), chunks: Buffer[] = []
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk))
  const backup = Buffer.concat(chunks), exported = JSON.parse(backup.toString())
  expect(exported.words).toEqual(original.words)
  expect(exported.cards).toEqual(original.cards)
  expect(exported.events).toEqual(original.events)
  expect(exported.audio?.length ?? 0).toBe(includeAudio ? 1 : 0)

  const context = await browser.newContext({ baseURL: 'http://127.0.0.1:4173', viewport: page.viewportSize()! })
  try {
    await installStudyFixture(context)
    const target = await context.newPage(), lookups: string[] = []
    await mocks(target)
    target.on('request', request => { if (/\/api\/(?:dictionary|pronunciation)\?/.test(request.url()) || request.url().includes('/api/learning-content') && request.method() === 'POST') lookups.push(request.url()) })
    await target.goto('/settings')
    await target.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'complete.json', mimeType: 'application/json', buffer: backup })
    await target.getByRole('button', { name: '确认导入' }).click()
    await expect(target.getByRole('status').filter({ hasText: '已导入' })).toContainText(`1 个单词、1 条复习记录、${includeAudio ? 1 : 0} 份录音`)
    await target.reload()
    const restored = await target.evaluate(async () => {
      const databasePath = '/src/adapters/database.ts', audioPath = '/src/adapters/audio-cache.ts'
      const { repository } = await import(/* @vite-ignore */ databasePath)
      const { audioCacheRepository } = await import(/* @vite-ignore */ audioPath)
      return { ...await repository.snapshot(), audio: await audioCacheRepository.list() }
    })
    expect(restored.words[0]).toEqual({ ...original.words[0], id: restored.words[0].id })
    expect(restored.cards).toHaveLength(3)
    expect(restored.events).toHaveLength(1)
    expect(restored.audio).toHaveLength(includeAudio ? 1 : 0)
    await target.goto('/words')
    await target.getByRole('link').filter({ has: target.getByRole('heading', { name: /^meditate/ }) }).click()
    await expect(target.getByText(mwPronunciation.transcription, { exact: false }).first()).toBeVisible()
    expect(lookups).toEqual([])
  } finally { await context.close() }
})

test('all pages and the import preview fit the viewport', async ({ page }, testInfo) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/settings')
  await page.getByLabel('导入文件', { exact: true }).setInputFiles(file('words.csv', csv))
  await expect(page.getByRole('region', { name: 'words.csv' })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('import-preview.png'), fullPage: true })
  const overflow = await page.evaluate(() => Array.from(document.querySelectorAll('body *')).filter(element => element.getBoundingClientRect().right > innerWidth + 1).map(element => ({ tag: element.tagName, className: element.className, right: element.getBoundingClientRect().right, width: innerWidth })))
  expect(overflow).toEqual([])
  await page.getByRole('button', { name: '确认导入' }).click()
  await expect(page.getByRole('status').filter({ hasText: '已导入 2 个单词' })).toBeVisible()
  for (const [name, path] of [['settings', '/settings'], ['home', '/'], ['words', '/words'], ['study', '/study']] as const) {
    await page.goto(path)
    await expect(page.locator('main h1')).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: true })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} has no horizontal overflow`).toBe(true)
  }
  await page.goto('/words')
  await page.getByRole('link').filter({ has: page.getByRole('heading', { name: /^meditate/ }) }).click()
  await expect(page.getByRole('heading', { name: 'meditate', exact: true })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('detail.png'), fullPage: true })
  await page.getByRole('button', { name: '编辑单词' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('editor.png'), fullPage: true })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect(errors).toEqual([])
})
