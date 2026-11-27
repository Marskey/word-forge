import { readFileSync } from 'node:fs'
import { expect, test } from './fixtures'
import { lookupFixture } from '../tests/fixtures/dictionary'
import { audioCredit } from '../tests/fixtures/audio'
import { mwAudioCredit, mwPronunciation } from '../tests/fixtures/backup'

for (const source of ['wiktionary', 'merriam-webster'] as const) {
  test(`${source} first editor preview activates output before loading and plays the delayed response`, async ({ page }) => {
    const fixture = structuredClone(lookupFixture)
    const entry = fixture.entries[0]!
    if (source === 'merriam-webster') {
      entry.enrichment.pronunciation = mwPronunciation
      entry.phonetic = mwPronunciation.transcription
    }
    const credit = source === 'wiktionary' ? audioCredit : mwAudioCredit
    const tone = readFileSync(new URL('../tests/fixtures/audio-tone.mp3', import.meta.url))
    let release = () => {}
    const response = new Promise<void>(resolve => { release = resolve })
    let requests = 0
    await page.addInitScript(({ tone }) => {
      type Playback = { element: number; activation: boolean; source: string; started: boolean; ended: boolean;
        pcm?: { duration: number; leadingPeak: number; onsetPeak: number; maxSampleError: number; frames: number; expectedFrames: number } }
      const playback: Playback[] = []
      const elements: HTMLMediaElement[] = []
      const decoder = new OfflineAudioContext(1, 1, 44100)
      const reference = decoder.decodeAudioData(new Uint8Array(tone).buffer)
      Reflect.set(window, '__previewPlayback', playback)
      Object.defineProperty(window, 'AudioContext', { value: class { constructor() { throw new Error('Web Audio is unavailable in this regression') } } })
      const play = HTMLMediaElement.prototype.play
      HTMLMediaElement.prototype.play = function() {
        if (!elements.includes(this)) elements.push(this)
        const item: Playback = { element: elements.indexOf(this), activation: navigator.userActivation.isActive,
          source: this.src.startsWith('data:') ? 'activation' : this.src.startsWith('blob:') ? 'recording' : 'other', started: false, ended: false }
        playback.push(item)
        if (item.source === 'recording') void (async () => {
          const decoded = await decoder.decodeAudioData(await (await fetch(this.src)).arrayBuffer())
          const original = (await reference).getChannelData(0)
          const samples = decoded.getChannelData(0)
          const leadFrames = Math.round(0.3 * decoded.sampleRate)
          let leadingPeak = 0, onsetPeak = 0, maxSampleError = 0
          for (let i = 0; i < leadFrames; i++) leadingPeak = Math.max(leadingPeak, Math.abs(samples[i] ?? 0))
          for (let i = 0; i < original.length; i++) {
            const actual = samples[i + leadFrames] ?? 0
            if (i < decoded.sampleRate * 0.02) onsetPeak = Math.max(onsetPeak, Math.abs(actual))
            maxSampleError = Math.max(maxSampleError, Math.abs(actual - original[i]!))
          }
          item.pcm = { duration: decoded.duration, leadingPeak, onsetPeak, maxSampleError, frames: decoded.length, expectedFrames: original.length + leadFrames }
        })()
        this.addEventListener('playing', () => { item.started = true }, { once: true })
        this.addEventListener('ended', () => { item.ended = true }, { once: true })
        return play.call(this)
      }
    }, { tone: Array.from(tone) })
    await page.route('**/api/learning-content?capabilities=1', route => route.fulfill({ json: { configured: false } }))
    await page.route('**/api/dictionary?**', route => route.fulfill({ json: fixture }))
    await page.route('**/api/audio-download?**', async route => {
      requests++
      expect(route.request().headers().authorization).toMatch(/^Bearer /)
      await response
      await route.fulfill({ headers: { 'Content-Type': 'audio/mpeg', 'X-WordForge-Audio-Cache': '0',
        'X-WordForge-Audio-Credit': encodeURIComponent(JSON.stringify(credit)) }, body: tone }).catch(() => undefined)
    })
    try {
      await page.goto('/words')
      await page.getByRole('button', { name: '添加单词', exact: true }).first().click()
      const dialog = page.getByRole('dialog')
      await dialog.getByLabel('英文单词').fill('meditate')
      await expect(dialog.getByLabel('英文例句')).toHaveValue('I meditate every morning.')
      const preview = dialog.getByRole('button', { name: '试听发音', exact: true })
      await expect(preview).toBeEnabled()
      expect(requests).toBe(0)
      await preview.click()
      await expect(dialog.getByRole('button', { name: '播放中…', exact: true })).toBeDisabled()
      await expect.poll(() => requests).toBe(1)
      const activation = await page.evaluate(() => Reflect.get(window, '__previewPlayback'))
      expect(activation).toHaveLength(1)
      expect(activation[0]).toMatchObject({ source: 'activation', activation: true })
      release()
      await expect(preview).toBeEnabled()
      const rendered = await page.evaluate(() => Reflect.get(window, '__previewPlayback')) as { element: number; source: string; activation: boolean; started: boolean; ended: boolean }[]
      expect(rendered).toHaveLength(2)
      expect(rendered[1]).toMatchObject({ source: 'recording', started: true, ended: true })
      expect(rendered[1]!.element).toBe(rendered[0]!.element)
      await expect(dialog.getByRole('alert')).toHaveCount(0)
      expect(requests).toBe(1)
      await preview.click()
      await expect(preview).toBeEnabled()
      expect(requests).toBe(1)
      // Both first playback and the cached replay need the same protection.
      // An ended event alone cannot prove that a short initial consonant survived.
      await expect.poll(async () => page.evaluate(() => {
        const items = Reflect.get(window, '__previewPlayback') as { source: string; pcm?: unknown }[]
        return items.filter(item => item.source === 'recording' && item.pcm).length
      })).toBe(2)
      const clips = await page.evaluate(() => (Reflect.get(window, '__previewPlayback') as {
        source: string; pcm?: { leadingPeak: number; onsetPeak: number; maxSampleError: number; frames: number; expectedFrames: number }
      }[]).filter(item => item.source === 'recording').map(item => item.pcm!))
      for (const clip of clips) {
        expect(clip.leadingPeak).toBe(0)
        expect(clip.onsetPeak).toBeGreaterThan(0.05)
        expect(clip.maxSampleError).toBeLessThan(0.0001)
        expect(clip.frames).toBe(clip.expectedFrames)
      }
    } finally { release() }
  })
}

