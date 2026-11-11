import { expect, test } from './fixtures'
import type { Page } from '@playwright/test'
import { lookupFixture } from '../tests/fixtures/dictionary'
import { audioCredit, mp3 } from '../tests/fixtures/audio'
import { readFileSync } from 'node:fs'
import { mwAudioCredit, mwPronunciation } from '../tests/fixtures/backup'

const headers = { 'Content-Type': 'audio/mpeg', 'X-WordForge-Audio-Credit': encodeURIComponent(JSON.stringify(audioCredit)) }

test('MW starts while offline-policy lookup is pending and replays its temporary buffer without another request', async ({ page }) => {
  let release = () => {}
  const policy = new Promise<void>(resolve => { release = resolve })
  let requests = 0, direct = 0
  const tone = readFileSync(new URL('../tests/fixtures/audio-tone.mp3', import.meta.url))
  const fixture = structuredClone(lookupFixture)
  fixture.entries[0]!.enrichment.pronunciation = mwPronunciation
  fixture.entries[0]!.phonetic = mwPronunciation.transcription
  await page.route('https://media.merriam-webster.com/**', route => { direct++; return route.abort() })
  await page.route('**/api/audio-download?**', async route => {
    const params = new URL(route.request().url()).searchParams
    if (params.has('capabilities')) { await policy; return route.fulfill({ json: { merriamWebster: false } }).catch(() => undefined) }
    requests++
    expect(params.get('playback')).toBe('1')
    expect(route.request().headers().authorization).toMatch(/^Bearer /)
    return route.fulfill({ headers: { ...headers, 'X-WordForge-Audio-Cache': '0', 'X-WordForge-Audio-Credit': encodeURIComponent(JSON.stringify(mwAudioCredit)) }, body: tone })
  })
  try {
    await addWord(page, fixture)
    const button = page.getByRole('button', { name: '播放发音', exact: true })
    await expect(button).toBeEnabled()
    expect(requests).toBe(0)
    await button.click()
    await expect(page.getByText('Merriam-Webster 美式真人录音 · 已缓冲', { exact: true })).toBeVisible()
    await expect(button).toBeEnabled()
    await button.click()
    await expect(button).toBeEnabled()
    expect(requests).toBe(1)
    expect(direct).toBe(0)
    expect(await page.evaluate(async () => {
      const path = '/src/adapters/audio-cache.ts'
      const { audioCacheRepository } = await import(/* @vite-ignore */ path)
      return (await audioCacheRepository.list()).length
    })).toBe(0)
    release()
    await page.reload()
    await page.getByRole('button', { name: '播放发音', exact: true }).click()
    await expect(page.getByText('Merriam-Webster 美式真人录音 · 已缓冲', { exact: true })).toBeVisible()
    expect(requests).toBe(2)
    expect(direct).toBe(0)
  } finally { release() }
})

