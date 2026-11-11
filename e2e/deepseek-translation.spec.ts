import { expect, test } from './fixtures'
import type { Page } from '@playwright/test'
import type { LookupResult } from '../src/domain/content'
import type { Snapshot } from '../src/domain/models'

const senses = [
  { id: 'devoted', partOfSpeech: 'adjective', definition: 'Working hard because you care about something.', meaningZh: '敬业的；专注的', exampleText: 'She is a dedicated game developer.', exampleTranslation: '她是一名敬业的游戏开发者。' },
  { id: 'server', partOfSpeech: 'adjective', definition: 'Used for one particular purpose.', meaningZh: '专用的', exampleText: 'A dedicated server runs one game.', exampleTranslation: '一台专用服务器运行一款游戏。' },
]
const config = { configured: true, model: 'translation-e2e', promptVersion: 'translation-v1' }
const generated = { senses, model: config.model, promptVersion: config.promptVersion }
function fixture(legacy = false): LookupResult {
  const dictionary = { name: 'Merriam-Webster Learners Dictionary', url: 'https://dictionaryapi.com/', exportable: false }
  const old = { name: 'MyMemory 自动翻译', url: 'https://mymemory.translated.net/', exportable: false }
  return { warnings: [], entries: senses.map(sense => ({ ...sense, lemma: 'dedicated', phonetic: '',
    meaningZh: legacy ? '错误的旧释义' : '', exampleTranslation: legacy ? '错误的旧译文' : '',
    enrichment: { lemma: 'dedicated', entryId: sense.id, sources: { definition: dictionary, exampleText: dictionary,
      ...(legacy ? { meaningZh: old, exampleTranslation: old } : {}) },
      wordForms: [{ lemma: 'dedicate', relation: 'base', label: '', partOfSpeech: 'verb', source: dictionary }] },
  })) }
}
async function capabilities(page: Page, configured: boolean) {
  await page.route('**/api/learning-content?capabilities=1', route => route.fulfill({ json: { ...config, configured } }))
}
async function setup(page: Page, legacy = false, configured = true) {
  await capabilities(page, configured)
  await page.addInitScript(() => localStorage.setItem('wordforge-preferences-v1', JSON.stringify({ pronunciationSource: 'wiktionary', audioMode: 'tts' })))
  await page.route('**/api/dictionary?**', route => route.fulfill({ json: fixture(legacy) }))
  await page.route('**/api/pronunciation?**', route => route.fulfill({ json: { choices: [], warnings: [] } }))
}
async function open(page: Page) {
  await page.goto('/words')
  await page.getByRole('button', { name: '添加单词', exact: true }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('英文单词').fill('dedicated')
  await expect(dialog.getByLabel('简单英文解释')).toHaveValue(senses[0]!.definition)
  return dialog
}
async function snapshot(page: Page): Promise<Snapshot> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('wordforge-v1', 1)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    try {
      const tx = db.transaction(['words', 'cards', 'events'])
      const values = await Promise.all(['words', 'cards', 'events'].map(name => new Promise<unknown[]>((resolve, reject) => {
        const request = tx.objectStore(name).getAll()
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })))
      return { words: values[0], cards: values[1], events: values[2] } as Snapshot
    } finally { db.close() }
  })
}

test('new words automatically translate each sense through DeepSeek, preserving English and reusing cached translations', async ({ page }) => {
  await setup(page)
  let calls = 0
  await page.route('**/api/learning-content', route => {
    calls++
    const body = route.request().postDataJSON()
    expect(body.lemma).toBe('dedicated')
    expect(body.senses).toEqual(senses.map(sense => ({ ...sense, meaningZh: '', exampleTranslation: '' })))
    return route.fulfill({ json: generated })
  })
  let dialog = await open(page)
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue(senses[0]!.meaningZh)
  await expect(dialog.getByLabel('词义 2 中文释义')).toHaveValue(senses[1]!.meaningZh)
  await expect(dialog.getByLabel(/^例句翻译/)).toHaveValue(senses[0]!.exampleTranslation)
  await expect(dialog.getByLabel('词义 2 例句翻译')).toHaveValue(senses[1]!.exampleTranslation)
  await expect(dialog.getByLabel('简单英文解释')).toHaveValue(senses[0]!.definition)
  await expect(dialog.getByLabel(/^英文例句/)).toHaveValue(senses[0]!.exampleText)
  await expect(dialog.getByText('DeepSeek AI 生成', { exact: true })).toHaveCount(4)
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  await page.reload()
  dialog = await open(page)
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue(senses[0]!.meaningZh)
  expect(calls).toBe(1)
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  await page.reload()
  const saved = await snapshot(page)
  expect(saved.words[0]!.senses!.map(sense => sense.meaningZh)).toEqual(senses.map(sense => sense.meaningZh))
  expect(saved.words[0]!.senses![0]!.sources.meaningZh).toMatchObject({ name: 'DeepSeek AI 生成', exportable: false })
  expect(saved.words[0]!.enrichment!.sources.definition!.name).toContain('Learners')
  expect(saved.cards).toHaveLength(3)
})

