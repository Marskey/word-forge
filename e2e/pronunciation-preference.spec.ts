import { expect, test } from './fixtures'
import { handleLookup } from '../server/lookup'
import { handlePronunciation } from '../server/pronunciation'
import { rawMeditate, rawSentences } from '../tests/fixtures/dictionary'

for (const scenario of ['recording', 'missing', 'unavailable'] as const) test(`preferred MW source: ${scenario}; alternate audio is fetched only on request`, async ({ page }) => {
  const upstreamRequests: string[] = []
  const pronunciationRequests: string[] = []
  let audioRequests = 0
  const env = { MERRIAM_WEBSTER_API_KEY: 'test-key' }
  const fetcher: typeof fetch = async input => {
    const url = new URL(String(input))
    upstreamRequests.push(url.hostname)
    if (url.hostname === 'www.dictionaryapi.com') {
      if (scenario === 'unavailable') throw new Error('upstream unavailable')
      return Response.json([{ meta: { id: 'meditate' }, fl: 'verb', shortdef: ['to think quietly'],
        hwi: { hw: 'med*i*tate', prs: scenario === 'missing' ? [] : [{ mw: 'ˈme-də-ˌtāt', sound: { audio: 'medita01' } }] } }])
    }
    if (url.hostname === 'kaikki.org') return Response.json(rawMeditate)
    if (url.hostname === 'api.tatoeba.org') return Response.json(rawSentences)
    throw new Error('Unexpected upstream')
  }
  await page.route('**/api/learning-content?capabilities=1', route => route.fulfill({ json: { configured: false } }))
  await page.route('**/api/dictionary?**', async route => {
    expect(new URL(route.request().url()).searchParams.get('pronunciationSource')).toBe('merriam-webster')
    const response = await handleLookup(new Request(route.request().url()), fetcher, env)
    await route.fulfill({ status: response.status, json: await response.json() })
  })
  await page.route('**/api/pronunciation?**', async route => {
    const source = new URL(route.request().url()).searchParams.get('source')!
    pronunciationRequests.push(source)
    const response = await handlePronunciation(new Request(route.request().url()), env, fetcher)
    await route.fulfill({ status: response.status, json: await response.json() })
  })
  await page.route('**/api/audio-download?**', route => {
    if (new URL(route.request().url()).searchParams.get('capabilities') !== '1') audioRequests++
    return route.fulfill({ json: { merriamWebster: false } })
  })
  await page.goto('/settings')
  await page.getByLabel('首选音标与录音来源').selectOption('merriam-webster')
  await page.reload()
  await expect(page.getByLabel('首选音标与录音来源')).toHaveValue('merriam-webster')
  await page.goto('/words')
  await page.getByRole('button', { name: '添加单词', exact: true }).first().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel('音标与真人发音来源')).toHaveValue('merriam-webster')
  await dialog.getByLabel('英文单词').fill('meditate')
  await expect(dialog.getByLabel('简单英文解释')).not.toHaveValue('')
  if (scenario === 'recording') {
    await expect(dialog.getByLabel('发音标注')).toHaveValue('ˈme-də-ˌtāt')
    await expect(dialog.getByText('Merriam-Webster 美式真人录音', { exact: true })).toBeVisible()
    expect(upstreamRequests.filter(host => host === 'kaikki.org')).toHaveLength(0)
    await expect(dialog.getByRole('button', { name: '改用 Wiktionary 查询' })).toHaveCount(0)
  } else {
    const alternate = dialog.getByRole('button', { name: '改用 Wiktionary 查询' })
    await expect(alternate).toBeVisible()
    await expect(dialog.getByLabel('发音标注')).toHaveValue('')
    await expect(dialog.getByText('Wiktionary 美式真人录音', { exact: true })).toHaveCount(0)
    await expect(dialog.getByLabel('音标与真人发音来源')).toHaveValue('merriam-webster')
    expect(pronunciationRequests).toEqual([])
    expect(audioRequests).toBe(0)
    if (scenario === 'missing') expect(upstreamRequests.filter(host => host === 'kaikki.org')).toHaveLength(0)
    await alternate.click()
    await expect(dialog.getByLabel('音标与真人发音来源')).toHaveValue('wiktionary')
    await expect(dialog.getByLabel('发音标注')).toHaveValue('/ˈmɛ.dɪˌteɪt/')
    await expect(dialog.getByText('Wiktionary 美式真人录音', { exact: true })).toBeVisible()
    expect(pronunciationRequests).toEqual(['wiktionary'])
    await dialog.getByRole('button', { name: '关闭', exact: true }).click()
    await page.goto('/settings')
    await expect(page.getByLabel('首选音标与录音来源')).toHaveValue('merriam-webster')
  }
  expect(upstreamRequests.filter(host => host === 'www.dictionaryapi.com')).toHaveLength(1)
  if (scenario === 'recording') expect(pronunciationRequests).toEqual([])
  expect(audioRequests).toBe(0)
})

test('preferred Wiki keeps MW audio unused until the user selects it', async ({ page }) => {
  const pronunciationRequests: string[] = []
  const env = { MERRIAM_WEBSTER_API_KEY: 'test-key' }
  const fetcher: typeof fetch = async input => {
    const url = new URL(String(input))
    if (url.hostname === 'kaikki.org') return Response.json({ ...rawMeditate, sounds: [] })
    if (url.hostname === 'api.tatoeba.org') return Response.json(rawSentences)
    if (url.hostname === 'www.dictionaryapi.com') return Response.json([{ meta: { id: 'meditate' }, fl: 'verb', shortdef: ['to think quietly'],
      hwi: { hw: 'med*i*tate', prs: [{ mw: 'ˈme-də-ˌtāt', sound: { audio: 'medita01' } }] } }])
    throw new Error('Unexpected upstream')
  }
  await page.route('**/api/learning-content?capabilities=1', route => route.fulfill({ json: { configured: false } }))
  await page.route('**/api/dictionary?**', async route => {
    expect(new URL(route.request().url()).searchParams.get('pronunciationSource')).toBe('wiktionary')
    const response = await handleLookup(new Request(route.request().url()), fetcher, env)
    await route.fulfill({ status: response.status, json: await response.json() })
  })
  await page.route('**/api/pronunciation?**', async route => {
    pronunciationRequests.push(new URL(route.request().url()).searchParams.get('source')!)
    const response = await handlePronunciation(new Request(route.request().url()), env, fetcher)
    await route.fulfill({ status: response.status, json: await response.json() })
  })
  await page.goto('/words')
  await page.getByRole('button', { name: '添加单词', exact: true }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('英文单词').fill('meditate')
  const alternate = dialog.getByRole('button', { name: '改用 Merriam-Webster 查询' })
  await expect(alternate).toBeVisible()
  await expect(dialog.getByLabel('音标与真人发音来源')).toHaveValue('wiktionary')
  await expect(dialog.getByLabel('发音标注')).toHaveValue('')
  expect(pronunciationRequests).toEqual([])
  await alternate.click()
  await expect(dialog.getByLabel('音标与真人发音来源')).toHaveValue('merriam-webster')
  await expect(dialog.getByLabel('发音标注')).toHaveValue('ˈme-də-ˌtāt')
  await expect(dialog.getByText('Merriam-Webster 美式真人录音', { exact: true })).toBeVisible()
  expect(pronunciationRequests).toEqual(['merriam-webster'])
})
