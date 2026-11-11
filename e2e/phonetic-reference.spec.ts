import { expect, test } from './fixtures'
import type { Page } from '@playwright/test'
import { handlePronunciation } from '../server/pronunciation'
import { lookupFixture } from '../tests/fixtures/dictionary'

type Scenario = 'full' | 'audio-only' | 'none'
const reference = { lemma: 'commuter', notation: 'mw', transcription: 'kə-ˈmyü-tər' }
const baseRecording = 'https://media.merriam-webster.com/audio/prons/en/us/mp3/c/commut01.mp3'
const derivedRecording = 'https://media.merriam-webster.com/audio/prons/en/us/mp3/c/commut02.mp3'

async function setup(page: Page, scenario: Scenario, gate?: Promise<void>) {
  const state = { generations: 0, lookups: [] as string[] }
  await page.addInitScript(() => {
    if (!localStorage.getItem('wordforge-preferences-v1')) localStorage.setItem('wordforge-preferences-v1', JSON.stringify({ pronunciationSource: 'merriam-webster', audioMode: 'prefer-recording' }))
    const recordings: string[] = [], speeches: string[] = []
    Reflect.set(window, '__recordings', recordings)
    Reflect.set(window, '__speeches', speeches)
    Object.defineProperty(window, 'Audio', { value: class {
      src = ''; onended: (() => void) | null = null; onerror = null
      pause() {} load() {} removeAttribute() {}
      async play() { if (this.src.startsWith('data:')) return; recordings.push(this.src); setTimeout(() => this.onended?.(), 10) }
    } })
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: class {
      text: string; lang = ''; rate = 1; onend: (() => void) | null = null
      constructor(text: string) { this.text = text }
    } })
    Object.defineProperty(window, 'speechSynthesis', { value: {
      cancel() {}, resume() {}, getVoices: () => [],
      speak(u: { text: string; onend: (() => void) | null }) { speeches.push(u.text); setTimeout(() => u.onend?.(), 10) },
    } })
  })
  await page.route('**/api/audio-download?**', route => route.fulfill({ json: { merriamWebster: false } }))
  await page.route('**/api/learning-content?capabilities=1', route => route.fulfill({ json: { configured: true, model: 'test-phonetic', promptVersion: 'mw-test-v1' } }))
  await page.route('**/api/learning-content', async route => {
    const body = route.request().postDataJSON()
    if (body.task !== 'mw-phonetic') return route.fulfill({ json: {
      senses: body.senses.map((sense: Record<string, unknown>) => ({ ...sense, priority: 'core' })),
      model: 'test-phonetic', promptVersion: 'mw-test-v1',
    } })
    expect(body).toEqual({ lemma: 'commuter', senses: [], task: 'mw-phonetic' })
    state.generations++
    if (gate) await gate
    await route.fulfill({ json: { senses: [], phonetic: reference, model: 'test-phonetic', promptVersion: 'mw-test-v1' } }).catch(() => undefined)
  })
  await page.route('**/api/dictionary?**', route => {
    const lemma = new URL(route.request().url()).searchParams.get('word')!
    const entry = structuredClone(lookupFixture.entries[0]!)
    Object.assign(entry, { id: lemma, lemma, partOfSpeech: 'noun', meaningZh: lemma === 'commuter' ? '通勤者' : '通勤', phonetic: '', definition: 'A person who travels to work regularly.', exampleText: 'The train is full of commuters.', exampleTranslation: '火车上坐满了通勤者。' })
    entry.enrichment = { lemma, entryId: lemma, sources: {}, wordForms: lemma === 'commuter' ? [{ lemma: 'commute', relation: 'base', partOfSpeech: 'verb', label: '', source: { name: 'Merriam-Webster Learners Dictionary', url: 'https://dictionaryapi.com/', exportable: false } }] : [] }
    return route.fulfill({ json: { entries: [entry], warnings: [], wordForms: entry.enrichment.wordForms } })
  })
  await page.route('**/api/pronunciation?**', async route => {
    state.lookups.push(new URL(route.request().url()).searchParams.get('word')!)
    const raw = [{ meta: { id: 'commute' }, fl: 'verb', hwi: { hw: 'com*mute', prs: [{ mw: 'kə-ˈmyüt', sound: { audio: 'commut01' } }] },
      uros: [{ ure: 'com*mut*er', fl: 'noun', prs: scenario === 'none' ? [] : [{ mw: scenario === 'full' ? reference.transcription : '-tər', sound: { audio: 'commut02' } }] }],
    }]
    const response = await handlePronunciation(new Request(route.request().url()), { MERRIAM_WEBSTER_API_KEY: 'test-key' }, async () => Response.json(raw))
    await route.fulfill({ status: response.status, json: await response.json() })
  })
  return state
}
async function openEditor(page: Page) {
  await page.goto('/words')
  await page.getByRole('button', { name: '添加单词', exact: true }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('英文单词').fill('commuter')
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('通勤者')
  return dialog
}
async function counts(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => { const req = indexedDB.open('wordforge-v1', 1); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error) })
    try {
      const tx = db.transaction(['words', 'cards', 'events'])
      return await Promise.all(['words', 'cards', 'events'].map(store => new Promise<number>((resolve, reject) => { const req = tx.objectStore(store).count(); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error) })))
    } finally { db.close() }
  })
}

