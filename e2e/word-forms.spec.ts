import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { lookupFixture } from '../tests/fixtures/dictionary'
import type { DictionaryWordForm, LookupResult, SourceCredit } from '../src/domain/content'
import type { Snapshot } from '../src/domain/models'

const credit: SourceCredit = { name: 'Merriam-Webster Learners Dictionary', url: 'https://dictionaryapi.com/products/api-learners-dictionary', exportable: false }
const forms: DictionaryWordForm[] = [
  { lemma: 'dedicated', relation: 'inflection', label: 'past and past participle', partOfSpeech: 'verb', source: credit },
  { lemma: 'dedicating', relation: 'inflection', label: '', partOfSpeech: 'verb', source: credit },
  { lemma: 'dedication', relation: 'derived', label: '', partOfSpeech: 'noun', source: credit },
]
function fixture(lemma: string, product = 'Learners'): LookupResult {
  const base = structuredClone(lookupFixture.entries[0]!)
  const definition = lemma === 'dedicate' ? 'To give your time or effort to something important.' : 'Working hard because you care about something.'
  const exampleText = lemma === 'dedicate' ? 'I dedicate an hour to learning English.' : 'She is a dedicated game developer.'
  const wordForms: DictionaryWordForm[] = lemma === 'dedicate' ? forms : [{ lemma: 'dedicate', relation: 'base', label: '', partOfSpeech: 'verb', source: credit }]
  const source = { ...credit, name: `Merriam-Webster ${product} Dictionary` }
  return { wordForms, warnings: [], entries: [{ ...base, id: `mw-content:${product}:${lemma}:0`, lemma, partOfSpeech: lemma === 'dedicate' ? 'verb' : 'adjective', definition, exampleText,
    meaningZh: lemma === 'dedicate' ? '投入时间或精力' : '敬业的；专注的', exampleTranslation: lemma === 'dedicate' ? '我投入一小时学习英语。' : '她是一名敬业的游戏开发者。',
    phonetic: '', enrichment: { lemma, entryId: lemma, wordForms, sources: { definition: source, exampleText: source, meaningZh: { name: 'MyMemory 自动翻译', url: 'https://mymemory.translated.net/', exportable: false }, exampleTranslation: { name: 'MyMemory 自动翻译', url: 'https://mymemory.translated.net/', exportable: false } } },
  }] }
}
async function setup(page: Page) {
  await page.route('**/api/learning-content?capabilities=1', route => route.fulfill({ json: { configured: false, model: 'deepseek-chat', promptVersion: 'v1' } }))
}
async function snapshot(page: Page): Promise<Snapshot> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = indexedDB.open('wordforge-v1', 1)
      opening.onsuccess = () => resolve(opening.result)
      opening.onerror = () => reject(opening.error)
    })
    try {
      const tx = db.transaction(['words', 'cards', 'events'], 'readonly')
      const records = await Promise.all(['words', 'cards', 'events'].map(store => new Promise<unknown[]>((resolve, reject) => {
        const request = tx.objectStore(store).getAll()
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })))
      return { words: records[0], cards: records[1], events: records[2] } as Snapshot
    } finally { db.close() }
  })
}
async function addBase(page: Page) {
  await page.goto('/words')
  await page.getByRole('button', { name: '添加单词', exact: true }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('英文单词').fill('dedicate')
  await expect(dialog.getByLabel('简单英文解释')).toHaveValue(fixture('dedicate').entries[0]!.definition)
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  await page.getByRole('link').filter({ has: page.getByRole('heading', { name: /^dedicate\b/ }) }).click()
  await expect(page).toHaveURL(/\/words\/[\w-]+$/)
}

test('MW forms persist, related words look up their own Learners content and keep independent cards/history', async ({ page }) => {
  await setup(page)
  const lookups: string[] = []
  await page.route('**/api/dictionary?**', route => {
    const lemma = new URL(route.request().url()).searchParams.get('word')!
    lookups.push(lemma)
    return route.fulfill({ json: fixture(lemma) })
  })
  await addBase(page)
  const baseUrl = page.url()
  const region = page.getByRole('region', { name: '词族参考' })
  await expect(region.getByText('past and past participle', { exact: true })).toBeVisible()
  await page.reload()
  await expect(region.getByRole('button', { name: '单独收藏 dedication', exact: true })).toBeVisible()
  await expect(region.getByText(credit.name, { exact: true })).toHaveCount(3)
  await page.goto('/study?mode=spelling')
  await page.getByRole('button', { name: '开始练习' }).click()
  await page.getByLabel('英文拼写', { exact: true }).fill('dedicate')
  await page.getByRole('button', { name: '检查拼写' }).click()
  await page.getByRole('button', { name: /Good/ }).click()
  await expect(page.getByText('已保存 1 次复习')).toBeVisible()
  await page.goto(baseUrl)
  await region.getByRole('button', { name: '单独收藏 dedicated', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel('英文单词')).toHaveValue('dedicated')
  await expect(dialog.getByLabel('简单英文解释')).toHaveValue(fixture('dedicated').entries[0]!.definition)
  await expect(dialog.getByLabel(/^英文例句/)).toHaveValue('She is a dedicated game developer.')
  expect(lookups).toEqual(['dedicate', 'dedicated'])
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  await expect(page.getByRole('heading', { name: 'dedicated', exact: true })).toBeVisible()
  await expect(page.getByRole('article')).toHaveCount(3)
  await expect(page.getByRole('article').getByText('0 次', { exact: true })).toHaveCount(3)
  await page.getByRole('button', { name: '查看已收藏 dedicate', exact: true }).click()
  await expect(page).toHaveURL(baseUrl)
  await expect(page.getByRole('article').filter({ has: page.getByRole('heading', { name: '拼写训练' }) }).getByText('1 次')).toBeVisible()
  await region.getByRole('button', { name: '查看已收藏 dedicated', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'dedicated', exact: true })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(lookups).toHaveLength(2)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.goto('/settings')
  const downloading = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 JSON 备份' }).click()
  const backup = JSON.parse(await readFile((await (await downloading).path())!, 'utf8'))
  expect(backup.words).toHaveLength(2)
  expect(backup.cards).toHaveLength(6)
  expect(backup.events).toHaveLength(1)
  expect(backup.words.every((word: { enrichment: { wordForms: unknown[] } }) => word.enrichment.wordForms.length === 0)).toBe(true)
})

test('refreshing an old Collegiate word replaces old dictionary senses with Learners and preserves personal senses', async ({ page }) => {
  await setup(page)
  let product = 'Collegiate'
  await page.route('**/api/dictionary?**', route => {
    const result = fixture('dedicate', product)
    if (product === 'Collegiate') {
      result.entries[0]!.definition = 'To consecrate to a sacred use.'
      result.entries[0]!.phonetic = 'ˈde-di-ˌkāt'
      result.entries[0]!.enrichment.pronunciation = { source: 'merriam-webster', product: 'collegiate', entryId: 'dedicate', dialect: 'en-US', notation: 'mw', transcription: 'ˈde-di-ˌkāt', recordingUrl: 'https://media.merriam-webster.com/audio/prons/en/us/mp3/d/dedica01.mp3' }
      result.entries[0]!.enrichment.sources.phonetic = { ...credit, name: 'Merriam-Webster Collegiate Dictionary' }
      result.entries.push({ ...structuredClone(result.entries[0]!), id: 'old-secondary', definition: 'To set apart formally.' })
    }
    return route.fulfill({ json: result })
  })
  await page.goto('/words')
  await page.getByRole('button', { name: '添加单词', exact: true }).first().click()
  let dialog = page.getByRole('dialog')
  await dialog.getByLabel('英文单词').fill('dedicate')
  await expect(dialog.getByLabel('词义 2 英文释义')).toHaveValue('To set apart formally.')
  await dialog.getByLabel(/^英文例句/).fill('I dedicate my weekends to building games.')
  await dialog.getByLabel(/^例句翻译/).fill('我将周末用于开发游戏。')
  await dialog.getByRole('button', { name: '添加另一个词义' }).click()
  await dialog.getByLabel('词义 3 英文释义').fill('My personal learning note.')
  await dialog.getByLabel('词义 3 英文例句').fill('I dedicate time to my game project.')
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  await page.getByRole('link').filter({ has: page.getByRole('heading', { name: /^dedicate\b/ }) }).click()
  product = 'Learners'
  await page.getByRole('button', { name: '编辑单词' }).click()
  dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: '重新查词', exact: true }).click()
  await expect(dialog.getByLabel('简单英文解释')).toHaveValue(fixture('dedicate').entries[0]!.definition)
  await expect(dialog.getByLabel(/^英文例句/)).toHaveValue('I dedicate my weekends to building games.')
  await expect(dialog.getByLabel(/^例句翻译/)).toHaveValue('我将周末用于开发游戏。')
  await expect(dialog.getByLabel('发音标注')).toHaveValue('ˈde-di-ˌkāt')
  await expect(dialog.getByLabel('词义 2 英文释义')).toHaveValue('My personal learning note.')
  await expect(dialog.getByLabel('词义 3 英文释义')).toHaveCount(0)
  await dialog.getByRole('button', { name: '保存修改' }).click()
  await expect(dialog).not.toBeVisible()
  await expect(page.getByText('To set apart formally.', { exact: true })).toHaveCount(0)
  await page.getByRole('region', { name: '词义 2', exact: true }).getByRole('button', { name: '展开简单英文释义' }).click()
  await expect(page.getByText('My personal learning note.', { exact: true })).toBeVisible()
  await expect(page.getByText(credit.name, { exact: true }).first()).toBeVisible()
})