async function addWord(page: Page, fixture = lookupFixture) {
  await page.route('**/api/dictionary?**', route => route.fulfill({ json: fixture }))
  await page.goto('/words')
  await page.getByRole('button', { name: '添加单词', exact: true }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('英文单词').fill('meditate')
  await expect(dialog.getByLabel('英文例句')).toHaveValue('I meditate every morning.')
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  await page.getByRole('link').filter({ has: page.getByRole('heading', { name: /^meditate/ }) }).click()
  await expect(page).toHaveURL(/\/words\/[\w-]+$/)
}

async function stubAudio(page: Page) {
  await page.addInitScript(() => {
    const recordings: string[] = []
    Reflect.set(window, '__localRecordings', recordings)
    Object.defineProperty(window, 'Audio', { value: class {
      src = ''; preload = ''; playbackRate = 1
      onended: (() => void) | null = null
      onerror: (() => void) | null = null
      pause() {} load() {} removeAttribute() {}
      async play() {
        recordings.push(this.src)
        if (!this.src.startsWith('blob:')) throw new Error('Expected downloaded audio')
        const bytes = new Uint8Array(await (await fetch(this.src)).arrayBuffer())
        if (bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) throw new Error('Invalid cached bytes')
        setTimeout(() => this.onended?.(), 10)
      }
    } })
  })
}

test('downloads a paired recording, survives reload, plays offline in listening without exposing the answer and clears audio independently', async ({ page, context }) => {
  let downloads = 0
  await stubAudio(page)
  await page.route('**/api/audio-download?**', route => {
    if (new URL(route.request().url()).searchParams.has('capabilities')) return route.fulfill({ json: { merriamWebster: false } })
    downloads++
    return route.fulfill({ headers, body: Buffer.from(mp3) })
  })
  await addWord(page)
  await page.getByRole('button', { name: '下载录音，离线播放' }).click()
  await expect(page.getByText(/录音已下载/)).toBeVisible()
  await expect(page.getByText(/Example speaker/)).toBeVisible()
  await page.reload()
  await expect(page.getByText(/录音已下载/)).toBeVisible()
  await page.getByRole('button', { name: '播放发音', exact: true }).click()
  await expect(page.getByText('Wiktionary 美式真人录音 · 本地离线', { exact: true })).toBeVisible()
  await page.goto('/study?mode=listening')
  await page.getByRole('button', { name: '开始练习' }).click()
  await expect(page.getByRole('button', { name: '播放听写发音' })).toBeEnabled()
  await context.setOffline(true)
  await expect(page.getByText('meditate', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '播放听写发音' }).click()
  await expect(page.getByText('可以再次播放')).toBeVisible()
  await expect(page.getByText('Wiktionary 美式真人录音 · 本地离线 · Alt + P 播放')).toBeVisible()
  expect(await page.evaluate(() => Reflect.get(window, '__localRecordings').every((url: string) => url.startsWith('blob:')))).toBe(true)
  await expect(page.getByText('meditate', { exact: true })).toHaveCount(0)
  await page.getByLabel('英文拼写', { exact: true }).fill('meditate')
  await page.getByRole('button', { name: '检查拼写' }).click()
  await context.setOffline(false)
  await page.getByRole('button', { name: /Good/ }).click()
  await expect(page.getByText('已保存 1 次复习')).toBeVisible()
  await context.setOffline(false)
  await page.goto('/settings')
  const settings = page.getByRole('region', { name: '离线录音' })
  await expect(settings.getByText('1', { exact: true })).toBeVisible()
  await settings.getByRole('button', { name: '下载词库录音' }).click()
  await expect(settings.getByRole('status')).toContainText('已有 1 份')
  expect(downloads).toBe(1)
  await settings.getByRole('button', { name: '清理全部录音' }).click()
  await settings.getByRole('button', { name: '确认清理录音' }).click()
  await expect(settings.getByRole('status')).toContainText('单词和学习记录已保留')
  await page.goto('/words')
  await page.getByRole('link').filter({ has: page.getByRole('heading', { name: /^meditate/ }) }).click()
  await expect(page).toHaveURL(/\/words\/[\w-]+$/)
  await expect(page.getByRole('button', { name: '下载录音，离线播放' })).toBeVisible()
  await expect(page.getByText('录音已下载', { exact: false })).toHaveCount(0)
  await expect(page.getByRole('article')).toHaveCount(3)
  await expect(page.getByRole('article').filter({ has: page.getByRole('heading', { name: '听写训练' }) }).getByText('1 次')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('batch download reports failure, retries and supports removing a single recording', async ({ page }) => {
  let attempt = 0
  await page.route('**/api/audio-download?**', route => {
    if (new URL(route.request().url()).searchParams.has('capabilities')) return route.fulfill({ json: { merriamWebster: false } })
    if (++attempt === 1) return route.fulfill({ status: 502, json: { error: '录音下载失败，请稍后重试。' } })
    return route.fulfill({ headers, body: Buffer.from(mp3) })
  })
  await addWord(page)
  await page.goto('/settings')
  const settings = page.getByRole('region', { name: '离线录音' })
  await settings.getByRole('button', { name: '下载词库录音' }).click()
  await expect(settings.getByText('meditate：录音下载失败，请稍后重试。')).toBeVisible()
  await settings.getByRole('button', { name: '下载词库录音' }).click()
  await expect(settings.getByRole('status')).toContainText('新增 1 份')
  await settings.getByText('已下载录音与来源', { exact: true }).click()
  await expect(settings.getByText(/Example speaker/)).toBeVisible()
  await settings.getByRole('button', { name: '移除这份录音' }).click()
  await expect(settings.getByRole('status')).toContainText('本地录音已移除')
  await page.reload()
  await expect(settings.getByRole('button', { name: '清理全部录音' })).toBeDisabled()
})

test('MW without offline permission keeps online pronunciation and explains the unavailable download', async ({ page }) => {
  await page.route('**/api/audio-download?**', route => route.fulfill({ json: { merriamWebster: false } }))
  await addWord(page)
  await page.getByRole('button', { name: '编辑单词' }).click()
  const pronunciation = { source: 'merriam-webster', product: 'collegiate', entryId: 'meditate', dialect: 'en-US', notation: 'mw', transcription: 'ˈme-də-ˌtāt', recordingUrl: 'https://media.merriam-webster.com/audio/prons/en/us/mp3/m/medita01.mp3', recordingSourceUrl: 'https://www.merriam-webster.com/dictionary/meditate' }
  await page.route('**/api/pronunciation?**', route => route.fulfill({ json: { choices: [{ id: 'mw', label: 'MW', pronunciation, credit: { name: 'Merriam-Webster', url: 'https://www.merriam-webster.com/' } }], warnings: [] } }))
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('音标与真人发音来源').selectOption('merriam-webster')
  await expect(dialog.getByLabel('发音标注')).toHaveValue('ˈme-də-ˌtāt')
  await dialog.getByRole('button', { name: '保存修改' }).click()
  await expect(dialog).not.toBeVisible()
  await expect(page.getByText(/此 MW 来源尚未启用离线下载/)).toBeVisible()
  await expect(page.getByRole('button', { name: '下载录音，离线播放' })).toHaveCount(0)
  await expect(page.getByText('Merriam-Webster 美式真人录音', { exact: true })).toBeVisible()
})

for (const source of ['wiktionary', 'merriam-webster'] as const) {
  test(`${source} automatically saves the one response used for native playback and replays offline after reload`, async ({ page, context }) => {
    const fixture = structuredClone(lookupFixture)
    const pronunciation = fixture.entries[0]!.enrichment.pronunciation!
    if (source === 'merriam-webster') Object.assign(pronunciation, {
      source, product: 'collegiate', notation: 'mw', transcription: 'ˈme-də-ˌtāt',
      recordingUrl: 'https://media.merriam-webster.com/audio/prons/en/us/mp3/m/medita01.mp3',
      recordingSourceUrl: 'https://www.merriam-webster.com/dictionary/meditate',
    })
    fixture.entries[0]!.phonetic = pronunciation.transcription
    const credit = source === 'wiktionary' ? audioCredit : { name: 'Merriam-Webster', author: 'Merriam-Webster', url: 'https://dictionaryapi.com/', licenseName: '测试许可', licenseUrl: 'https://dictionaryapi.com/info/terms-of-service' }
    fixture.entries[0]!.enrichment.sources.phonetic = credit
    // Self-generated 440 Hz MP3; no copyrighted dictionary recording in tests.
    const tone = readFileSync(new URL('../tests/fixtures/audio-tone.mp3', import.meta.url))
    let requests = 0
    let directRequests = 0
    await page.route('https://upload.wikimedia.org/**', route => { directRequests++; return route.abort() })
    await page.route('https://media.merriam-webster.com/**', route => { directRequests++; return route.abort() })
    await page.route('**/api/audio-download?**', route => {
      const params = new URL(route.request().url()).searchParams
      if (params.has('capabilities')) return route.fulfill({ json: { merriamWebster: source === 'merriam-webster' } })
      requests++
      expect(params.get('url')).toBe(pronunciation.recordingUrl)
      expect(params.get('source')).toBe(source)
      return route.fulfill({ headers: { ...headers, 'X-WordForge-Audio-Cache': '1', 'X-WordForge-Audio-Credit': encodeURIComponent(JSON.stringify(credit)) }, body: tone })
    })
    await page.addInitScript(() => {
      const activations: boolean[] = []
      Reflect.set(window, '__audioActivations', activations)
      const play = HTMLMediaElement.prototype.play
      HTMLMediaElement.prototype.play = function() {
        if (this.src.startsWith('data:audio/wav')) activations.push(navigator.userActivation.isActive)
        return play.call(this)
      }
    })
    await addWord(page, fixture)
    expect(requests).toBe(0)
    await page.getByRole('button', { name: '播放发音', exact: true }).click()
    await expect(page.getByText(/录音已下载/)).toBeVisible()
    await expect(page.getByText(/美式真人录音 · 已自动保存/, { exact: false })).toBeVisible()
    // Button re-enables only after the actual native recording ends.
    await expect(page.getByRole('button', { name: '播放发音', exact: true })).toBeEnabled()
    expect(requests).toBe(1)
    expect(directRequests).toBe(0)
    expect(await page.evaluate(() => Reflect.get(window, '__audioActivations'))).toEqual([true])
    await page.reload()
    await expect(page.getByText(/录音已下载/)).toBeVisible()
    await expect(page.getByRole('button', { name: '播放发音', exact: true })).toBeEnabled()
    await context.setOffline(true)
    await page.getByRole('button', { name: '播放发音', exact: true }).click()
    await expect(page.getByText(/美式真人录音 · 本地离线/, { exact: false })).toBeVisible()
    // Native HTMLAudioElement also decodes the saved MP3 successfully offline.
    await expect(page.getByRole('button', { name: '播放发音', exact: true })).toBeEnabled()
    await expect(page.getByRole('alert')).toHaveCount(0)
    expect(requests).toBe(1)
    expect(directRequests).toBe(0)
  })
}

test('first playback in listening automatically saves audio without exposing the answer', async ({ page }) => {
  let requests = 0
  const tone = readFileSync(new URL('../tests/fixtures/audio-tone.mp3', import.meta.url))
  await page.route('**/api/audio-download?**', route => {
    if (new URL(route.request().url()).searchParams.has('capabilities')) return route.fulfill({ json: { merriamWebster: false } })
    requests++
    return route.fulfill({ headers, body: tone })
  })
  await addWord(page)
  await page.goto('/study?mode=listening')
  await page.getByRole('button', { name: '开始练习' }).click()
  await expect(page.getByText('meditate', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '播放听写发音' }).click()
  await expect(page.getByText('可以再次播放')).toBeVisible()
  await expect(page.getByText('Wiktionary 美式真人录音 · 已自动保存 · Alt + P 播放')).toBeVisible()
  await expect(page.getByText('meditate', { exact: true })).toHaveCount(0)
  expect(requests).toBe(1)
  await page.goto('/settings')
  const settings = page.getByRole('region', { name: '离线录音' })
  await expect(settings.getByText('1', { exact: true })).toBeVisible()
})
