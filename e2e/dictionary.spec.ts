import { expect, test } from './fixtures'
import type { Page } from '@playwright/test'
import { lookupFixture } from '../tests/fixtures/dictionary'

async function openEditor(page: Page) {
  await page.goto('/words')
  await page.getByRole('button', { name: '添加单词', exact: true }).first().click()
  return page.getByRole('dialog')
}

async function mockLookup(page: Page) {
  await page.route('**/api/dictionary?**', route => route.fulfill({ json: lookupFixture }))
}

async function addAutomatically(page: Page) {
  await mockLookup(page)
  const dialog = await openEditor(page)
  await dialog.getByLabel('英文单词').fill('meditate')
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('冥想；沉思')
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
}

test('only the English word is needed; automatic data, audio pairing and attribution survive reload/export', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  await mockLookup(page)
  const dialog = await openEditor(page)
  await expect(dialog.getByLabel('中文核心释义')).toHaveCount(0)
  await dialog.getByLabel('英文单词').fill('meditate')
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('冥想；沉思')
  await expect(dialog.getByLabel('发音标注')).toHaveValue('/ˈmɛ.dɪˌteɪt/')
  await expect(dialog.getByLabel('简单英文解释')).toHaveValue('To think quietly and deeply.')
  await expect(dialog.getByLabel('简单英文解释')).toBeVisible()
  await expect(dialog.getByLabel('简单英文解释')).toHaveAttribute('required', '')
  await expect(dialog.getByLabel('英文例句')).toHaveValue('I meditate every morning.')
  await expect(dialog.getByLabel('英文例句')).toBeVisible()
  await expect(dialog.getByLabel('英文例句')).toHaveAttribute('required', '')
  await expect(dialog.getByLabel('例句翻译')).toHaveValue('我每天早晨冥想。')
  await expect(dialog.getByText('Wiktionary 美式真人录音', { exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  await page.getByRole('link').filter({ has: page.getByRole('heading', { name: /^meditate/ }) }).click()
  await expect(page).toHaveURL(/\/words\/[\w-]+$/)
  await expect(page.getByRole('heading', { name: '冥想；沉思', exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: '冥想；沉思', exact: true })).toBeVisible()
  await expect(page.getByText('I meditate every morning.', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: /CC BY-SA/ }).first()).toBeVisible()
  await page.goto('/settings')
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 JSON 备份' }).click()
  const stream = await (await downloadPromise).createReadStream()
  const chunks: Buffer[] = []
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk))
  const backup = JSON.parse(Buffer.concat(chunks).toString())
  expect(backup.words[0].enrichment.sources.exampleText).toMatchObject({ name: 'Tatoeba', author: 'Example author', licenseName: 'CC BY 2.0 FR' })
  expect(backup.words[0].enrichment.pronunciation).toMatchObject({ source: 'wiktionary', transcription: '/ˈmɛ.dɪˌteɪt/', recordingUrl: expect.stringContaining('En-us-meditate') })
  expect(errors).toEqual([])
})

test('Enter requests lookup before the user confirms saving', async ({ page }) => {
  await mockLookup(page)
  const dialog = await openEditor(page)
  const input = dialog.getByLabel('英文单词')
  await input.fill('meditate')
  await input.press('Enter')
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('冥想；沉思')
  await expect(dialog).toBeVisible()
  await expect(page.getByRole('heading', { name: 'meditate', exact: true })).toHaveCount(0)
})

test('automatic lookup waits until input-method composition finishes', async ({ page }) => {
  let requests = 0
  await page.route('**/api/dictionary?**', route => { requests++; return route.fulfill({ json: lookupFixture }) })
  const dialog = await openEditor(page)
  const input = dialog.getByLabel('英文单词')
  await input.dispatchEvent('compositionstart')
  await input.evaluate(element => {
    const field = element as HTMLInputElement
    field.value = 'meditate'
    field.dispatchEvent(new InputEvent('input', { bubbles: true, data: 'meditate', isComposing: true }))
  })
  expect(requests).toBe(0)
  await input.dispatchEvent('compositionend', { data: 'meditate' })
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('冥想；沉思')
  expect(requests).toBe(1)
})