test('recording buffer persists and applies to first playback, cached replay, and saved audio after changing it', async ({ page }) => {
  const fixture = structuredClone(lookupFixture)
  fixture.entries[0]!.enrichment.pronunciation = mwPronunciation
  fixture.entries[0]!.phonetic = mwPronunciation.transcription
  const tone = readFileSync(new URL('../tests/fixtures/audio-tone.mp3', import.meta.url))
  let requests = 0
  await page.route('**/api/learning-content?capabilities=1', route => route.fulfill({ json: { configured: false } }))
  await page.route('**/api/dictionary?**', route => route.fulfill({ json: fixture }))
  await page.route('**/api/audio-download?**', route => {
    if (new URL(route.request().url()).searchParams.has('capabilities')) return route.fulfill({ json: { merriamWebster: true } })
    requests++
    return route.fulfill({ headers: { 'Content-Type': 'audio/mpeg', 'X-WordForge-Audio-Cache': '1',
      'X-WordForge-Audio-Credit': encodeURIComponent(JSON.stringify(mwAudioCredit)) }, body: tone })
  })
  await page.addInitScript(({ tone }) => {
    const leadIns: number[] = []
    const decoder = new OfflineAudioContext(1, 1, 44100)
    const reference = decoder.decodeAudioData(new Uint8Array(tone).buffer)
    Reflect.set(window, '__recordingLeadIns', leadIns)
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function() {
      if (this.src.startsWith('blob:')) void (async () => {
        const recording = await decoder.decodeAudioData(await (await fetch(this.src)).arrayBuffer())
        leadIns.push(Math.round((recording.duration - (await reference).duration) * 1000))
      })()
      return play.call(this)
    }
  }, { tone: Array.from(tone) })
  await page.goto('/settings')
  const buffer = page.getByLabel('录音缓冲（毫秒）', { exact: true })
  await expect(buffer).toHaveValue('300')
  await buffer.fill('650')
  await buffer.press('Tab')
  await page.reload()
  await expect(buffer).toHaveValue('650')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.getByRole('link', { name: '我的词库', exact: true }).first().click()
  await page.getByRole('button', { name: '添加单词', exact: true }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('英文单词').fill('meditate')
  const preview = dialog.getByRole('button', { name: '试听发音', exact: true })
  await expect(preview).toBeEnabled()
  for (let i = 0; i < 2; i++) {
    await preview.click()
    await expect(preview).toBeEnabled()
  }
  await expect.poll(() => page.evaluate(() => Reflect.get(window, '__recordingLeadIns'))).toEqual([650, 650])
  expect(requests).toBe(1)
  await dialog.getByRole('button', { name: '添加到词库', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  // Use client navigation to retain the provider and catch stale prepared URLs.
  await page.getByRole('link', { name: '数据与设置', exact: true }).first().click()
  await buffer.fill('0')
  await buffer.press('Tab')
  await page.getByRole('link', { name: '我的词库', exact: true }).first().click()
  await page.getByRole('link').filter({ has: page.getByRole('heading', { name: /^meditate/ }) }).click()
  const playback = page.getByRole('button', { name: '播放发音', exact: true })
  await expect(playback).toBeEnabled()
  await playback.click()
  await expect(playback).toBeEnabled()
  await expect.poll(() => page.evaluate(() => Reflect.get(window, '__recordingLeadIns'))).toEqual([650, 650, 0])
  expect(requests).toBe(1)
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.getByRole('link', { name: '数据与设置', exact: true }).first().click()
  await page.reload()
  await expect(buffer).toHaveValue('0')
})
