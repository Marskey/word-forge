import { expect, test } from './fixtures'
import type { Page } from '@playwright/test'

async function addMeditate(page: Page) {
  await page.goto('/words')
  await page.getByRole('button', { name: '添加单词', exact: true }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: '手动填写', exact: true }).click()
  await dialog.getByLabel('英文单词').fill('meditate')
  await dialog.getByLabel('中文核心释义').fill('冥想；沉思')
  await dialog.getByLabel('简单英文解释').fill('To think quietly and deeply.')
  await dialog.getByLabel('英文例句').fill('I meditate every morning.')
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  await expect(page.getByRole('heading', { name: 'meditate', exact: true })).toBeVisible()
}

async function startSpelling(page: Page) {
  await page.goto('/study?mode=spelling')
  await page.getByRole('button', { name: '开始练习' }).click()
  await expect(page.getByLabel('英文拼写', { exact: true })).toBeVisible()
}

test('adds a word, prevents duplicates, searches, edits and preserves it after reload', async ({ page }) => {
  const consoleErrors: string[] = []
  page.on('pageerror', e => consoleErrors.push(e.message))
  await addMeditate(page)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'meditate', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '添加单词', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('英文单词').fill(' MEDITATE ')
  await expect(dialog.getByText('此单词已在词库中')).toBeVisible()
  await expect(dialog.getByRole('button', { name: '查词并补全' })).toBeDisabled()
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  await page.getByRole('searchbox').fill('不存在的词')
  await expect(page.getByText('没有找到这个单词')).toBeVisible()
  await page.getByRole('searchbox').fill('冥想')
  await page.getByRole('heading', { name: 'meditate', exact: true }).click()
  await page.getByRole('button', { name: '编辑单词' }).click()
  await page.getByRole('dialog').getByLabel('中文核心释义').fill('冥想；静心思考')
  await page.getByRole('button', { name: '保存修改' }).click()
  await expect(page.getByRole('heading', { name: '冥想；静心思考' })).toBeVisible()
  expect(consoleErrors).toEqual([])
})

test('spells meditate using Enter, hides the answer, and persists independent schedules', async ({ page }) => {
  await addMeditate(page)
  await startSpelling(page)
  await expect(page.getByText('meditate', { exact: true })).toHaveCount(0)
  const input = page.getByLabel('英文拼写', { exact: true })
  await expect(input).toHaveAttribute('autocomplete', 'off')
  await expect(input).toHaveAttribute('autocorrect', 'off')
  await expect(input).toHaveAttribute('autocapitalize', 'none')
  await expect(input).toHaveAttribute('spellcheck', 'false')
  if (test.info().project.name === 'desktop') await expect(input).toBeFocused()
  await input.fill(' MEDITATE ')
  await input.press('Enter')
  await expect(page.getByText('拼写正确，做得好！')).toBeVisible()
  await page.getByRole('button', { name: /Good/ }).click()
  await expect(page.getByText('已保存 1 次复习')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button', { name: '当前没有到期卡片' })).toBeDisabled()
  await page.goto('/words')
  await page.getByRole('heading', { name: 'meditate', exact: true }).click()
  const spelling = page.getByRole('article').filter({ has: page.getByRole('heading', { name: '拼写训练' }) })
  await expect(spelling.getByText('1 次')).toBeVisible()
  await expect(page.getByRole('article').filter({ has: page.getByRole('heading', { name: '词义识别' }) }).getByText('0 次')).toBeVisible()
})

test('wrong spelling cannot be upgraded by retrying correctly', async ({ page }) => {
  await addMeditate(page)
  await startSpelling(page)
  await page.getByLabel('英文拼写', { exact: true }).fill('mediatate')
  await page.getByRole('button', { name: '检查拼写' }).click()
  await expect(page.getByText('这次还没拼对')).toBeVisible()
  await expect(page.locator('.original-answer mark')).toHaveText(['a'])
  await expect(page.getByRole('heading', { name: 'meditate', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /Good|Easy|Hard/ })).toHaveCount(0)
  const retry = page.getByLabel('再次练习拼写')
  await expect(retry).toBeVisible()
  await retry.fill('medtate')
  await page.getByRole('button', { name: '检查', exact: true }).click()
  const gap = page.getByRole('img', { name: '漏写 i', exact: true })
  await expect(gap).toBeVisible()
  await retry.fill('meditate')
  await expect(gap).toHaveCount(0)
  await page.getByRole('button', { name: '检查', exact: true }).click()
  await expect(page.getByText('本次首次作答仍记录为失败')).toBeVisible()
  await page.getByRole('button', { name: /Again/ }).click()
  await expect(page.locator('.review-progress')).toContainText('2 / 2')
  await page.goto('/settings')
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 JSON 备份' }).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toMatch(/^wordforge-.*\.json$/)
  const stream = await download.createReadStream()
  const chunks: Buffer[] = []
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk))
  const backup = JSON.parse(Buffer.concat(chunks).toString())
  expect(backup.cards).toHaveLength(3)
  expect(backup.events).toHaveLength(1)
  expect(backup.events[0]).toMatchObject({ isCorrect: false, answerText: 'mediatate', rating: 1 })
  expect(backup.cards.find((c: { cardType: string }) => c.cardType === 'spelling').fsrsState).toHaveProperty('stabilityFast')
})