for (const configured of [false, true]) test(`DeepSeek ${configured ? 'failure' : 'missing key'} keeps English available and permits manual Chinese without another translator`, async ({ page }) => {
  await setup(page, false, configured)
  let calls = 0
  await page.route('**/api/learning-content', route => { calls++; return route.fulfill({ status: 502, json: { error: 'DeepSeek 暂时无法连接，请重试。' } }) })
  const dialog = await open(page)
  if (!configured) await dialog.getByRole('button', { name: 'DeepSeek 补全缺失内容' }).click()
  await expect(dialog.getByRole('alert').filter({ hasText: configured ? 'DeepSeek 暂时无法连接' : 'DeepSeek 尚未配置' })).toBeVisible()
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('')
  await expect(dialog.getByLabel('词义 2 英文例句')).toHaveValue(senses[1]!.exampleText)
  await dialog.getByLabel('中文核心释义').fill('我填写的敬业的')
  await dialog.getByLabel('词义 2 中文释义').fill('我填写的专用的')
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  expect(calls).toBe(configured ? 1 : 0)
  await page.reload()
  expect((await snapshot(page)).words[0]!.meaningZh).toBe('我填写的敬业的')
})

test('old MyMemory translations can be replaced without changing personal corrections, family, cards or reviews', async ({ page }) => {
  await setup(page, true, false)
  const dialog = await open(page)
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  await page.goto('/study?mode=spelling')
  await page.getByRole('button', { name: '开始练习' }).click()
  await page.getByLabel('英文拼写', { exact: true }).fill('dedicated')
  await page.getByRole('button', { name: '检查拼写' }).click()
  await page.getByRole('button', { name: /Good/ }).click()
  await expect(page.getByText('已保存 1 次复习')).toBeVisible()
  const before = await snapshot(page)
  await page.goto(`/words/${before.words[0]!.id}`)
  await capabilities(page, true)
  let fail = true
  let calls = 0
  let release = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/learning-content', async route => {
    calls++
    if (fail) return route.fulfill({ status: 502, json: { error: 'DeepSeek 暂不可用' } })
    const body = route.request().postDataJSON()
    expect(body.senses[0]).toMatchObject({ meaningZh: '', exampleTranslation: '' })
    expect(body.senses[1]).toMatchObject({ meaningZh: '我修改的专用释义', exampleTranslation: '' })
    expect(JSON.stringify(body)).not.toContain('错误的旧')
    await gate
    return route.fulfill({ json: generated })
  })
  await page.getByRole('button', { name: '编辑单词' }).click()
  await expect(dialog.getByRole('button', { name: 'DeepSeek 重新翻译' })).toBeVisible()
  expect(calls).toBe(0)
  expect(await snapshot(page)).toEqual(before)
  await dialog.getByRole('button', { name: 'DeepSeek 重新翻译' }).click()
  await expect(dialog.getByRole('alert').filter({ hasText: 'DeepSeek 暂不可用' })).toBeVisible()
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('错误的旧释义')
  expect(await snapshot(page)).toEqual(before)
  fail = false
  await dialog.getByLabel('词义 2 中文释义').fill('我修改的专用释义')
  await dialog.getByRole('button', { name: 'DeepSeek 重新翻译' }).click()
  await expect(dialog.getByRole('button', { name: 'DeepSeek 正在补全…' })).toBeVisible()
  await dialog.getByLabel(/^例句翻译/).fill('我修改的例句翻译')
  release()
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue(senses[0]!.meaningZh)
  await expect(dialog.getByLabel('词义 2 例句翻译')).toHaveValue(senses[1]!.exampleTranslation)
  await expect(dialog.getByLabel('词义 2 中文释义')).toHaveValue('我修改的专用释义')
  await expect(dialog.getByLabel(/^例句翻译/)).toHaveValue('我修改的例句翻译')
  expect(await snapshot(page)).toEqual(before)
  await dialog.getByRole('button', { name: '保存修改' }).click()
  await expect(dialog).not.toBeVisible()
  await page.reload()
  const after = await snapshot(page)
  expect(after.cards).toEqual(before.cards)
  expect(after.events).toEqual(before.events)
  expect(after.words[0]!.id).toBe(before.words[0]!.id)
  expect(after.words[0]!.enrichment!.wordForms).toEqual(before.words[0]!.enrichment!.wordForms)
  expect(after.words[0]!.senses![0]).toMatchObject({ meaningZh: senses[0]!.meaningZh, exampleTranslation: '我修改的例句翻译', sources: { meaningZh: { name: 'DeepSeek AI 生成' }, exampleTranslation: { modified: true } } })
  expect(after.words[0]!.senses![1]).toMatchObject({ meaningZh: '我修改的专用释义', exampleTranslation: senses[1]!.exampleTranslation })
})
