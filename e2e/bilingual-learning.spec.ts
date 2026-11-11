import { expect, test } from './fixtures'
import type { Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { lookupFixture } from '../tests/fixtures/dictionary'
import type { LookupResult } from '../src/domain/content'

const senses = [
  { id: 'devoted', partOfSpeech: 'adjective', definition: 'Working hard because you care about something.', meaningZh: '敬业的；专注的', exampleText: 'She is a dedicated game developer.', exampleTranslation: '她是一名敬业的游戏开发者。' },
  { id: 'server', partOfSpeech: 'adjective', definition: 'Used for one particular purpose.', meaningZh: '专用的', exampleText: 'A dedicated server runs one game.', exampleTranslation: '一台专用服务器运行一款游戏。' },
]
function fixture(complete = true): LookupResult {
  return { entries: senses.map(sense => ({ ...structuredClone(lookupFixture.entries[0]!), ...sense, lemma: 'dedicated',
    phonetic: '/ˈdɛdɪkeɪtɪd/', ...(complete ? {} : { exampleText: '', exampleTranslation: '' }),
    enrichment: { lemma: 'dedicated', entryId: sense.id, sources: { definition: { name: 'Wiktionary', url: 'https://en.wiktionary.org/wiki/dedicated', licenseName: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/' } } },
  })), warnings: [] }
}
async function openEditor(page: Page, result = fixture()) {
  await page.route('**/api/dictionary?**', route => route.fulfill({ json: result }))
  await page.goto('/words')
  await page.getByRole('button', { name: '添加单词', exact: true }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('英文单词').fill('dedicated')
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('敬业的；专注的')
  return dialog
}
async function openDetail(page: Page) {
  await page.getByRole('link').filter({ has: page.getByRole('heading', { name: /^dedicated/ }) }).click()
  await expect(page).toHaveURL(/\/words\/[\w-]+$/)
}
async function stubCapabilities(page: Page, configured: boolean) {
  await page.route('**/api/learning-content?capabilities=1', route => route.fulfill({ json: { configured, model: 'test-deepseek', promptVersion: 'test-v1' } }))
}

test('spelling shows all Chinese senses, expands English independently and puts word audio above answer senses', async ({ page }) => {
  await stubCapabilities(page, false)
  // Spelling hints keep English closed even when full-content English is enabled.
  await page.addInitScript(() => localStorage.setItem('wordforge-preferences-v1', JSON.stringify({ showEnglishDefinitions: true })))
  const result = fixture()
  result.entries[1]!.definition = 'Used for one particular purpose; a DEDICATED resource.'
  const dialog = await openEditor(page, result)
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  await page.goto('/study?mode=spelling')
  await page.getByRole('button', { name: '开始练习' }).click()
  const first = page.getByRole('region', { name: '出题词义 1', exact: true })
  const second = page.getByRole('region', { name: '出题词义 2', exact: true })
  await expect(first.getByText(senses[0]!.definition, { exact: true })).toHaveCount(0)
  await expect(first.getByRole('heading')).toHaveText('敬业的；专注的')
  await expect(second.getByRole('heading')).toHaveText('专用的')
  await expect(first.getByText('adjective', { exact: true })).toBeVisible()
  await expect(page.getByText(senses[0]!.exampleText, { exact: true })).toHaveCount(0)
  expect(await page.locator('.review-card').innerText()).not.toMatch(/dedicated/i)
  await second.getByRole('button', { name: '展开简单英文释义' }).click()
  await expect(second.getByText('Used for one particular purpose; a ____ resource.', { exact: true })).toBeVisible()
  await expect(first.getByRole('button', { name: '展开简单英文释义' })).toHaveAttribute('aria-expanded', 'false')
  expect(await page.locator('.review-card').innerText()).not.toMatch(/dedicated/i)
  await second.getByRole('button', { name: '收起简单英文释义' }).click()
  await expect(second.getByText('Used for one particular purpose; a ____ resource.', { exact: true })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.getByLabel('英文拼写', { exact: true }).fill('dedicated')
  await page.getByRole('button', { name: '检查拼写' }).click()
  await expect(page.getByText(senses[0]!.exampleText, { exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: '词义 2', exact: true })).toBeVisible()
  expect(await page.locator('.answer-content').evaluate(answer => {
    const word = answer.querySelector('.correct-spelling')!
    const audio = answer.querySelector('button')!
    const senses = answer.querySelector('.sense-list')!
    return Boolean(word.compareDocumentPosition(audio) & Node.DOCUMENT_POSITION_FOLLOWING)
      && Boolean(audio.compareDocumentPosition(senses) & Node.DOCUMENT_POSITION_FOLLOWING)
  })).toBe(true)
  await page.getByRole('button', { name: /Good/ }).click()
  await expect(page.getByText('已保存 1 次复习')).toBeVisible()
})

test('legacy spelling shows Chinese without requiring English and resets English expansion for the next word', async ({ page }) => {
  await stubCapabilities(page, false)
  await page.goto('/words')
  for (const [lemma, meaning, definition] of [['meditate', '冥想；沉思', 'To think quietly and deeply.'], ['dedicate', '致力于', 'To give your time to something.'], ['ceremony', '仪式', '']]) {
    await page.getByRole('button', { name: '添加单词', exact: true }).first().click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: '手动填写', exact: true }).click()
    await dialog.getByLabel('英文单词').fill(lemma!)
    await dialog.getByLabel('中文核心释义').fill(meaning!)
    await dialog.getByLabel('简单英文解释').fill(definition!)
    await dialog.getByRole('button', { name: '先收藏，稍后补全' }).click()
    await expect(dialog).not.toBeVisible()
  }
  await page.goto('/study?mode=spelling')
  await page.getByRole('button', { name: '开始练习' }).click()
  await expect(page.getByRole('heading', { name: '冥想；沉思', exact: true })).toBeVisible()
  await expect(page.getByText('To think quietly and deeply.', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '展开简单英文释义' }).click()
  await expect(page.getByText('To think quietly and deeply.', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '跳过此卡片 →' }).click()
  await expect(page.getByRole('heading', { name: '致力于', exact: true })).toBeVisible()
  await expect(page.getByText('To give your time to something.', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '展开简单英文释义' })).toHaveAttribute('aria-expanded', 'false')
  await page.getByLabel('英文拼写', { exact: true }).fill('dedicate')
  await page.getByRole('button', { name: '检查拼写' }).click()
  await expect(page.getByText('拼写正确，做得好！')).toBeVisible()
  await page.getByRole('button', { name: /Good/ }).click()
  await expect(page.getByRole('heading', { name: '仪式', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '展开简单英文释义' })).toHaveCount(0)
})

test('Chinese-first details, separate English expansion, saved preferences, sentence reading and history survive edits', async ({ page }) => {
  await stubCapabilities(page, false)
  await page.addInitScript(() => {
    // Old Chinese-hidden settings cannot hide the new primary meaning; audio
    // and translation settings remain compatible when English preference is new.
    if (!localStorage.getItem('wordforge-preferences-v1')) localStorage.setItem('wordforge-preferences-v1', JSON.stringify({ showChineseDefinitions: false, audioMode: 'tts' }))
    const spoken: { text: string; lang: string }[] = []
    Reflect.set(window, '__sentences', spoken)
    Object.defineProperty(window, 'speechSynthesis', { value: {
      cancel() {}, resume() {}, getVoices: () => [],
      speak(utterance: { text: string; lang: string; onend: (() => void) | null }) { spoken.push({ text: utterance.text, lang: utterance.lang }); setTimeout(() => utterance.onend?.(), 10) },
    } })
  })
  const dialog = await openEditor(page)
  await expect(dialog.getByLabel('词义 2 中文释义')).toHaveValue('专用的')
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  await openDetail(page)
  const first = page.getByRole('region', { name: '词义 1', exact: true })
  const second = page.getByRole('region', { name: '词义 2', exact: true })
  await expect(first.getByText(senses[0]!.definition, { exact: true })).toHaveCount(0)
  await expect(second.getByText(senses[1]!.definition, { exact: true })).toHaveCount(0)
  await expect(second.getByText(senses[1]!.exampleText, { exact: true })).toBeVisible()
  await expect(first.getByRole('heading', { name: '敬业的；专注的', exact: true })).toBeVisible()
  await expect(page.getByText(senses[1]!.exampleTranslation, { exact: true })).toHaveCount(0)
  await expect(second.getByRole('heading', { name: '专用的', exact: true })).toBeVisible()
  await second.getByRole('button', { name: '展开简单英文释义' }).click()
  await expect(second.getByText(senses[1]!.definition, { exact: true })).toBeVisible()
  await expect(first.getByRole('button', { name: '展开简单英文释义' })).toHaveAttribute('aria-expanded', 'false')
  expect(await second.evaluate(sense => Boolean(sense.querySelector('.detail-meaning')!.compareDocumentPosition(sense.querySelector('.detail-block')!) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true)
  await second.getByRole('button', { name: '收起简单英文释义' }).click()
  await expect(second.getByText(senses[1]!.definition, { exact: true })).toHaveCount(0)
  expect(await page.evaluate(() => Reflect.get(window, '__sentences'))).toEqual([])
  await second.getByRole('button', { name: '朗读英文例句' }).click()
  await expect(second.getByRole('button', { name: '朗读英文例句' })).toBeEnabled()
  expect(await page.evaluate(() => Reflect.get(window, '__sentences'))).toEqual([{ text: senses[1]!.exampleText, lang: 'en-US' }])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  await page.goto('/settings')
  await expect(page.getByLabel('发音播放策略')).toHaveValue('tts')
  await page.getByLabel('默认展开简单英文释义', { exact: true }).check()
  await page.getByLabel('显示例句中文翻译', { exact: true }).check()
  await page.reload()
  await expect(page.getByLabel('默认展开简单英文释义', { exact: true })).toBeChecked()
  await expect(page.getByLabel('显示例句中文翻译', { exact: true })).toBeChecked()
  await page.goto('/study?mode=spelling')
  await page.getByRole('button', { name: '开始练习' }).click()
  await page.getByLabel('英文拼写', { exact: true }).fill('dedicated')
  await page.getByRole('button', { name: '检查拼写' }).click()
  await page.getByRole('button', { name: /Good/ }).click()
  await expect(page.getByText('已保存 1 次复习')).toBeVisible()
  await page.goto('/words')
  await openDetail(page)
  await page.getByRole('button', { name: '编辑单词' }).click()
  await page.getByRole('dialog').getByLabel('词义 2 例句翻译').fill('专用服务器运行一个游戏。')
  await page.getByRole('button', { name: '保存修改' }).click()
  await expect(page.getByRole('dialog')).not.toBeVisible()
  await page.reload()
  await expect(page.getByText('专用服务器运行一个游戏。', { exact: true })).toBeVisible()
  await expect(page.getByRole('article')).toHaveCount(3)
  await expect(page.getByRole('article').filter({ has: page.getByRole('heading', { name: '拼写训练' }) }).getByText('1 次')).toBeVisible()
  await page.goto('/settings')
  const downloaded = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 JSON 备份' }).click()
  const backup = JSON.parse(await readFile((await (await downloaded).path())!, 'utf8'))
  expect(backup.schemaVersion).toBe(3)
  expect(backup.words[0].senses).toHaveLength(2)
  expect(backup.events).toHaveLength(1)
})

test('DeepSeek automatically fills each missing example, marks AI provenance and reuses persistent cache after reload', async ({ page }) => {
  await stubCapabilities(page, true)
  let generations = 0
  await page.route('**/api/learning-content', route => {
    generations++
    const body = route.request().postDataJSON()
    expect(body.lemma).toBe('dedicated')
    expect(body.senses.map((sense: { id: string }) => sense.id)).toEqual(['devoted', 'server'])
    return route.fulfill({ json: { senses, model: 'test-deepseek', promptVersion: 'test-v1' } })
  })
  let dialog = await openEditor(page, fixture(false))
  await expect(dialog.getByLabel(/^英文例句/)).toHaveValue(senses[0]!.exampleText)
  await expect(dialog.getByLabel('词义 2 英文例句')).toHaveValue(senses[1]!.exampleText)
  await expect(dialog.getByText('DeepSeek AI 生成', { exact: true }).first()).toBeVisible()
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  await page.reload()
  dialog = await openEditor(page, fixture(false))
  await expect(dialog.getByLabel('词义 2 英文例句')).toHaveValue(senses[1]!.exampleText)
  expect(generations).toBe(1)
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  await openDetail(page)
  await expect(page.getByText('含 AI 生成内容', { exact: true })).toHaveCount(2)
  await expect(page.getByText(senses[1]!.exampleText, { exact: true })).toBeVisible()
})

test('an in-flight AI result preserves a personal example and does not attach the wrong translation', async ({ page }) => {
  await stubCapabilities(page, true)
  let release = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/learning-content', async route => { await gate; await route.fulfill({ json: { senses, model: 'test-deepseek', promptVersion: 'test-v1' } }).catch(() => undefined) })
  const dialog = await openEditor(page, fixture(false))
  await expect(dialog.getByRole('button', { name: 'DeepSeek 正在补全…' })).toBeVisible()
  await dialog.getByLabel(/^英文例句/).fill('Our dedicated team fixed the game server.')
  release()
  await expect(dialog.getByRole('button', { name: 'DeepSeek 补全缺失内容' })).toBeEnabled()
  await expect(dialog.getByLabel(/^英文例句/)).toHaveValue('Our dedicated team fixed the game server.')
  await expect(dialog.getByLabel(/^例句翻译/)).toHaveValue('')
  await expect(dialog.getByLabel('词义 2 例句翻译')).toHaveValue(senses[1]!.exampleTranslation)
  await dialog.getByLabel(/^例句翻译/).fill('我们敬业的团队修好了游戏服务器。')
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
})

test('AI failures leave dictionary content editable and manual saving usable', async ({ page }) => {
  await stubCapabilities(page, true)
  await page.route('**/api/learning-content', route => route.fulfill({ status: 502, json: { error: 'DeepSeek 额度不足，请稍后重试。' } }))
  const one = fixture(false)
  one.entries = one.entries.slice(0, 1)
  const dialog = await openEditor(page, one)
  await expect(dialog.getByRole('alert').filter({ hasText: 'DeepSeek 额度不足' })).toBeVisible()
  await expect(dialog.getByLabel('简单英文解释')).toHaveValue(senses[0]!.definition)
  await dialog.getByLabel(/^英文例句/).fill('She is dedicated to her work.')
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  await openDetail(page)
  await expect(page.getByText('She is dedicated to her work.', { exact: true })).toBeVisible()
})

test('a dictionary miss generates separate common senses even when AI configuration arrives late', async ({ page }) => {
  let release = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/learning-content?capabilities=1', async route => {
    await gate
    await route.fulfill({ json: { configured: true, model: 'test-deepseek', promptVersion: 'test-v1' } })
  })
  await page.route('**/api/dictionary?**', route => route.fulfill({ json: { entries: [], warnings: ['词典没有结果。'] } }))
  await page.route('**/api/learning-content', route => {
    expect(route.request().postDataJSON().senses).toEqual([])
    return route.fulfill({ json: { senses, model: 'test-deepseek', promptVersion: 'test-v1' } })
  })
  await page.goto('/words')
  await page.getByRole('button', { name: '添加单词', exact: true }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('英文单词').fill('dedicated')
  await expect(dialog.getByText('词典没有结果。', { exact: true })).toBeVisible()
  release()
  await expect(dialog.getByLabel(/^英文例句/)).toHaveValue(senses[0]!.exampleText)
  await expect(dialog.getByLabel('词义 2 中文释义')).toHaveValue('专用的')
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  await openDetail(page)
  await expect(page.getByText('含 AI 生成内容', { exact: true })).toHaveCount(2)
})

test('complete text is assessed once and the button disables when content and priorities are complete', async ({ page }) => {
  await stubCapabilities(page, true)
  let generations = 0
  await page.route('**/api/learning-content', route => {
    generations++
    return route.fulfill({ json: { senses: senses.map(sense => ({ ...sense, priority: 'core' })), model: 'test-deepseek', promptVersion: 'test-v1' } })
  })
  const dialog = await openEditor(page)
  const button = dialog.locator('.ai-completion').getByRole('button')
  await expect(button).toBeDisabled()
  await expect(button).toHaveText('内容已齐全，无需补全')
  await expect(dialog.getByRole('status')).toHaveText('已评估 2 个词义的学习优先级，请核对内容并添加到词库。')
  await button.scrollIntoViewIfNeeded()
  await page.screenshot({ path: test.info().outputPath('ai-complete.png') })
  await dialog.getByLabel(/^例句翻译/).fill('')
  await expect(button).toBeEnabled()
  await expect(button).toHaveText('DeepSeek 补全缺失内容')
  await dialog.getByLabel(/^例句翻译/).fill(senses[0]!.exampleTranslation)
  await expect(button).toBeDisabled()
  await dialog.getByLabel('词义 2 例句翻译').fill('')
  await expect(button).toBeEnabled()
  await dialog.getByLabel('词义 2 例句翻译').fill(senses[1]!.exampleTranslation)
  await expect(button).toBeDisabled()
  await dialog.getByLabel('词性（Part of Speech）').fill('')
  await expect(button).toBeEnabled()
  await dialog.getByLabel('词性（Part of Speech）').fill('adjective')
  await expect(button).toBeDisabled()
  await expect(button).toHaveText('内容已齐全，无需补全')
  await expect(dialog.getByLabel('简单英文解释')).toHaveValue(senses[0]!.definition)
  expect(generations).toBe(1)
})

for (const changesExample of [false, true]) test(`manual AI completion reports ${changesExample ? 'an unusable translation without changes' : 'successful changes'} for a saved word`, async ({ page }) => {
  await stubCapabilities(page, false)
  const input = fixture()
  input.entries = input.entries.slice(0, 1)
  input.entries[0]!.exampleTranslation = ''
  const dialog = await openEditor(page, input)
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  await openDetail(page)
  await stubCapabilities(page, true)
  let release = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/learning-content', async route => {
    await gate
    await route.fulfill({ json: { senses: [{ ...senses[0]!, ...(changesExample ? { exampleText: 'A different sentence.' } : {}) }], model: 'test-deepseek', promptVersion: 'test-v1' } })
  })
  await page.getByRole('button', { name: '编辑单词' }).click()
  await dialog.getByRole('button', { name: 'DeepSeek 补全缺失内容' }).click()
  await expect(dialog.getByRole('status')).toHaveText('DeepSeek 正在补全，请稍候…')
  release()
  await expect(dialog.getByRole('status')).toHaveText(changesExample
    ? '本次未补入新内容。缺失字段仍未补齐；已有内容和你的修改已保留，可重试或手动填写。'
    : '已补全 1 个字段，请核对内容并保存修改。')
  await expect(dialog.getByLabel(/^例句翻译/)).toHaveValue(changesExample ? '' : senses[0]!.exampleTranslation)
  await expect(dialog.getByLabel(/^英文例句/)).toHaveValue(senses[0]!.exampleText)
})