test('changing the spelling ignores an earlier slow lookup and never keeps the old recording', async ({ page }) => {
  let release: () => void = () => undefined
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/dictionary?**', async route => {
    const word = new URL(route.request().url()).searchParams.get('word')
    if (word === 'meditate') { await gate; await route.fulfill({ json: lookupFixture }).catch(() => undefined); return }
    await route.fulfill({ json: { entries: [{ ...lookupFixture.entries[0], id: 'forge', lemma: 'forge', meaningZh: '锻造', phonetic: '', enrichment: { lemma: 'forge', entryId: 'forge', sources: {} } }], warnings: [] } })
  })
  const dialog = await openEditor(page)
  await dialog.getByLabel('英文单词').fill('meditate')
  await dialog.getByRole('button', { name: '查词并补全' }).click()
  await expect(dialog.getByRole('status')).toContainText('正在查找')
  await dialog.getByLabel('英文单词').fill('forge')
  await dialog.getByLabel('英文单词').press('Enter')
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('锻造')
  release()
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('锻造')
  await expect(dialog.getByLabel('发音标注')).toHaveValue('')
  await expect(dialog.getByText('Wiktionary 美式真人录音', { exact: true })).toHaveCount(0)
})

test('a lookup retry does not overwrite a user edit made while the response is pending', async ({ page }) => {
  let count = 0
  let release: () => void = () => undefined
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/dictionary?**', async route => {
    count++
    if (count > 1) await gate
    await route.fulfill({ json: lookupFixture }).catch(() => undefined)
  })
  const dialog = await openEditor(page)
  await dialog.getByLabel('英文单词').fill('meditate')
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('冥想；沉思')
  await dialog.getByRole('button', { name: '重新查词' }).click()
  await dialog.getByLabel('中文核心释义').fill('我修改的释义')
  release()
  await expect(dialog.getByRole('status')).toHaveCount(0)
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('我修改的释义')
  await expect(dialog.getByText('· 已编辑').first()).toBeVisible()
})

test('no-result and network errors keep manual entry available', async ({ page }) => {
  await page.route('**/api/dictionary?**', route => route.fulfill({ json: { entries: [], warnings: ['词典没有收录这个拼写，请检查单词，或手动添加。'] } }))
  const dialog = await openEditor(page)
  await dialog.getByLabel('英文单词').fill('unknownword')
  await dialog.getByLabel('英文单词').press('Enter')
  await expect(dialog.getByRole('alert')).toContainText('没有收录')
  await dialog.getByRole('button', { name: '手动填写', exact: true }).last().click()
  await dialog.getByLabel('中文核心释义').fill('自定义释义')
  await dialog.getByRole('button', { name: '先收藏，稍后补全' }).click()
  await expect(dialog).not.toBeVisible()
  await page.getByRole('button', { name: '添加单词', exact: true }).click()
  await page.unroute('**/api/dictionary?**')
  await page.route('**/api/dictionary?**', route => route.abort('failed'))
  await dialog.getByLabel('英文单词').fill('meditate')
  await dialog.getByLabel('英文单词').press('Enter')
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(dialog.getByRole('button', { name: '手动填写', exact: true }).last()).toBeEnabled()
})

test('missing learning content requires an explicit incomplete save and can be completed later without resetting cards', async ({ page }) => {
  await page.route('**/api/dictionary?**', route => route.fulfill({ json: { entries: [{ ...lookupFixture.entries[0], definition: '', exampleText: '', exampleTranslation: '' }], warnings: ['暂未找到例句'] } }))
  const dialog = await openEditor(page)
  await dialog.getByLabel('英文单词').fill('meditate')
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('冥想；沉思')
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).toBeVisible()
  await dialog.getByLabel('英文单词').press('Enter')
  await expect(dialog.getByRole('alert')).toContainText('还缺英文解释和英文例句')
  await dialog.getByRole('button', { name: '先收藏，稍后补全' }).click()
  await expect(dialog).not.toBeVisible()
  await expect(page.getByText('待补全', { exact: true })).toBeVisible()
  await page.reload()
  await page.getByRole('link').filter({ has: page.getByRole('heading', { name: /^meditate/ }) }).click()
  await expect(page).toHaveURL(/\/words\/[\w-]+$/)
  await expect(page.getByText('学习内容待补全：英文解释、英文例句')).toBeVisible()
  await page.getByRole('button', { name: '重新查词补全' }).click()
  await page.unroute('**/api/dictionary?**')
  await mockLookup(page)
  await dialog.getByRole('button', { name: '重新查词' }).click()
  await expect(dialog.getByLabel('英文例句')).toHaveValue('I meditate every morning.')
  await dialog.getByRole('button', { name: '保存修改' }).click()
  await expect(dialog).not.toBeVisible()
  await expect(page.getByText('学习内容待补全：英文解释、英文例句')).toHaveCount(0)
  await expect(page.getByText('I meditate every morning.', { exact: true })).toBeVisible()
  await expect(page.getByRole('article')).toHaveCount(3)
  await expect(page.getByText('0 次', { exact: true })).toHaveCount(3)
})

