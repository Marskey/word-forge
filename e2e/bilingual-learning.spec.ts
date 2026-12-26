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

test('spelling shows Chinese and English senses directly, masks the answer and puts word audio above answer senses', async ({ page }) => {
  // An old preference must not fold definitions back up.
  await page.addInitScript(() => localStorage.setItem('wordforge-preferences-v1', JSON.stringify({ showEnglishDefinitions: false })))
  const result = fixture()
  result.entries[1]!.definition = 'Used for one particular purpose; a DEDICATED resource.'
  const dialog = await openEditor(page, result)
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  await page.goto('/study?mode=spelling')
  await page.getByRole('button', { name: '开始练习' }).click()
  const first = page.getByRole('region', { name: '出题词义 1', exact: true })
  const second = page.getByRole('region', { name: '出题词义 2', exact: true })
  await expect(first.getByText(senses[0]!.definition, { exact: true })).toBeVisible()
  await expect(first.getByRole('heading')).toHaveText('敬业的；专注的')
  await expect(second.getByRole('heading')).toHaveText('专用的')
  await expect(first.getByText('adjective', { exact: true })).toBeVisible()
  await expect(page.getByText(senses[0]!.exampleText, { exact: true })).toHaveCount(0)
  expect(await page.locator('.review-card').innerText()).not.toMatch(/dedicated/i)
  await expect(second.getByText('Used for one particular purpose; a ____ resource.', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /^(展开|收起)简单英文释义$/ })).toHaveCount(0)
  expect(await page.locator('.review-card').innerText()).not.toMatch(/dedicated/i)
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

test('legacy spelling shows available English immediately for each word and accepts missing definitions', async ({ page }) => {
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
  await expect(page.getByText('To think quietly and deeply.', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '跳过此卡片 →' }).click()
  await expect(page.getByRole('heading', { name: '致力于', exact: true })).toBeVisible()
  await expect(page.getByText('To give your time to something.', { exact: true })).toBeVisible()
  await page.getByLabel('英文拼写', { exact: true }).fill('dedicate')
  await page.getByRole('button', { name: '检查拼写' }).click()
  await expect(page.getByText('拼写正确，做得好！')).toBeVisible()
  await page.getByRole('button', { name: /Good/ }).click()
  await expect(page.getByRole('heading', { name: '仪式', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '展开简单英文释义' })).toHaveCount(0)
})

test('bilingual details, saved translation preferences, sentence reading and history survive edits', async ({ page }) => {
  await page.addInitScript(() => {
    // Legacy hidden-definition settings are ignored; audio preferences survive.
    if (!localStorage.getItem('wordforge-preferences-v1')) localStorage.setItem('wordforge-preferences-v1', JSON.stringify({ showChineseDefinitions: false, showEnglishDefinitions: false, audioMode: 'tts' }))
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
  await expect(first.getByText(senses[0]!.definition, { exact: true })).toBeVisible()
  await expect(second.getByText(senses[1]!.definition, { exact: true })).toBeVisible()
  await expect(second.getByText(senses[1]!.exampleText, { exact: true })).toBeVisible()
  await expect(first.getByRole('heading', { name: '敬业的；专注的', exact: true })).toBeVisible()
  await expect(page.getByText(senses[1]!.exampleTranslation, { exact: true })).toHaveCount(0)
  await expect(second.getByRole('heading', { name: '专用的', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /^(展开|收起)简单英文释义$/ })).toHaveCount(0)
  expect(await second.evaluate(sense => Boolean(sense.querySelector('.detail-meaning')!.compareDocumentPosition(sense.querySelector('.detail-block')!) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true)
  expect(await page.evaluate(() => Reflect.get(window, '__sentences'))).toEqual([])
  await second.getByRole('button', { name: '朗读英文例句' }).click()
  await expect(second.getByRole('button', { name: '朗读英文例句' })).toBeEnabled()
  expect(await page.evaluate(() => Reflect.get(window, '__sentences'))).toEqual([{ text: senses[1]!.exampleText, lang: 'en-US' }])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  await page.goto('/settings')
  await expect(page.getByLabel('发音播放策略')).toHaveValue('tts')
  await expect(page.getByLabel('默认展开简单英文释义', { exact: true })).toHaveCount(0)
  await page.getByLabel('显示例句中文翻译', { exact: true }).check()
  await page.reload()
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
  expect(backup.schemaVersion).toBe(2)
  expect(backup).not.toHaveProperty('audio')
  expect(backup.words[0].senses).toHaveLength(2)
  expect(backup.events).toHaveLength(1)
})