test('commuter is tested on its own; family references stay hidden until reveal and only explicitly saved words get cards', async ({ page }) => {
  await setup(page)
  const lookups: string[] = []
  await page.route('**/api/dictionary?**', route => {
    const lemma = new URL(route.request().url()).searchParams.get('word')!
    lookups.push(lemma)
    const commuter = lemma === 'commuter'
    const result = fixture(lemma)
    const entry = result.entries[0]!
    entry.partOfSpeech = commuter ? 'noun' : 'verb'
    entry.meaningZh = commuter ? '通勤者' : '通勤；往返于家和工作地点'
    entry.definition = commuter ? 'A person who travels to work regularly.' : 'To travel regularly between home and work.'
    entry.exampleText = commuter ? 'The train is full of commuters.' : 'I commute by bus.'
    entry.exampleTranslation = commuter ? '火车上坐满了通勤者。' : '我坐公交上下班。'
    result.wordForms = commuter ? [
      { lemma: 'commute', relation: 'base', partOfSpeech: 'verb', label: '', source: credit },
      { lemma: 'commuters', relation: 'inflection', partOfSpeech: 'noun', label: 'plural', source: credit },
    ] : [] // The inverse link must remain useful even when this lookup omits forms.
    entry.enrichment.wordForms = result.wordForms
    return route.fulfill({ json: result })
  })
  await page.route('**/api/pronunciation?**', route => route.fulfill({ json: { choices: [], warnings: [] } }))
  await page.goto('/words')
  await page.getByRole('button', { name: '添加单词', exact: true }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('英文单词').fill('commuter')
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('通勤者')
  await expect(dialog.getByLabel('英文单词')).toHaveValue('commuter')
  await expect(dialog.getByRole('region', { name: '词族参考' }).getByText('plural', { exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  const initial = await snapshot(page)
  expect(initial.words.map(word => word.lemma)).toEqual(['commuter'])
  expect(initial.cards).toHaveLength(3)
  expect(initial.events).toHaveLength(0)
  expect(lookups).toEqual(['commuter'])

  const family = page.getByRole('region', { name: '词族参考' })
  await page.goto('/study?mode=recognition')
  await page.getByRole('button', { name: '开始练习' }).click()
  await expect(family).toHaveCount(0)
  await page.getByRole('button', { name: '显示答案', exact: true }).click()
  await expect(family.getByText('commute', { exact: true })).toBeVisible()
  await page.goto('/study?mode=listening')
  await page.getByRole('button', { name: '开始练习' }).click()
  await expect(family).toHaveCount(0)
  await expect(page.getByText('commute', { exact: true })).toHaveCount(0)
  await page.goto('/study?mode=spelling')
  await page.getByRole('button', { name: '开始练习' }).click()
  await expect(family).toHaveCount(0)
  await expect(page.getByRole('heading', { name: '通勤者', exact: true })).toBeVisible()
  await page.getByLabel('英文拼写', { exact: true }).fill('commute')
  await page.getByRole('button', { name: '检查拼写' }).click()
  await expect(page.getByText('这次还没拼对')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'commuter', exact: true })).toBeVisible()
  await expect(family.getByRole('button', { name: '单独收藏 commute', exact: true })).toBeVisible()
  await expect(family.getByRole('button', { name: '单独收藏 commuters', exact: true })).toBeVisible()
  expect(await snapshot(page)).toEqual(initial)

  await family.getByRole('button', { name: '单独收藏 commute', exact: true }).click()
  await expect(dialog.getByLabel('简单英文解释')).toHaveValue('To travel regularly between home and work.')
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  expect(await snapshot(page)).toEqual(initial)
  await family.getByRole('button', { name: '单独收藏 commute', exact: true }).click()
  await expect(dialog.getByLabel('简单英文解释')).toHaveValue('To travel regularly between home and work.')
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  await expect(page).toHaveURL(/\/study\?mode=spelling$/)
  await expect(page.getByRole('heading', { name: 'commuter', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /Good|Easy|Hard/ })).toHaveCount(0)
  const collected = await snapshot(page)
  expect(collected.words.map(word => word.lemma).sort()).toEqual(['commute', 'commuter'])
  expect(collected.cards).toHaveLength(6)
  expect(collected.cards.filter(card => card.wordId === initial.words[0]!.id)).toEqual(initial.cards)
  expect(collected.events).toEqual([])

  await family.getByRole('button', { name: '查看已收藏 commute', exact: true }).click()
  const preview = page.getByRole('region', { name: '已收藏词参考' })
  await expect(preview.getByRole('heading', { name: '通勤；往返于家和工作地点', exact: true })).toBeVisible()
  await preview.getByRole('button', { name: '收起参考', exact: true }).click()
  expect(await snapshot(page)).toEqual(collected)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.getByRole('button', { name: /Again/ }).click()
  await expect(page.getByText('已保存 1 次复习')).toBeVisible()
  const reviewed = await snapshot(page)
  expect(reviewed.events).toHaveLength(1)
  expect(reviewed.events[0]).toMatchObject({ answerText: 'commute', isCorrect: false, rating: 1 })
  const base = reviewed.words.find(word => word.lemma === 'commute')!
  expect(reviewed.cards.filter(card => card.wordId === base.id)).toEqual(collected.cards.filter(card => card.wordId === base.id))
  await page.goto(`/words/${base.id}`)
  await page.reload()
  await expect(family.getByRole('button', { name: '查看已收藏 commuter', exact: true })).toBeVisible()
  await expect(family.getByText('通勤者', { exact: true })).toBeVisible()
  await expect(page.getByRole('article').getByText('0 次', { exact: true })).toHaveCount(3)
})
