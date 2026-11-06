import { expect, test } from '@playwright/test'
import { lookupFixture } from '../tests/fixtures/dictionary'

const choices = [
  { id: 'mw:1', label: 'meditate · ˈme-də-ˌtāt · 真人录音', pronunciation: { source: 'merriam-webster', entryId: 'meditate', dialect: 'en-US', notation: 'mw', transcription: 'ˈme-də-ˌtāt', recordingUrl: 'https://media.merriam-webster.com/audio/prons/en/us/mp3/m/medita01.mp3', recordingSourceUrl: 'https://www.merriam-webster.com/dictionary/meditate' }, credit: { name: 'Merriam-Webster', url: 'https://www.merriam-webster.com/dictionary/meditate' } },
  { id: 'mw:2', label: 'meditate · second pronunciation · 真人录音', pronunciation: { source: 'merriam-webster', entryId: 'meditate', dialect: 'en-US', notation: 'mw', transcription: 'second pronunciation', recordingUrl: 'https://media.merriam-webster.com/audio/prons/en/us/mp3/m/medita02.mp3', recordingSourceUrl: 'https://www.merriam-webster.com/dictionary/meditate' }, credit: { name: 'Merriam-Webster', url: 'https://www.merriam-webster.com/dictionary/meditate' } },
]