test('recognition never reveals meaning until requested', async ({ page }) => {
  await addMeditate(page)
  await page.goto('/study?mode=recognition')
  await page.getByRole('button', { name: '开始练习' }).click()
  await expect(page.getByRole('heading', { name: 'meditate', exact: true })).toBeVisible()
  await expect(page.getByText('冥想；沉思', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '显示答案' }).click()
  await expect(page.getByRole('heading', { name: '冥想；沉思' })).toBeVisible()
  await expect(page.getByText('To think quietly and deeply.', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: /Easy/ }).click()
  await expect(page.getByText('已保存 1 次复习')).toBeVisible()
})

test('listening only plays on click, uses en-US and allows repetition without showing spelling', async ({ page }) => {
  await page.addInitScript(() => {
    const calls: { text: string; lang: string; rate: number }[] = []
    Object.defineProperty(window, '__speechCalls', { value: calls })
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: class {
      text: string; lang = ''; rate = 1; onend: (() => void) | null = null
      constructor(text: string) { this.text = text }
    } })
    Object.defineProperty(window, 'speechSynthesis', { value: {
      cancel() {}, resume() {}, getVoices: () => [],
      speak(u: { text: string; lang: string; rate: number; onend: (() => void) | null }) { calls.push({ text: u.text, lang: u.lang, rate: u.rate }); setTimeout(() => u.onend?.(), 10) },
    } })
  })
  await addMeditate(page)
  await page.goto('/study?mode=listening')
  await page.getByRole('button', { name: '开始练习' }).click()
  await expect(page.getByText('meditate', { exact: true })).toHaveCount(0)
  await expect(page.getByText('冥想；沉思', { exact: true })).toHaveCount(0)
  expect(await page.evaluate(() => Reflect.get(window, '__speechCalls'))).toEqual([])
  await page.getByLabel('播放速度').selectOption('0.7')
  await page.getByRole('button', { name: '播放听写发音' }).click()
  await expect(page.getByText('可以再次播放')).toBeVisible()
  await page.getByRole('button', { name: '播放听写发音' }).click()
  await expect.poll(async () => (await page.evaluate(() => Reflect.get(window, '__speechCalls'))).length).toBe(2)
  expect((await page.evaluate(() => Reflect.get(window, '__speechCalls')))[0]).toMatchObject({ text: 'meditate', lang: 'en-US', rate: 0.7 })
  await page.getByLabel('英文拼写', { exact: true }).fill('meditate')
  await page.getByRole('button', { name: '检查拼写' }).click()
  await expect(page.getByText('拼写正确，做得好！')).toBeVisible()
  await expect(page.getByRole('heading', { name: '冥想；沉思' })).toBeVisible()
  await expect(page.getByText('To think quietly and deeply.', { exact: true })).toBeVisible()
})

test('audio errors are explicit and listening can be skipped without a review', async ({ page }) => {
  await page.addInitScript(() => { Object.defineProperty(window, 'speechSynthesis', { value: { cancel() {}, resume() {}, getVoices: () => [], speak() { throw new Error('unavailable') } } }) })
  await addMeditate(page)
  await page.goto('/study?mode=listening')
  await page.getByRole('button', { name: '开始练习' }).click()
  await page.getByRole('button', { name: '播放听写发音' }).click()
  await expect(page.getByRole('alert')).toContainText('无法启动语音')
  await expect(page.getByRole('button', { name: '检查拼写' })).toBeDisabled()
  await page.getByRole('button', { name: '跳过此卡片' }).click()
  await expect(page.getByText('已保存 0 次复习')).toBeVisible()
})

