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
    await page.addInitScript(() => {
      const playback: { element: number; activation: boolean; source: string; started: boolean; ended: boolean }[] = []
      const elements: HTMLMediaElement[] = []
      Reflect.set(window, '__previewPlayback', playback)
      Object.defineProperty(window, 'AudioContext', { value: class { constructor() { throw new Error('Web Audio is unavailable in this regression') } } })
      const play = HTMLMediaElement.prototype.play
      HTMLMediaElement.prototype.play = function() {
        if (!elements.includes(this)) elements.push(this)
        const item = { element: elements.indexOf(this), activation: navigator.userActivation.isActive,
          source: this.src.startsWith('data:') ? 'activation' : this.src.startsWith('blob:') ? 'recording' : 'other', started: false, ended: false }
        playback.push(item)
        this.addEventListener('playing', () => { item.started = true }, { once: true })
        this.addEventListener('ended', () => { item.ended = true }, { once: true })
        return play.call(this)
      }
    })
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
    } finally { release() }
  })
}