async function editor(page: import('@playwright/test').Page, fixture = lookupFixture) {
  await page.route('**/api/dictionary?**', route => route.fulfill({ json: fixture }))
  await page.goto('/words')
  await page.getByRole('button', { name: '添加单词', exact: true }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('英文单词').fill(fixture.entries[0]!.lemma)
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue(fixture.entries[0]!.meaningZh)
  return dialog
}

test('default source and playback strategy persist; new words query the selected provider', async ({ page }) => {
  await page.route('**/api/pronunciation?**', route => {
    expect(new URL(route.request().url()).searchParams.get('source')).toBe('merriam-webster')
    return route.fulfill({ json: { choices, warnings: [] } })
  })
  await page.goto('/settings')
  await page.getByLabel('默认音标与录音来源').selectOption('merriam-webster')
  await page.getByLabel('发音播放策略').selectOption('recording-only')
  await page.reload()
  await expect(page.getByLabel('默认音标与录音来源')).toHaveValue('merriam-webster')
  await expect(page.getByLabel('发音播放策略')).toHaveValue('recording-only')
  await expect(page.getByText('此浏览器不支持系统合成语音；有可用真人录音的单词仍可播放。')).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const dialog = await editor(page)
  await expect(dialog.getByLabel('发音标注')).toHaveValue('ˈme-də-ˌtāt')
  await expect(dialog.getByText('Merriam-Webster 美式真人录音', { exact: true })).toBeVisible()
})

test('a word can switch paired source and variant, persist it, and retain its meaning and cards', async ({ page }) => {
  const dialog = await editor(page)
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  await page.goto('/study?mode=spelling')
  await page.getByRole('button', { name: '开始练习' }).click()
  await page.getByLabel('英文拼写', { exact: true }).fill('meditate')
  await page.getByRole('button', { name: '检查拼写' }).click()
  await page.getByRole('button', { name: /Good/ }).click()
  await expect(page.getByText('已保存 1 次复习')).toBeVisible()
  await page.goto('/words')
  await page.getByRole('link').filter({ has: page.getByRole('heading', { name: /^meditate/ }) }).click()
  await expect(page).toHaveURL(/\/words\/[\w-]+$/)
  await page.getByRole('button', { name: '编辑单词' }).click()
  await page.route('**/api/pronunciation?**', route => route.fulfill({ json: { choices, warnings: [] } }))
  const editing = page.getByRole('dialog')
  await editing.getByLabel('音标与真人发音来源').selectOption('merriam-webster')
  await expect(editing.getByLabel('发音标注')).toHaveValue('ˈme-də-ˌtāt')
  await editing.getByLabel('选择配套读音').selectOption('mw:2')
  await expect(editing.getByLabel('发音标注')).toHaveValue('second pronunciation')
  await editing.getByRole('button', { name: '保存修改' }).click()
  await expect(editing).not.toBeVisible()
  await page.reload()
  await expect(page.getByText('second pronunciation', { exact: false }).first()).toBeVisible()
  await expect(page.getByRole('heading', { name: '冥想；沉思', exact: true })).toBeVisible()
  await expect(page.getByText('Merriam-Webster 标注 · 发音来源见下方')).toBeVisible()
  await expect(page.getByText('Merriam-Webster 美式真人录音', { exact: true })).toBeVisible()
  await expect(page.getByText('0 次', { exact: true })).toHaveCount(2)
  await expect(page.getByRole('article').filter({ has: page.getByRole('heading', { name: '拼写训练' }) }).getByText('1 次', { exact: true })).toBeVisible()
})

test('missing credentials preserve current pronunciation and allow switching back', async ({ page }) => {
  const dialog = await editor(page)
  await page.route('**/api/pronunciation?**', route => route.fulfill({ status: 503, json: { error: 'Merriam-Webster 尚未配置。请在服务器设置 MERRIAM_WEBSTER_API_KEY。' } }))
  await dialog.getByLabel('音标与真人发音来源').selectOption('merriam-webster')
  await expect(dialog.getByRole('alert')).toContainText('MERRIAM_WEBSTER_API_KEY')
  await expect(dialog.getByLabel('发音标注')).toHaveValue('/ˈmɛ.dɪˌteɪt/')
  await expect(dialog.getByText('Wiktionary 美式真人录音', { exact: true })).toBeVisible()
  await page.unroute('**/api/pronunciation?**')
  const original = lookupFixture.entries[0]!
  await page.route('**/api/pronunciation?**', route => route.fulfill({ json: { choices: [{ id: 'wiki', label: 'Wiktionary', pronunciation: original.enrichment.pronunciation, credit: original.enrichment.sources.phonetic }], warnings: [] } }))
  await dialog.getByLabel('音标与真人发音来源').selectOption('wiktionary')
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await expect(dialog.getByText('已换成此来源的配套音标和录音，保存后生效。')).toBeVisible()
})

test('pronunciation source can still be changed when the meaning service is unavailable', async ({ page }) => {
  await page.route('**/api/dictionary?**', route => route.fulfill({ status: 502, json: { error: 'Wiktionary（Kaikki）暂时无法连接。' } }))
  await page.route('**/api/pronunciation?**', route => route.fulfill({ json: { choices, warnings: [] } }))
  await page.goto('/words')
  await page.getByRole('button', { name: '添加单词', exact: true }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('英文单词').fill('meditate')
  await dialog.getByLabel('英文单词').press('Enter')
  await expect(dialog.getByRole('alert')).toContainText('Kaikki')
  await dialog.getByLabel('音标与真人发音来源').selectOption('merriam-webster')
  await expect(dialog.getByLabel('发音标注')).toHaveValue('ˈme-də-ˌtāt')
  await expect(dialog.getByText('Merriam-Webster 美式真人录音', { exact: true })).toBeVisible()
})

test('a stale source response cannot attach audio to a different word', async ({ page }) => {
  let release = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  const dialog = await editor(page)
  await page.route('**/api/pronunciation?**', async route => { await gate; await route.fulfill({ json: { choices, warnings: [] } }).catch(() => undefined) })
  await dialog.getByLabel('音标与真人发音来源').selectOption('merriam-webster')
  await expect(dialog.getByRole('button', { name: '正在查询读音…' })).toBeVisible()
  await dialog.getByLabel('英文单词').fill('forge')
  release()
  await expect(dialog.getByLabel('发音标注')).toHaveValue('')
  await expect(dialog.getByText('Merriam-Webster 美式真人录音', { exact: true })).toHaveCount(0)
})

test('a pending source query preserves a transcription edited by the user', async ({ page }) => {
  let release = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  const dialog = await editor(page)
  await page.route('**/api/pronunciation?**', async route => { await gate; await route.fulfill({ json: { choices, warnings: [] } }) })
  await dialog.getByLabel('音标与真人发音来源').selectOption('merriam-webster')
  await expect(dialog.getByRole('button', { name: '正在查询读音…' })).toBeVisible()
  await dialog.getByLabel('发音标注').fill('my own transcription')
  release()
  await expect(dialog.getByText('查询期间你修改了音标，已保留修改；可从读音列表重新选择。')).toBeVisible()
  await expect(dialog.getByLabel('发音标注')).toHaveValue('my own transcription')
  await expect(dialog.getByText('Merriam-Webster 美式真人录音', { exact: true })).toHaveCount(0)
  await dialog.getByLabel('选择配套读音').selectOption('mw:1')
  await expect(dialog.getByLabel('发音标注')).toHaveValue('ˈme-də-ˌtāt')
})

test('collegiate explains its unmatched IPA and can switch directly to paired MW audio without losing reviews', async ({ page }) => {
  const fixture = structuredClone(lookupFixture)
  const entry = fixture.entries[0]!
  Object.assign(entry, { lemma: 'collegiate', meaningZh: '大学的；学院的', phonetic: '/kəˈliːd͡ʒi.ət/' })
  entry.enrichment.lemma = 'collegiate'
  entry.enrichment.pronunciation = { source: 'wiktionary', entryId: 'collegiate', dialect: 'unspecified', notation: 'ipa', transcription: entry.phonetic }
  const mw = { source: 'merriam-webster', product: 'collegiate', entryId: 'collegiate', dialect: 'en-US', notation: 'mw', transcription: 'kə-ˈlē-jət', recordingUrl: 'https://media.merriam-webster.com/audio/prons/en/us/mp3/c/colleg05.mp3', recordingSourceUrl: 'https://www.merriam-webster.com/dictionary/collegiate' }
  await page.route('**/api/audio-download?**', route => route.fulfill({ json: { merriamWebster: false } }))
  await page.route('**/api/pronunciation?**', route => route.fulfill({ json: { choices: [
    { id: 'without-audio', label: '无录音', pronunciation: { ...mw, transcription: '-jē-ət', recordingUrl: undefined }, credit: { name: 'Merriam-Webster', url: mw.recordingSourceUrl } },
    { id: 'with-audio', label: '配套真人录音', pronunciation: mw, credit: { name: 'Merriam-Webster', url: mw.recordingSourceUrl } },
  ], warnings: [] } }))
  await page.addInitScript(() => {
    const recordings: string[] = []
    Reflect.set(window, '__pairedRecordings', recordings)
    Object.defineProperty(window, 'Audio', { value: class {
      src = ''; onended: (() => void) | null = null; onerror = null
      pause() {} load() {} removeAttribute() {}
      async play() { recordings.push(this.src); setTimeout(() => this.onended?.(), 10) }
    } })
  })
  const dialog = await editor(page, fixture)
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  await page.goto('/study?mode=spelling')
  await page.getByRole('button', { name: '开始练习' }).click()
  await page.getByLabel('英文拼写', { exact: true }).fill('collegiate')
  await page.getByRole('button', { name: '检查拼写' }).click()
  await page.getByRole('button', { name: /Good/ }).click()
  await expect(page.getByText('已保存 1 次复习')).toBeVisible()
  await page.goto('/words')
  await page.getByRole('link').filter({ has: page.getByRole('heading', { name: /^collegiate/ }) }).click()
  await expect(page.getByText(/没有可确认的配套美式录音/)).toBeVisible()
  await expect(page.getByText(/IPA · Wiktionary · 美式变体未确认/)).toBeVisible()
  await page.getByRole('button', { name: '换用 MW 音标与真人录音' }).click()
  await expect(page.getByText('kə-ˈlē-jət', { exact: false }).first()).toBeVisible()
  await expect(page.getByText('Merriam-Webster 美式真人录音', { exact: true })).toBeVisible()
  await expect(page.getByText(/没有可确认的配套美式录音/)).toHaveCount(0)
  await page.reload()
  await expect(page.getByText('kə-ˈlē-jət', { exact: false }).first()).toBeVisible()
  await page.getByRole('button', { name: '播放发音', exact: true }).click()
  await expect(page.getByRole('button', { name: '播放发音', exact: true })).toBeEnabled()
  expect(await page.evaluate(() => Reflect.get(window, '__pairedRecordings'))).toEqual([mw.recordingUrl])
  await expect(page.getByRole('heading', { name: '大学的；学院的', exact: true })).toBeVisible()
  await expect(page.getByRole('article')).toHaveCount(3)
  await expect(page.getByRole('article').filter({ has: page.getByRole('heading', { name: '拼写训练' }) }).getByText('1 次', { exact: true })).toBeVisible()
})

test('a failed direct MW source switch preserves the existing pronunciation and allows retry', async ({ page }) => {
  const dialog = await editor(page)
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  await page.goto('/words')
  await page.getByRole('link').filter({ has: page.getByRole('heading', { name: /^meditate/ }) }).click()
  let attempts = 0
  await page.route('**/api/pronunciation?**', route => ++attempts === 1
    ? route.fulfill({ status: 502, json: { error: '发音查询暂时不可用，请重试。' } })
    : route.fulfill({ json: { choices, warnings: [] } }))
  await page.getByRole('button', { name: '换用 MW 音标与真人录音' }).click()
  await expect(page.getByRole('alert')).toContainText('请重试')
  await expect(page.getByText('Wiktionary 美式真人录音', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '换用 MW 音标与真人录音' }).click()
  await expect(page.getByText('Merriam-Webster 美式真人录音', { exact: true })).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})