test('archives and restores a word without deleting its cards', async ({ page }) => {
  await addMeditate(page)
  await page.getByRole('heading', { name: 'meditate', exact: true }).click()
  await page.getByRole('button', { name: '归档，暂停复习' }).click()
  await expect(page.getByText('已归档', { exact: true })).toBeVisible()
  await page.goto('/study?mode=all')
  await expect(page.getByRole('button', { name: '当前没有到期卡片' })).toBeDisabled()
  await page.goto('/words')
  await page.getByRole('button', { name: '已归档', exact: true }).click()
  await page.getByRole('heading', { name: 'meditate', exact: true }).click()
  await page.getByRole('button', { name: '恢复到词库' }).click()
  await expect(page.getByRole('button', { name: '归档，暂停复习' })).toBeVisible()
  await page.goto('/study?mode=all')
  await expect(page.getByRole('button', { name: '开始练习 · 2 张卡片' })).toBeVisible()
})

test('a storage failure retains the answer and safely retries the same review', async ({ page }) => {
  await addMeditate(page)
  await startSpelling(page)
  await page.getByLabel('英文拼写', { exact: true }).fill('meditate')
  await page.getByRole('button', { name: '检查拼写' }).click()
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.add
    let fail = true
    IDBObjectStore.prototype.add = function (...args) {
      if (this.name === 'events' && fail) { fail = false; throw new DOMException('storage full', 'QuotaExceededError') }
      return original.apply(this, args)
    }
  })
  await page.getByRole('button', { name: /Good/ }).click()
  await expect(page.getByRole('alert')).toContainText('本地存储空间不足')
  await expect(page.getByRole('heading', { name: 'meditate', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /Easy/ })).toBeDisabled()
  await page.getByRole('button', { name: /Good/ }).click()
  await expect(page.getByText('已保存 1 次复习')).toBeVisible()
})

test('Again is due after a date change and is not lost after reload', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-05T15:59:00.000Z') })
  await addMeditate(page)
  await startSpelling(page)
  await page.getByLabel('英文拼写', { exact: true }).fill('mediatate')
  await page.getByRole('button', { name: '检查拼写' }).click()
  await page.getByRole('button', { name: /Again/ }).click()
  await expect(page.locator('.review-progress')).toContainText('2 / 2')
  await page.clock.setSystemTime(new Date('2026-11-06T15:59:00.000Z'))
  await page.reload()
  await expect(page.getByRole('button', { name: '开始练习 · 1 张卡片' })).toBeVisible()
})

test('requires connectivity to save an authenticated review and has no horizontal overflow', async ({ page, context }) => {
  await addMeditate(page)
  await startSpelling(page)
  await context.setOffline(true)
  await expect(page.getByRole('status').filter({ hasText: '当前离线' })).toBeVisible()
  await page.getByLabel('英文拼写', { exact: true }).fill('meditate')
  await page.getByRole('button', { name: '检查拼写' }).click()
  await page.getByRole('button', { name: /Good/ }).click()
  await expect(page.getByRole('alert').filter({ hasText: '需要联网保存' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await context.setOffline(false)
  await page.getByRole('button', { name: /Good/ }).click()
  await expect(page.getByText('已保存 1 次复习')).toBeVisible()
})

test('stale reviews in another tab are rejected without duplicating history', async ({ page, context }) => {
  await addMeditate(page)
  await startSpelling(page)
  const second = await context.newPage()
  await startSpelling(second)
  for (const tab of [page, second]) {
    await tab.getByLabel('英文拼写', { exact: true }).fill('meditate')
    await tab.getByRole('button', { name: '检查拼写' }).click()
  }
  await page.getByRole('button', { name: /Good/ }).click()
  await expect(page.getByText('已保存 1 次复习')).toBeVisible()
  await second.getByRole('button', { name: /Good/ }).click()
  await expect(second.getByRole('alert')).toContainText('另一标签页复习')
  await expect(second.getByRole('heading', { name: 'meditate', exact: true })).toBeVisible()
  await second.close()
})

test('spelling and listening place the forgotten action below the centered submit button', async ({ page }, info) => {
  await addMeditate(page)
  for (const mode of ['spelling', 'listening']) {
    await page.goto(`/study?mode=${mode}`)
    await page.getByRole('button', { name: '开始练习' }).click()
    const submit = page.getByRole('button', { name: '检查拼写', exact: true })
    const forgotten = page.getByRole('button', { name: '想不起来', exact: true })
    await expect(submit).toBeVisible()
    await expect(forgotten).toBeVisible()
    const primary = (await submit.boundingBox())!
    const secondary = (await forgotten.boundingBox())!
    expect(secondary.y - (primary.y + primary.height)).toBeGreaterThanOrEqual(12)
    expect(Math.abs(primary.x + primary.width / 2 - secondary.x - secondary.width / 2)).toBeLessThan(2)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: info.outputPath(`${mode}-actions.png`), fullPage: true })
    if (mode === 'spelling') {
      await forgotten.click()
      await expect(page.getByText('想不起来，先看答案再巩固。', { exact: true })).toBeVisible()
    }
  }
})