for (const scenario of ['full', 'audio-only', 'none'] as const) test(`commuter ${scenario}: retains its own audio, labels MW/AI accurately, and previews unsaved commute separately`, async ({ page }) => {
  const state = await setup(page, scenario)
  const dialog = await openEditor(page)
  await expect(dialog.getByLabel('发音标注')).toHaveValue(reference.transcription)
  await expect(dialog.getByRole('button', { name: '添加到词库' })).toBeEnabled()
  expect(state.generations).toBe(scenario === 'full' ? 0 : 1)
  if (scenario !== 'full') await expect(dialog.getByText('AI 参考标注 · MW 规则（非词典原文）', { exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  await page.getByRole('link').filter({ has: page.getByRole('heading', { name: /^commuter/ }) }).click()
  await expect(page).toHaveURL(/\/words\/[\w-]+$/)
  await page.reload()
  if (scenario !== 'full') await expect(page.getByText('AI 参考标注 · MW 规则（非词典原文）', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '编辑单词', exact: true }).click()
  await expect(dialog.getByLabel('音标与真人发音来源')).toHaveValue('merriam-webster')
  await dialog.getByRole('button', { name: '重新查词', exact: true }).click()
  await expect(dialog.getByRole('button', { name: '保存修改', exact: true })).toBeEnabled()
  await expect(dialog.getByLabel('发音标注')).toHaveValue(reference.transcription)
  await dialog.getByRole('button', { name: '保存修改', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  await page.getByRole('button', { name: '播放发音', exact: true }).click()
  await expect(page.getByRole('button', { name: '播放发音', exact: true })).toBeEnabled()
  expect(await page.evaluate(() => Reflect.get(window, '__recordings'))).toEqual(scenario === 'none' ? [] : [derivedRecording])
  expect(await page.evaluate(() => Reflect.get(window, '__speeches'))).toEqual(scenario === 'none' ? ['commuter'] : [])
  expect(state.lookups).toEqual(['commuter'])
  const family = page.getByRole('region', { name: '词族参考' })
  await family.getByLabel('查看 commute 的发音').click()
  await expect(family.getByText('kə-ˈmyüt', { exact: false }).first()).toBeVisible()
  await family.getByRole('button', { name: '播放 commute 发音', exact: true }).click()
  await expect(family.getByRole('button', { name: '播放 commute 发音', exact: true })).toBeEnabled()
  expect((await page.evaluate(() => Reflect.get(window, '__recordings'))).at(-1)).toBe(baseRecording)
  expect(state.lookups).toEqual(['commuter', 'commute'])
  expect(await counts(page)).toEqual([1, 3, 0])
  await page.goto('/study?mode=spelling')
  await page.getByRole('button', { name: '开始练习' }).click()
  await expect(page.getByText(reference.transcription, { exact: true })).toHaveCount(0)
  await page.getByLabel('英文拼写', { exact: true }).fill('commuter')
  await page.getByRole('button', { name: '检查拼写' }).click()
  await expect(page.getByText(reference.transcription, { exact: false }).first()).toBeVisible()
  if (scenario !== 'full') await expect(page.getByText('AI 参考标注 · MW 规则（非词典原文）', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('an AI reference is cached across a closed draft and reload without collecting the word', async ({ page }) => {
  const state = await setup(page, 'none')
  let dialog = await openEditor(page)
  await expect(dialog.getByLabel('发音标注')).toHaveValue(reference.transcription)
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  await page.reload()
  dialog = await openEditor(page)
  await expect(dialog.getByLabel('发音标注')).toHaveValue(reference.transcription)
  expect(state.generations).toBe(1)
  expect(await counts(page)).toEqual([0, 0, 0])
})

for (const edit of ['transcription', 'word'] as const) test(`a pending AI reference preserves a changed ${edit}`, async ({ page }) => {
  let release = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  const state = await setup(page, 'none', gate)
  const dialog = await openEditor(page)
  await expect.poll(() => state.generations).toBe(1)
  if (edit === 'transcription') await dialog.getByLabel('发音标注').fill('my own transcription')
  else await dialog.getByLabel('英文单词').fill('commute')
  release()
  await expect(dialog.getByLabel('发音标注')).toHaveValue(edit === 'transcription' ? 'my own transcription' : 'kə-ˈmyüt')
  await expect(dialog.getByRole('button', { name: '添加到词库' })).toBeEnabled()
  await expect(dialog.getByText('AI 参考标注 · MW 规则（非词典原文）', { exact: true })).toHaveCount(0)
})

for (const failure of ['unconfigured', 'unavailable'] as const) test(`AI ${failure} preserves an existing MW recording and permits saving without a transcription`, async ({ page }) => {
  const state = await setup(page, 'audio-only')
  if (failure === 'unconfigured') await page.route('**/api/learning-content?capabilities=1', route => route.fulfill({ json: { configured: false, model: 'test-phonetic', promptVersion: 'mw-test-v1' } }))
  else await page.route('**/api/learning-content', route => route.request().postDataJSON().task === 'mw-phonetic'
    ? route.fulfill({ status: 502, json: { error: 'DeepSeek 暂时无法连接，请稍后重试。' } }) : route.fallback())
  const dialog = await openEditor(page)
  await expect(dialog.getByText('Merriam-Webster 美式真人录音', { exact: true })).toBeVisible()
  await expect(dialog.getByRole('button', { name: '添加到词库' })).toBeEnabled()
  await expect(dialog.getByLabel('发音标注')).toHaveValue('')
  if (failure === 'unavailable') await expect(dialog.getByRole('alert')).toContainText('DeepSeek 暂时无法连接')
  expect(state.generations).toBe(0)
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  expect(await counts(page)).toEqual([1, 3, 0])
})