test('English explanation and example edits survive a pending lookup retry', async ({ page }) => {
  let count = 0
  let release: () => void = () => undefined
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/dictionary?**', async route => {
    if (++count > 1) await gate
    await route.fulfill({ json: lookupFixture }).catch(() => undefined)
  })
  const dialog = await openEditor(page)
  await dialog.getByLabel('英文单词').fill('meditate')
  await expect(dialog.getByLabel('英文例句')).toHaveValue('I meditate every morning.')
  await dialog.getByRole('button', { name: '重新查词' }).click()
  await dialog.getByLabel('简单英文解释').fill('To focus the mind calmly.')
  await dialog.getByLabel('英文例句').fill('I meditate after work.')
  release()
  await expect(dialog.getByRole('status')).toHaveCount(0)
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  await page.getByRole('link').filter({ has: page.getByRole('heading', { name: /^meditate/ }) }).click()
  await expect(page).toHaveURL(/\/words\/[\w-]+$/)
  await page.reload()
  await page.getByRole('button', { name: '展开简单英文释义' }).click()
  await expect(page.getByText('To focus the mind calmly.', { exact: true })).toBeVisible()
  await expect(page.getByText('I meditate after work.', { exact: true })).toBeVisible()
})

test('listening prioritizes the saved recording and labels a TTS fallback without leaking the answer', async ({ page }) => {
  // Exercise ordinary online audio and its TTS fallback deterministically. The
  // automatic-cache/native-decoder path has separate tests in audio-cache.spec.
  await page.route('**/api/audio-download?**', route => route.fulfill({ status: 502, json: { error: 'Test cache proxy unavailable' } }))
  await page.addInitScript(() => {
    const recordings: string[] = []
    const speeches: string[] = []
    Reflect.set(window, '__recordings', recordings)
    Reflect.set(window, '__speeches', speeches)
    Object.defineProperty(window, 'Audio', { value: class {
      src = ''; preload = ''; playbackRate = 1
      onended: (() => void) | null = null
      onerror: (() => void) | null = null
      pause() {} load() {} removeAttribute() {}
      play() {
        if (this.src.startsWith('data:')) return Promise.resolve()
        recordings.push(this.src)
        if (Reflect.get(window, '__failRecording')) return Promise.reject(new Error('recording unavailable'))
        setTimeout(() => this.onended?.(), 10)
        return Promise.resolve()
      }
    } })
    Object.defineProperty(window, 'speechSynthesis', { value: {
      cancel() {}, resume() {}, getVoices: () => [],
      speak(u: { text: string; onend: (() => void) | null }) { speeches.push(u.text); setTimeout(() => u.onend?.(), 10) },
    } })
  })
  await addAutomatically(page)
  await page.goto('/study?mode=listening')
  await page.getByRole('button', { name: '开始练习' }).click()
  await expect(page.getByText('meditate', { exact: true })).toHaveCount(0)
  expect(await page.evaluate(() => Reflect.get(window, '__recordings'))).toEqual([])
  await page.getByRole('button', { name: '播放听写发音' }).click()
  await expect(page.getByText('可以再次播放')).toBeVisible()
  expect((await page.evaluate(() => Reflect.get(window, '__recordings')))[0]).toContain('En-us-meditate')
  expect(await page.evaluate(() => Reflect.get(window, '__speeches'))).toEqual([])
  await page.evaluate(() => { Reflect.set(window, '__failRecording', true) })
  await page.getByRole('button', { name: '播放听写发音' }).click()
  await expect(page.getByText('真人录音暂不可用，已切换系统合成语音')).toBeVisible()
  await expect(page.getByText('meditate', { exact: true })).toHaveCount(0)
  await expect(page.getByText('系统合成语音 · en-US · Alt + P 播放')).toBeVisible()
  expect(await page.evaluate(() => Reflect.get(window, '__speeches'))).toEqual(['meditate'])
})
