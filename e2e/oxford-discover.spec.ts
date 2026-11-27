import { expect, test } from './fixtures'
import type { Page } from '@playwright/test'
import { lookupBucket } from '../src/adapters/oxford-chinese'
import { lookupFixture } from '../tests/fixtures/dictionary'
import { mwPronunciation } from '../tests/fixtures/backup'
import { frequencyDataset, frequencySource } from '../src/domain/word-frequency'
import { sentenceTranslationVersion } from '../src/domain/sentence-translation'

function lookupFor(lemma: string) {
  const result = structuredClone(lookupFixture)
  const entry = result.entries[0]!
  entry.lemma = entry.enrichment.lemma = lemma
  entry.id = entry.enrichment.entryId = `wiktionary:${lemma}:verb:0`
  entry.exampleText = ({ meditate: 'I meditate every morning.', dedicate: 'We dedicate time to learning.', commute: 'They commute by train.' } as Record<string, string>)[lemma] ?? `We study ${lemma} every day.`
  entry.meaningZh = ({ meditate: '冥想；沉思', dedicate: '致力', commute: '通勤', every: '每个' } as Record<string, string>)[lemma] ?? '测试释义'
  return result
}

function currentCard(page: Page) { return page.getByRole('region', { name: 'Oxford 单词卡', exact: true }) }
function currentContent(page: Page) { return currentCard(page).locator('.oxford-flip:not([inert])') }

async function mockDictionary(page: Page) {
  await page.route('**/api/dictionary?**', route => route.fulfill({ json: lookupFor(new URL(route.request().url()).searchParams.get('word')!) }))
}

const localVersion = 'a'.repeat(20)
function localEntries(lemma: string) {
  const entry = lookupFor(lemma).entries[0]!
  return { headword: lemma, blocks: [entry.meaningZh, entry.exampleText] }
}
async function mockLocalDictionary(page: Page) {
  await page.route('**/data/oxford-chinese/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/manifest.json')) return route.fulfill({ json: { format: 1, version: localVersion } })
    if (path.includes('/aliases/')) return route.fulfill({ json: Object.fromEntries(['meditate', 'every', 'dedicate', 'commute'].map((lemma, i) => [lemma, [String(i + 1)]])) })
    return route.fulfill({ json: Object.fromEntries(['meditate', 'every', 'dedicate', 'commute'].map((lemma, i) => [String(i + 1), localEntries(lemma)])) })
  })
}

const dataset = {
  name: 'Oxford 5000', edition: 'English', source: 'https://www.oxfordlearnersdictionaries.co.uk/wordlists/oxford3000-5000',
  fetchedAt: '2026-11-14T00:00:00Z', sourceSha256: 'a'.repeat(64), entryCount: 3,
  words: ['meditate', 'dedicate', 'commute'].map((lemma, index) => ({ lemma,
    entries: [{ partOfSpeech: 'verb', level: ['A1', 'B2', 'C1'][index], oxford3000: index < 2,
      url: `https://www.oxfordlearnersdictionaries.co.uk/definition/english/${lemma}` }] })),
}
const examplePack = {
  version: 1, generatedAt: '2026-11-14T00:00:00Z', oxfordSourceSha256: dataset.sourceSha256,
  source: { url: 'https://kaikki.org/dictionary/rawdata.html', sha256: 'b'.repeat(64), dumpDate: '2026-10-01', entryCount: 3 },
  wordCount: 3, coveredWordCount: 3, exampleCount: 3, missingLemmas: [] as string[],
  words: dataset.words.map(word => ({ lemma: word.lemma, examples: [{
    text: lookupFor(word.lemma).entries[0]!.exampleText, forms: [], partOfSpeech: 'verb', definition: 'Example definition.',
    source: { name: 'Wiktionary（经 Kaikki）', url: `https://en.wiktionary.org/wiki/${word.lemma}#English`, author: 'Wiktionary contributors', licenseName: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/' },
  }] })),
}
async function setup(page: Page) {
  await page.addInitScript(() => { Math.random = () => 0.999 })
  await page.route('**/data/oxford-5000.json', route => route.fulfill({ json: dataset }))
  await page.route('**/data/oxford-5000-examples.json', route => route.fulfill({ json: examplePack }))
  await mockDictionary(page)
  await mockLocalDictionary(page)
  await page.route('**/api/learning-content?capabilities=1', route => route.fulfill({ json: { configured: false } }))
  await page.goto('/discover')
  await expect(currentCard(page)).toHaveAttribute('data-lemma', 'meditate')
  await expect(currentContent(page).getByTestId('oxford-sentence')).toHaveText('I meditate every morning.')
}
async function counts(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/adapters/database.ts'
    const data = await (await import(/* @vite-ignore */ path)).repository.snapshot()
    return { words: data.words.length, cards: data.cards.length, events: data.events.length }
  })
}

async function step(page: Page, key: 'ArrowDown' | 'ArrowUp') {
  const card = page.getByRole('region', { name: 'Oxford 单词卡', exact: true })
  await card.focus()
  await card.press(key)
}

async function configureDiscovery(page: Page, value: { level?: string; onlyNew?: boolean } = {}) {
  await page.goto('/settings#discover-settings')
  const settings = page.getByRole('region', { name: '发现单词', exact: true })
  await expect(settings).toBeVisible()
  if (value.level !== undefined) await settings.getByLabel('CEFR 等级', { exact: true }).selectOption(value.level)
  if (value.onlyNew !== undefined) await settings.getByRole('checkbox', { name: '只看未收藏', exact: true }).setChecked(value.onlyNew)
  await settings.getByRole('link', { name: '重新抽取', exact: true }).click()
}

const translations: Record<string, string> = {
  'I meditate every morning.': '我每天早晨冥想。',
  'We dedicate time to learning.': '我们把时间投入学习。',
  'They commute by train.': '他们乘火车通勤。',
}
function translated(text: string) { return { text, translation: translations[text], model: 'translation-test', promptVersion: sentenceTranslationVersion } }

test('AI translation flips on demand and survives refresh in the browser cache without creating reviews', async ({ page }, info) => {
  const calls: string[] = []
  await page.route('**/api/learning-content', route => {
    const payload = route.request().postDataJSON()
    expect(payload.task).toBe('sentence-translation')
    calls.push(payload.text)
    return route.fulfill({ json: translated(payload.text) })
  })
  await setup(page)
  expect(calls).toEqual([])
  // Inspect the painted card during the turn, not only the final translated text.
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addStyleTag({ content: '.oxford-surface { transition-duration: 2s !important; transition-timing-function: linear !important; }' })
  const paintedWidth = () => currentCard(page).evaluate(card => {
    let surface: Element | null = card.querySelector('.oxford-front')
    while (surface && ['transparent', 'rgba(0, 0, 0, 0)'].includes(getComputedStyle(surface).backgroundColor)) surface = surface.parentElement
    return surface?.getBoundingClientRect().width ?? 0
  })
  const restingWidth = await paintedWidth()
  await page.getByRole('button', { name: 'AI 翻译', exact: true }).click()
  await currentContent(page).locator('.oxford-surface').evaluate(surface => {
    const turn = surface.getAnimations().find(animation => animation instanceof CSSTransition && animation.transitionProperty === 'transform')!
    turn.pause()
    turn.currentTime = Number(turn.effect!.getComputedTiming().duration) * .4
  })
  expect(await paintedWidth()).toBeLessThan(restingWidth * .6)
  await currentCard(page).screenshot({ path: info.outputPath('discovery-mid-flip.png') })
  await currentContent(page).locator('.oxford-surface').evaluate(surface => { for (const animation of surface.getAnimations()) animation.finish() })
  await page.addStyleTag({ content: '.oxford-surface { transition-duration: .46s !important; }' })
  await expect(currentCard(page)).toHaveAttribute('data-side', 'translation')
  await expect(currentContent(page).getByTestId('oxford-translation')).toHaveText(translations['I meditate every morning.']!)
  await expect(currentCard(page).getByRole('button', { name: '查询单词 meditate', exact: true })).toHaveCount(0)
  await currentCard(page).screenshot({ path: info.outputPath('discovery-translation.png'), animations: 'disabled' })
  await page.getByRole('button', { name: '查看原文', exact: true }).click()
  await expect(currentCard(page).getByRole('button', { name: '查询单词 meditate', exact: true })).toBeVisible()
  await currentCard(page).focus()
  await currentCard(page).press('ArrowLeft')
  await expect(currentCard(page)).toHaveAttribute('data-side', 'translation')
  await currentCard(page).press('ArrowRight')
  await expect(currentCard(page)).toHaveAttribute('data-side', 'english')
  await page.reload()
  await page.getByRole('button', { name: 'AI 翻译', exact: true }).click()
  await expect(currentContent(page).getByTestId('oxford-translation')).toHaveText(translations['I meditate every morning.']!)
  expect(calls).toEqual(['I meditate every morning.'])
  expect(await counts(page)).toEqual({ words: 0, cards: 0, events: 0 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('horizontal swipes flip both ways without changing words or opening lookup', async ({ page }, info) => {
  await setup(page)
  let calls = 0
  await page.route('**/api/learning-content', route => { calls++; return route.fulfill({ json: translated(route.request().postDataJSON().text) }) })
  const card = currentCard(page)
  if (info.project.use.isMobile) {
    const target = currentContent(page).getByTestId('oxford-sentence').locator('.target-word')
    await target.scrollIntoViewIfNeeded()
    const box = (await target.boundingBox())!
    const cdp = await page.context().newCDPSession(page)
    const x = box.x + box.width / 2, y = box.y + box.height / 2
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    for (let step = 1; step <= 6; step++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + step * 12, y }] })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await expect(card).toHaveAttribute('data-side', 'translation')
    await expect(currentContent(page).getByTestId('oxford-translation')).toHaveText(translations['I meditate every morning.']!)
    // Finish the animation before placing the return gesture on the back face.
    await card.screenshot({ path: info.outputPath('discovery-swipe.png'), animations: 'disabled' })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x + 72, y }] })
    for (let step = 1; step <= 6; step++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 72 - step * 12, y }] })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await cdp.detach()
  } else {
    await card.dispatchEvent('wheel', { deltaX: 100, deltaY: 3 })
    await expect(card).toHaveAttribute('data-side', 'translation')
    await expect(currentContent(page).getByTestId('oxford-translation')).toHaveText(translations['I meditate every morning.']!)
    await card.dispatchEvent('wheel', { deltaX: 100 })
    await expect(card).toHaveAttribute('data-side', 'translation')
    await page.waitForTimeout(550) // A distinct gesture after the trackpad momentum guard.
    await card.dispatchEvent('wheel', { deltaX: -100 })
  }
  await expect(card).toHaveAttribute('data-side', 'english')
  await expect(card).toHaveAttribute('data-lemma', 'meditate')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(calls).toBe(1)
  await step(page, 'ArrowDown')
  await expect(card).toHaveAttribute('data-lemma', 'dedicate')
  await expect(card).toHaveAttribute('data-side', 'english')
})

test('vertical dragging follows the pointer, returns short gestures and continues the flight from release', async ({ page }, info) => {
  await setup(page)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const card = currentCard(page)
  const cdp = info.project.use.isMobile ? await page.context().newCDPSession(page) : null
  let x = 0, y = 0
  const position = () => currentContent(page).evaluate(element => new DOMMatrixReadOnly(getComputedStyle(element).transform).f)
  const documentSize = () => page.evaluate(() => ({ width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight }))
  const initialSize = await documentSize()
  async function begin() {
    const box = (await currentContent(page).locator('.target-word').boundingBox())!
    x = box.x + box.width / 2; y = box.y + box.height / 2
    if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    else { await page.mouse.move(x, y); await page.mouse.down() }
  }
  async function drag(offset: number) {
    if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + offset }] })
    else await page.mouse.move(x, y + offset, { steps: 4 })
  }
  async function release() {
    if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    else await page.mouse.up()
  }
  async function expectReturned() {
    await expect(currentContent(page)).toHaveCSS('position', 'static')
    await expect.poll(position).toBe(0)
    await expect(card).toHaveAttribute('data-lemma', 'meditate')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(await documentSize()).toEqual(initialSize)
  }
  try {
    await begin()
    await drag(-32)
    await expect.poll(position).toBeCloseTo(-32, 0)
    await expect(card).toHaveAttribute('data-lemma', 'meditate')
    expect(await documentSize()).toEqual(initialSize)
    await release()
    await expectReturned()

    // Crossing the threshold then pulling back cancels the change.
    await begin()
    await drag(-100)
    await expect.poll(position).toBeCloseTo(-100, 0)
    await drag(-20)
    await expect.poll(position).toBeCloseTo(-20, 0)
    await release()
    await expectReturned()

    // There is no previous word at the start of the deck.
    await begin()
    await drag(100)
    expect(await position()).toBeGreaterThan(0)
    expect(await position()).toBeLessThan(100)
    await release()
    await expectReturned()

    await begin()
    await drag(-80)
    if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
    else { await page.evaluate(() => window.dispatchEvent(new Event('blur'))); await page.mouse.up() }
    await expectReturned()

    const slowFlight = await page.addStyleTag({ content: '.oxford-slide-active { transition-duration: 2s !important; transition-timing-function: linear !important; }' })
    await begin()
    await drag(-100)
    await expect.poll(position).toBeCloseTo(-100, 0)
    await page.screenshot({ path: info.outputPath('discovery-drag-held.png') })
    await release()
    await expect(card).toHaveAttribute('data-lemma', 'dedicate')
    const outgoing = card.locator('.oxford-slide-leaving')
    await expect.poll(() => outgoing.evaluate(element => element.getAnimations().filter(animation => animation instanceof CSSTransition && animation.transitionProperty === 'transform').length)).toBe(1)
    const releasePosition = await outgoing.evaluate(element => {
      for (const animation of element.getAnimations()) { animation.pause(); animation.currentTime = 0 }
      return new DOMMatrixReadOnly(getComputedStyle(element).transform).f
    })
    expect(releasePosition).toBeCloseTo(-100, 0)
    await card.evaluate(element => {
      for (const surface of element.querySelectorAll('.oxford-flip')) for (const animation of surface.getAnimations()) animation.finish()
    })
    await expect(card.locator('.oxford-flip')).toHaveCount(1)
    await slowFlight.evaluate(element => element.parentNode?.removeChild(element))
    await expect(page.getByRole('dialog')).toHaveCount(0)

    await begin()
    await drag(90)
    await expect.poll(position).toBeCloseTo(90, 0)
    await expect(card).toHaveAttribute('data-lemma', 'dedicate')
    await release()
    await expect(card).toHaveAttribute('data-lemma', 'meditate')
    await expect(card.locator('.oxford-slide-active')).toHaveCount(0)
    expect(await documentSize()).toEqual(initialSize)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await begin()
    await drag(-30)
    await expect.poll(position).toBeCloseTo(-30, 0)
    await release()
    await expectReturned()
    expect(await counts(page)).toEqual({ words: 0, cards: 0, events: 0 })
  } finally { await cdp?.detach() }
})

test('translation errors can be retried and a late response never replaces another card', async ({ page }) => {
  await setup(page)
  await page.route('**/api/learning-content', route => route.fulfill({ status: 503, json: { error: 'AI 翻译暂不可用。' } }))
  await page.getByRole('button', { name: 'AI 翻译', exact: true }).click()
  await expect(currentCard(page).getByRole('alert')).toHaveText('AI 翻译暂不可用。')
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  let pending = false
  await page.route('**/api/learning-content', async route => {
    const text = route.request().postDataJSON().text
    if (text === 'I meditate every morning.') { pending = true; await gate }
    await route.fulfill({ json: translated(text) }).catch(() => undefined)
  })
  await page.getByRole('button', { name: '重新翻译', exact: true }).click()
  await expect(currentCard(page).getByRole('status')).toHaveText('正在翻译…')
  await expect.poll(() => pending).toBe(true)
  await step(page, 'ArrowDown')
  await expect(currentCard(page)).toHaveAttribute('data-side', 'english')
  await page.getByRole('button', { name: 'AI 翻译', exact: true }).click()
  await expect(currentContent(page).getByTestId('oxford-translation')).toHaveText(translations['We dedicate time to learning.']!)
  release()
  await expect(currentCard(page)).toHaveAttribute('data-lemma', 'dedicate')
  await expect(currentContent(page).getByTestId('oxford-translation')).toHaveText(translations['We dedicate time to learning.']!)
  expect(await counts(page)).toEqual({ words: 0, cards: 0, events: 0 })
})

test('random cards support next, previous, keyboard, level filters and mobile swiping without creating reviews', async ({ page }, info) => {
  await setup(page)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const slideStyle = await page.addStyleTag({ content: '.oxford-slide-active { transition-duration: 2s !important; transition-timing-function: linear !important; }' })
  const card = currentCard(page)
  const resting = (await currentContent(page).locator('.oxford-front').boundingBox())!
  const main = (await page.locator('.main-content').boundingBox())!
  const documentSize = () => page.evaluate(() => ({ width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight }))
  const restingDocument = await documentSize()
  const near = (await card.locator('.oxford-stack-near').boundingBox())!
  const far = (await card.locator('.oxford-stack-far').boundingBox())!
  expect(near.width).toBeLessThan(resting.width)
  expect(far.width).toBeLessThan(near.width)
  expect(near.y + near.height).toBeGreaterThan(resting.y + resting.height)
  expect(far.y + far.height).toBeGreaterThan(near.y + near.height)
  await card.screenshot({ path: info.outputPath('discovery-stack.png') })
  async function inspectSlide(direction: number) {
    await expect.poll(() => card.evaluate(element => Array.from(element.querySelectorAll('.oxford-flip')).flatMap(surface => surface.getAnimations()).filter(animation => animation instanceof CSSTransition && animation.transitionProperty === 'transform').length)).toBe(2)
    await card.evaluate(element => {
      for (const surface of element.querySelectorAll('.oxford-flip')) {
        for (const animation of surface.getAnimations()) {
          animation.pause()
          animation.currentTime = Number(animation.effect!.getComputedTiming().duration) / 2
        }
      }
    })
    const entering = (await currentContent(page).locator('.oxford-front').boundingBox())!
    const leaving = (await card.locator('.oxford-slide-leaving .oxford-front').boundingBox())!
    // The next painted card grows out of the stack while the old card tilts away.
    expect(entering.width).toBeGreaterThan(near.width)
    expect(entering.width).toBeLessThan(resting.width)
    expect(Math.abs(entering.y - resting.y)).toBeLessThan(resting.height * .1)
    expect((leaving.y - resting.y) * direction).toBeLessThan(-resting.height * .4)
    const departure = await card.locator('.oxford-slide-leaving').evaluate(element => {
      const style = getComputedStyle(element)
      return { tilt: new DOMMatrixReadOnly(style.transform).b, opacity: Number(style.opacity), layer: Number(style.zIndex) }
    })
    expect(departure.tilt * direction).toBeLessThan(-.02)
    expect(departure.opacity).toBeLessThan(1)
    expect(departure.layer).toBeGreaterThan(await currentContent(page).evaluate(element => Number(getComputedStyle(element).zIndex)))
    await expect(card).toHaveCSS('overflow', 'visible')
    if (direction > 0) expect(leaving.y).toBeLessThan(main.y)
    else expect(leaving.y + leaving.height).toBeGreaterThan(main.y + main.height)
    expect(await documentSize()).toEqual(restingDocument)
    await expect(card.getByRole('button', { name: 'AI 翻译', exact: true })).toHaveCount(1)
    await page.screenshot({ path: info.outputPath(`discovery-slide-${direction > 0 ? 'next' : 'previous'}.png`) })
    await card.locator('.oxford-slide-leaving').evaluate(element => {
      for (const animation of element.getAnimations()) animation.currentTime = Number(animation.effect!.getComputedTiming().duration) * .99
    })
    const departed = (await card.locator('.oxford-slide-leaving .oxford-front').boundingBox())!
    if (direction > 0) expect(departed.y + departed.height).toBeLessThan(0)
    else expect(departed.y).toBeGreaterThan(Math.max(main.y + main.height, page.viewportSize()!.height))
    expect(await documentSize()).toEqual(restingDocument)
    await card.evaluate(element => {
      for (const surface of element.querySelectorAll('.oxford-flip')) for (const animation of surface.getAnimations()) animation.finish()
    })
    await expect(card.locator('.oxford-flip')).toHaveCount(1)
  }
  await step(page, 'ArrowDown')
  await expect(currentCard(page)).toHaveAttribute('data-lemma', 'dedicate')
  await expect(card.locator('.oxford-slide-leaving').getByTestId('oxford-sentence')).toHaveText('I meditate every morning.')
  await inspectSlide(1)
  await step(page, 'ArrowUp')
  await expect(currentCard(page)).toHaveAttribute('data-lemma', 'meditate')
  await inspectSlide(-1)
  await slideStyle.evaluate(element => element.parentNode?.removeChild(element))
  await step(page, 'ArrowDown')
  await card.focus()
  await card.press('ArrowDown')
  await expect(currentCard(page)).toHaveAttribute('data-lemma', 'commute')
  await step(page, 'ArrowUp')
  await expect(currentCard(page)).toHaveAttribute('data-lemma', 'dedicate')
  await expect(card.locator('.oxford-slide-active')).toHaveCount(0)
  if (info.project.use.isMobile) {
    const surface = currentContent(page).locator('.oxford-surface')
    await surface.scrollIntoViewIfNeeded()
    await expect(currentContent(page).getByTestId('oxford-sentence')).toContainText('dedicate')
    const box = (await currentContent(page).getByTestId('oxford-sentence').locator('.target-word').boundingBox())!
    const cdp = await page.context().newCDPSession(page)
    const x = box.x + box.width / 2, y = box.y + box.height / 2
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    for (let step = 1; step <= 6; step++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - step * 16 }] })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await expect(currentCard(page)).toHaveAttribute('data-lemma', 'commute')
    await expect(card.locator('.oxford-slide-active')).toHaveCount(0)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    for (let step = 1; step <= 6; step++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + step * 16 }] })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await expect(currentCard(page)).toHaveAttribute('data-lemma', 'dedicate')
    await cdp.detach()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  } else {
    await card.dispatchEvent('wheel', { deltaY: 100 })
    await expect(currentCard(page)).toHaveAttribute('data-lemma', 'commute')
  }
  await expect(card.locator('.oxford-slide-active')).toHaveCount(0)
  await expect(card.locator('.oxford-flip')).toHaveCount(1)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await step(page, 'ArrowUp')
  await expect(card.locator('.oxford-flip')).toHaveCount(1)
  expect(await currentContent(page).evaluate(element => element.getAnimations().length)).toBe(0)
  await configureDiscovery(page, { level: 'B2' })
  await expect(currentCard(page)).toHaveAttribute('data-lemma', 'dedicate')
  await expect(card.locator('.oxford-stack-layer')).toHaveCount(0)
  expect(await counts(page)).toEqual({ words: 0, cards: 0, events: 0 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('the complete bundled Oxford snapshot loads without touching the private library', async ({ page }, info) => {
  const calls: string[] = []
  await page.route('**/api/dictionary?**', route => { calls.push(route.request().url()); return route.abort() })
  await page.goto('/')
  await page.getByRole('link', { name: '发现单词', exact: true }).click()
  await expect(currentContent(page).getByTestId('oxford-sentence')).toBeVisible()
  await expect(page.locator('.oxford-credit')).toHaveCount(0)
  await expect(currentCard(page).getByRole('button', { name: '收藏', exact: true })).toHaveCount(0)
  await expect(page.getByText('上滑下一个 · 下滑返回', { exact: true })).toHaveCount(0)
  for (let i = 0; i < 10; i++) {
    await step(page, 'ArrowDown')
    await expect(currentContent(page).getByTestId('oxford-sentence')).toBeVisible()
    await expect(page.getByText('正在加载例句…', { exact: true })).toHaveCount(0)
  }
  await page.reload()
  await expect(currentContent(page).getByTestId('oxford-sentence')).toBeVisible()
  expect(calls).toEqual([])
  expect(await counts(page)).toEqual({ words: 0, cards: 0, events: 0 })
  await page.screenshot({ path: info.outputPath(`oxford-pool-${info.project.name}.png`), fullPage: true })
})

test('bundled sentences display without lookup and tapping a word opens a read-only lookup with confirmed collection', async ({ page }, info) => {
  const calls: string[] = []
  page.on('request', request => { if (request.url().includes('/api/dictionary?')) calls.push(new URL(request.url()).searchParams.get('word')!) })
  await setup(page)
  expect(calls).toEqual([])
  const sentence = currentContent(page).getByTestId('oxford-sentence')
  const target = sentence.getByRole('button', { name: '查询单词 meditate', exact: true })
  await expect(target).toHaveCSS('font-weight', '700')
  await expect(target).toHaveCSS('text-decoration-line', 'underline')
  await page.screenshot({ path: info.outputPath('sentence.png'), fullPage: true })
  await target.click()
  const lookup = page.getByRole('dialog', { name: '查词', exact: true })
  await expect(lookup.getByText('冥想；沉思', { exact: true })).toBeVisible()
  expect(calls).toEqual([])
  expect(await counts(page)).toEqual({ words: 0, cards: 0, events: 0 })
  await page.screenshot({ path: info.outputPath('lookup.png') })
  await lookup.getByRole('button', { name: '关闭查词', exact: true }).click()
  await sentence.getByRole('button', { name: '查询单词 every', exact: true }).click()
  await expect(lookup.getByText('每个', { exact: true })).toBeVisible()
  expect(calls).toEqual([])
  await page.keyboard.press('Escape')
  await expect(lookup).toHaveCount(0)
  await expect(page.locator('body')).not.toHaveCSS('position', 'fixed')
  await expect(sentence).toHaveText('I meditate every morning.')
  expect(await counts(page)).toEqual({ words: 0, cards: 0, events: 0 })
  await target.click()
  await lookup.getByRole('button', { name: '收藏', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '添加单词' })
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('冥想；沉思')
  await dialog.getByRole('button', { name: '添加到词库', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  await expect(currentCard(page).locator('.oxford-front').getByText('已收藏', { exact: true })).toBeVisible()
  expect(await counts(page)).toEqual({ words: 1, cards: 3, events: 0 })
  await configureDiscovery(page, { onlyNew: true })
  await expect(currentCard(page)).not.toHaveAttribute('data-lemma', 'meditate')
  await configureDiscovery(page, { level: 'A1' })
  await expect(page.getByRole('heading', { name: '当前范围没有可抽取的单词', exact: true })).toBeVisible()
  await page.reload()
  expect(await counts(page)).toEqual({ words: 1, cards: 3, events: 0 })
})

test('browsing never starts dictionary requests and failed local example packs can be retried', async ({ page }) => {
  await setup(page)
  const calls: string[] = []
  await page.route('**/api/dictionary?**', route => { calls.push(route.request().url()); return route.abort() })
  await step(page, 'ArrowDown')
  await expect(currentContent(page).getByTestId('oxford-sentence')).toHaveText('We dedicate time to learning.')
  await step(page, 'ArrowDown')
  await expect(currentContent(page).getByTestId('oxford-sentence')).toHaveText('They commute by train.')
  await step(page, 'ArrowUp')
  await expect(currentContent(page).getByTestId('oxford-sentence')).toHaveText('We dedicate time to learning.')
  await page.route('**/data/oxford-5000-examples.json', route => route.fulfill({ status: 503 }))
  await page.reload()
  await expect(page.getByRole('alert').filter({ hasText: '本地例句包' })).toBeVisible()
  await page.route('**/data/oxford-5000-examples.json', route => route.fulfill({ json: examplePack }))
  await page.getByRole('button', { name: '重新读取', exact: true }).click()
  await expect(currentCard(page)).toHaveAttribute('data-lemma', 'meditate')
  expect(await counts(page)).toEqual({ words: 0, cards: 0, events: 0 })
  expect(calls).toEqual([])
})

test('ignored words stay excluded after changing filters, reshuffling, going back and reloading', async ({ page }) => {
  await setup(page)
  const ignore = page.getByRole('button', { name: '忽略此词', exact: true })
  await expect(ignore).toBeVisible()
  await ignore.click()
  await expect(currentCard(page)).toHaveAttribute('data-lemma', 'dedicate')
  await step(page, 'ArrowUp')
  await expect(currentCard(page)).toHaveAttribute('data-lemma', 'dedicate')
  await step(page, 'ArrowDown')
  await step(page, 'ArrowUp')
  await expect(currentCard(page)).toHaveAttribute('data-lemma', 'dedicate')
  await configureDiscovery(page, { level: 'A1' })
  await expect(page.getByRole('heading', { name: '当前范围没有可抽取的单词', exact: true })).toBeVisible()
  await page.getByRole('link', { name: '调整选词设置', exact: true }).click()
  await page.getByRole('region', { name: '发现单词', exact: true }).getByLabel('CEFR 等级', { exact: true }).selectOption('all')
  await page.getByRole('link', { name: '重新抽取', exact: true }).click()
  await expect(currentCard(page)).not.toHaveAttribute('data-lemma', 'meditate')
  await configureDiscovery(page)
  await expect(currentCard(page)).not.toHaveAttribute('data-lemma', 'meditate')
  await page.reload()
  await expect(currentCard(page)).toHaveAttribute('data-lemma', 'dedicate')
  expect(await counts(page)).toEqual({ words: 0, cards: 0, events: 0 })
})

test('ignoring the last remaining word preserves an empty pool after reload', async ({ page }) => {
  await setup(page)
  for (const lemma of ['meditate', 'dedicate', 'commute']) {
    await expect(currentCard(page)).toHaveAttribute('data-lemma', lemma)
    await page.getByRole('button', { name: '忽略此词', exact: true }).click()
  }
  await expect(page.getByRole('heading', { name: '当前范围没有可抽取的单词', exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: '当前范围没有可抽取的单词', exact: true })).toBeVisible()
  expect(await counts(page)).toEqual({ words: 0, cards: 0, events: 0 })
})

test('a failed ignore write retains the current word and can be retried safely', async ({ page }) => {
  await setup(page)
  await page.evaluate(() => {
    const original = Storage.prototype.setItem
    let fail = true
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('wordforge-oxford-ignored-v1:') && fail) {
        fail = false
        throw new DOMException('storage full', 'QuotaExceededError')
      }
      original.call(this, key, value)
    }
  })
  await page.getByRole('button', { name: '忽略此词', exact: true }).click()
  await expect(page.getByRole('alert').filter({ hasText: '未能保存忽略记录' })).toBeVisible()
  await expect(currentCard(page)).toHaveAttribute('data-lemma', 'meditate')
  await page.getByRole('button', { name: '忽略此词', exact: true }).click()
  await expect(currentCard(page)).toHaveAttribute('data-lemma', 'dedicate')
  await page.reload()
  await expect(currentCard(page)).toHaveAttribute('data-lemma', 'dedicate')
  expect(await counts(page)).toEqual({ words: 0, cards: 0, events: 0 })
})

test('an ignore in another tab removes the word from the open deck too', async ({ page, context }) => {
  await setup(page)
  const second = await context.newPage()
  try {
    await setup(second)
    await page.getByRole('button', { name: '忽略此词', exact: true }).click()
    await expect(currentCard(second)).toHaveAttribute('data-lemma', 'dedicate')
    await second.getByRole('button', { name: '忽略此词', exact: true }).click()
    await expect(currentCard(page)).toHaveAttribute('data-lemma', 'commute')
    await page.reload()
    await expect(currentCard(page)).toHaveAttribute('data-lemma', 'commute')
    expect(await counts(page)).toEqual({ words: 0, cards: 0, events: 0 })
  } finally { await second.close() }
})

test('ignoring a collected word preserves its word record, cards and review history', async ({ page }) => {
  await setup(page)
  await page.evaluate(async () => {
    const path = '/src/adapters/database.ts'
    const { repository } = await import(/* @vite-ignore */ path)
    await repository.saveWord({ lemma: 'meditate', meaningZh: '冥想', definition: 'To think quietly.',
      phonetic: '', exampleText: '', exampleTranslation: '', tags: [] })
  })
  await page.reload()
  await expect(currentCard(page).locator('.oxford-front').getByText('已收藏', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '忽略此词', exact: true }).click()
  await expect(currentCard(page)).toHaveAttribute('data-lemma', 'dedicate')
  expect(await counts(page)).toEqual({ words: 1, cards: 3, events: 0 })
  await page.goto('/words')
  await expect(page.getByRole('heading', { name: 'meditate', exact: true })).toBeVisible()
})

test('discovery settings live on the settings page and keep filtering after returning and refreshing', async ({ page }) => {
  await setup(page)
  await configureDiscovery(page, { level: 'B2', onlyNew: true })
  await expect(currentCard(page)).toHaveAttribute('data-lemma', 'dedicate')
  await page.reload()
  await expect(currentCard(page)).toHaveAttribute('data-lemma', 'dedicate')
  await page.goto('/settings#discover-settings')
  const settings = page.getByRole('region', { name: '发现单词', exact: true })
  await expect(settings.getByLabel('CEFR 等级', { exact: true })).toHaveValue('B2')
  await expect(settings.getByRole('checkbox', { name: '只看未收藏', exact: true })).toBeChecked()
  await settings.getByRole('link', { name: '重新抽取', exact: true }).click()
  await expect(currentCard(page)).toHaveAttribute('data-lemma', 'dedicate')
  expect(await counts(page)).toEqual({ words: 0, cards: 0, events: 0 })
})

test('collecting another word from the sentence keeps the current example and its target', async ({ page }) => {
  await setup(page)
  await configureDiscovery(page, { onlyNew: true })
  const sentence = currentContent(page).getByTestId('oxford-sentence')
  await sentence.getByRole('button', { name: '查询单词 every', exact: true }).click()
  const lookup = page.getByRole('dialog', { name: '查词', exact: true })
  await expect(lookup.getByText('每个', { exact: true })).toBeVisible()
  await lookup.getByRole('button', { name: '收藏', exact: true }).click()
  const editor = page.getByRole('dialog', { name: '添加单词', exact: true })
  await expect(editor.getByLabel(/^英文单词/)).toHaveValue('every')
  await expect(editor.getByLabel('中文核心释义')).toHaveValue('每个')
  await editor.getByRole('button', { name: '添加到词库', exact: true }).click()
  await expect(editor).toHaveCount(0)
  await expect(currentCard(page)).toHaveAttribute('data-lemma', 'meditate')
  await expect(sentence).toHaveText('I meditate every morning.')
  await expect(sentence.locator('.target-word')).toHaveText('meditate')
  expect(await counts(page)).toEqual({ words: 1, cards: 3, events: 0 })
  await sentence.getByRole('button', { name: '查询单词 every', exact: true }).click()
  await expect(lookup.getByRole('link', { name: '查看已收藏', exact: true })).toBeVisible()
  await expect(lookup.getByRole('button', { name: '收藏', exact: true })).toHaveCount(0)
})

test('words without saved examples are excluded from the feed without starting a live request', async ({ page }) => {
  await setup(page)
  const missing = { ...examplePack, coveredWordCount: 2, exampleCount: 2, words: examplePack.words.filter(word => word.lemma !== 'dedicate'), missingLemmas: ['dedicate'] }
  await page.route('**/data/oxford-5000-examples.json', route => route.fulfill({ json: missing }))
  const calls: string[] = []
  await page.route('**/api/dictionary?**', route => { calls.push(route.request().url()); return route.abort() })
  await page.reload()
  await step(page, 'ArrowDown')
  await expect(currentCard(page)).toHaveAttribute('data-lemma', 'commute')
  await expect(currentContent(page).getByTestId('oxford-sentence')).toHaveText('They commute by train.')
  await configureDiscovery(page, { level: 'B2' })
  await expect(page.getByRole('heading', { name: '当前范围没有可抽取的单词', exact: true })).toBeVisible()
  expect(calls).toEqual([])
  expect(await counts(page)).toEqual({ words: 0, cards: 0, events: 0 })
})

test('a private saved example remains available when its word is absent from the shared pack', async ({ page }) => {
  await setup(page)
  await page.route('**/data/oxford-5000-examples.json', route => route.fulfill({ json: {
    ...examplePack, coveredWordCount: 2, exampleCount: 2, words: examplePack.words.filter(word => word.lemma !== 'dedicate'), missingLemmas: ['dedicate'],
  } }))
  await page.evaluate(async () => {
    const path = '/src/adapters/database.ts'
    const { repository } = await import(/* @vite-ignore */ path)
    await repository.saveWord({ lemma: 'dedicate', meaningZh: '献给', definition: 'To give something to someone.', phonetic: '',
      exampleText: 'We dedicate this book to our teacher.', exampleTranslation: '', tags: [] })
  })
  const calls: string[] = []
  await page.route('**/api/dictionary?**', route => { calls.push(route.request().url()); return route.abort() })
  await configureDiscovery(page, { level: 'B2' })
  await expect(currentContent(page).getByTestId('oxford-sentence')).toHaveText('We dedicate this book to our teacher.')
  await currentContent(page).getByTestId('oxford-sentence').getByRole('button', { name: '查询单词 dedicate', exact: true }).click()
  const lookup = page.getByRole('dialog', { name: '查词', exact: true })
  await expect(lookup.getByRole('heading', { name: '献给', exact: true })).toBeVisible()
  await expect(lookup.getByRole('link', { name: '查看已收藏', exact: true })).toBeVisible()
  expect(calls).toEqual([])
  expect(await counts(page)).toEqual({ words: 1, cards: 3, events: 0 })
})

test('a stale example pack is rejected and a fresh retry restores the sentence feed', async ({ page }) => {
  await setup(page)
  await page.route('**/data/oxford-5000-examples.json', route => route.fulfill({ json: { ...examplePack, oxfordSourceSha256: 'c'.repeat(64) } }))
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('本地例句包无效或与词表版本不匹配')
  await expect(currentCard(page)).toHaveCount(0)
  await page.route('**/data/oxford-5000-examples.json', route => route.fulfill({ json: examplePack }))
  await page.getByRole('button', { name: '重新读取', exact: true }).click()
  await expect(currentContent(page).getByTestId('oxford-sentence')).toHaveText('I meditate every morning.')
})

test('dismissing a pending lookup prevents late results from replacing a different lookup', async ({ page }) => {
  await setup(page)
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route(`**/aliases/${lookupBucket('every')}.json`, async route => {
    await gate
    await route.fulfill({ json: { every: ['2'] } }).catch(() => undefined)
  })
  const sentence = currentContent(page).getByTestId('oxford-sentence')
  await sentence.getByRole('button', { name: '查询单词 every', exact: true }).click()
  const lookup = page.getByRole('dialog', { name: '查词', exact: true })
  await expect(lookup.getByText('正在查词…', { exact: true })).toBeVisible()
  await lookup.getByRole('button', { name: '关闭查词', exact: true }).click()
  await sentence.getByRole('button', { name: '查询单词 meditate', exact: true }).click()
  release()
  await expect(lookup.getByText('冥想；沉思', { exact: true })).toBeVisible()
  await expect(lookup.getByText('每个', { exact: true })).toHaveCount(0)
  expect(await counts(page)).toEqual({ words: 0, cards: 0, events: 0 })
})

test('long lookup results scroll inside the dialog and keep close and collect reachable', async ({ page }, info) => {
  await setup(page)
  if (info.project.use.isMobile) await page.setViewportSize({ width: 320, height: 568 })
  await page.route(`**/entries/${lookupBucket('2')}.json`, route => route.fulfill({ json: { '2': { headword: 'every', blocks: Array.from({ length: 100 }, () => '每个') } } }))
  await currentContent(page).getByTestId('oxford-sentence').getByRole('button', { name: '查询单词 every', exact: true }).click()
  const lookup = page.getByRole('dialog', { name: '查词', exact: true })
  await expect(lookup.getByText('每个', { exact: true })).toHaveCount(100)
  const body = lookup.locator('.lookup-body')
  await body.evaluate(element => { element.scrollTop = element.scrollHeight })
  await expect.poll(() => body.evaluate(element => element.scrollTop)).toBeGreaterThan(100)
  await expect(lookup.getByRole('button', { name: '关闭查词', exact: true })).toBeInViewport()
  await expect(lookup.getByRole('button', { name: '收藏', exact: true })).toBeInViewport()
  expect(await lookup.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  await lookup.getByRole('button', { name: '关闭查词', exact: true }).click()
  await expect(page.locator('body')).not.toHaveCSS('position', 'fixed')
})

test('collection fetches the complete online result and paired MW choices only after confirmation', async ({ page }) => {
  await setup(page)
  await page.goto('/settings')
  await page.getByLabel('首选音标与录音来源').selectOption('merriam-webster')
  await page.goto('/discover')
  const result = lookupFor('meditate')
  const entry = result.entries[0]!
  const credit = { name: 'Merriam-Webster Learners Dictionary', url: 'https://dictionaryapi.com/products/api-learners-dictionary', exportable: false }
  entry.phonetic = mwPronunciation.transcription
  entry.enrichment.pronunciation = structuredClone(mwPronunciation)
  entry.enrichment.sources.phonetic = credit
  result.entries.push({ ...structuredClone(entry), id: 'meditate:consider', definition: 'To consider carefully.', meaningZh: '仔细考虑', exampleText: 'We meditate on the question.', exampleTranslation: '我们仔细思考这个问题。' })
  result.wordForms = [{ lemma: 'meditated', relation: 'inflection', label: 'past tense', partOfSpeech: 'verb', source: credit }]
  result.frequency = { zipf: 3.5, dataset: frequencyDataset, source: frequencySource }
  result.warnings = ['保留本次查词的来源提示。']
  result.pronunciation = { source: 'merriam-webster', warnings: [], choices: [
    { id: 'mw-first', label: 'First pronunciation', pronunciation: mwPronunciation, credit },
    { id: 'mw-second', label: 'Second pronunciation', pronunciation: { ...mwPronunciation, transcription: 'ˈme-də-ˌtāt', recordingUrl: 'https://media.merriam-webster.com/audio/prons/en/us/mp3/m/medita02.mp3' }, credit },
  ] }
  const calls: string[] = []
  await page.route('**/api/dictionary?**', route => { calls.push('dictionary'); return route.fulfill({ json: result }) })
  await page.route('**/api/pronunciation?**', route => { calls.push('pronunciation'); return route.fulfill({ json: result.pronunciation }) })
  await currentContent(page).getByTestId('oxford-sentence').getByRole('button', { name: '查询单词 meditate', exact: true }).click()
  const lookup = page.getByRole('dialog', { name: '查词', exact: true })
  await expect(lookup.getByText('冥想；沉思', { exact: true })).toBeVisible()
  await lookup.getByRole('button', { name: '收藏', exact: true }).click()
  const editor = page.getByRole('dialog', { name: '添加单词', exact: true })
  await expect(editor.getByLabel('中文核心释义')).toHaveValue('冥想；沉思')
  expect(calls).toEqual(['dictionary'])
  await expect(editor.getByLabel('词义 2 中文释义')).toHaveValue('仔细考虑')
  await expect(editor.getByRole('region', { name: '词族参考' })).toContainText('meditated')
  await expect(editor.getByText('保留本次查词的来源提示。', { exact: true })).toBeVisible()
  await expect(editor.getByLabel('音标与真人发音来源')).toHaveValue('merriam-webster')
  await expect(editor.getByLabel('选择配套读音').locator('option')).toHaveCount(3)
  await expect(editor.getByLabel('发音标注')).toHaveValue(mwPronunciation.transcription)
  expect(await counts(page)).toEqual({ words: 0, cards: 0, events: 0 })
  await editor.getByLabel('选择配套读音').selectOption('mw-second')
  await expect(editor.getByLabel('发音标注')).toHaveValue('ˈme-də-ˌtāt')
  await editor.getByRole('button', { name: '添加到词库', exact: true }).click()
  await expect(editor).toHaveCount(0)
  expect(calls).toEqual(['dictionary'])
  expect(await counts(page)).toEqual({ words: 1, cards: 3, events: 0 })
  const saved = await page.evaluate(async () => {
    const path = '/src/adapters/database.ts'
    return (await (await import(/* @vite-ignore */ path)).repository.snapshot()).words[0]
  })
  expect(saved.senses).toHaveLength(2)
  expect(saved.enrichment.frequency).toEqual(result.frequency)
  expect(saved.enrichment.wordForms).toEqual(result.wordForms)
  expect(saved.enrichment.pronunciation.recordingUrl).toContain('medita02.mp3')
})

test('changing the collected spelling performs a new lookup and clears the previous word content', async ({ page }) => {
  await setup(page)
  const calls: string[] = []
  await page.route('**/api/dictionary?**', route => {
    const lemma = new URL(route.request().url()).searchParams.get('word')!
    calls.push(lemma)
    return route.fulfill({ json: lookupFor(lemma) })
  })
  await currentContent(page).getByTestId('oxford-sentence').getByRole('button', { name: '查询单词 meditate', exact: true }).click()
  const lookup = page.getByRole('dialog', { name: '查词', exact: true })
  await expect(lookup.getByText('冥想；沉思', { exact: true })).toBeVisible()
  await lookup.getByRole('button', { name: '收藏', exact: true }).click()
  const editor = page.getByRole('dialog', { name: '添加单词', exact: true })
  await expect(editor.getByLabel('中文核心释义')).toHaveValue('冥想；沉思')
  expect(calls).toEqual(['meditate'])
  await editor.getByLabel('英文单词').fill('dedicate')
  await expect(editor.getByLabel('中文核心释义')).toHaveValue('致力')
  await expect(editor.getByLabel('英文例句', { exact: false }).first()).toHaveValue('We dedicate time to learning.')
  expect(calls).toEqual(['meditate', 'dedicate'])
  await editor.getByRole('button', { name: '关闭', exact: true }).click()
  expect(await counts(page)).toEqual({ words: 0, cards: 0, events: 0 })
})

test('collection after a local lookup failure still tries the online dictionary and allows retry', async ({ page }) => {
  await setup(page)
  await page.route('**/data/oxford-chinese/**', route => route.fulfill({ status: 503 }))
  let calls = 0
  await page.route('**/api/dictionary?**', route => { calls++; return route.fulfill({ status: 502, json: { error: '本次查词服务暂不可用。' } }) })
  await currentContent(page).getByTestId('oxford-sentence').getByRole('button', { name: '查询单词 meditate', exact: true }).click()
  const lookup = page.getByRole('dialog', { name: '查词', exact: true })
  await expect(lookup.getByRole('alert')).toContainText('本地词典暂不可用')
  await lookup.getByRole('button', { name: '收藏', exact: true }).click()
  const editor = page.getByRole('dialog', { name: '添加单词', exact: true })
  await expect(editor.getByRole('alert')).toContainText('本次查词服务暂不可用。')
  await expect(editor.getByRole('button', { name: '手动填写', exact: true }).first()).toBeVisible()
  expect(calls).toBe(1)
  await mockDictionary(page)
  await editor.getByRole('button', { name: '重新查询', exact: true }).click()
  await expect(editor.getByLabel('中文核心释义')).toHaveValue('冥想；沉思')
  await editor.getByRole('button', { name: '关闭', exact: true }).click()
  expect(await counts(page)).toEqual({ words: 0, cards: 0, events: 0 })
})

test('collection fetches online senses then completes missing Chinese', async ({ page }) => {
  await setup(page)
  const result = lookupFor('meditate')
  result.entries[0]!.meaningZh = ''
  result.entries[0]!.exampleTranslation = ''
  delete result.entries[0]!.enrichment.sources.meaningZh
  delete result.entries[0]!.enrichment.sources.exampleTranslation
  let dictionaryCalls = 0, generations = 0
  await page.route('**/api/dictionary?**', route => { dictionaryCalls++; return route.fulfill({ json: result }) })
  await page.route('**/api/learning-content?capabilities=1', route => route.fulfill({ json: { configured: true, model: 'handoff-test', promptVersion: 'handoff-v1' } }))
  await page.route('**/api/learning-content', route => {
    generations++
    const payload = route.request().postDataJSON()
    expect(payload.lemma).toBe('meditate')
    expect(payload.senses[0].definition).toBe(result.entries[0]!.definition)
    expect(payload.senses[0].exampleText).toBe('I meditate every morning.')
    return route.fulfill({ json: { senses: payload.senses.map((sense: object) => ({ ...sense, meaningZh: '冥想', exampleTranslation: '我每天早晨冥想。' })), model: 'handoff-test', promptVersion: 'handoff-v1' } })
  })
  await currentContent(page).getByTestId('oxford-sentence').getByRole('button', { name: '查询单词 meditate', exact: true }).click()
  const lookup = page.getByRole('dialog', { name: '查词', exact: true })
  await expect(lookup.getByText('I meditate every morning.', { exact: true })).toBeVisible()
  expect(generations).toBe(0)
  await lookup.getByRole('button', { name: '收藏', exact: true }).click()
  const editor = page.getByRole('dialog', { name: '添加单词', exact: true })
  await expect(editor.getByLabel('中文核心释义')).toHaveValue('冥想')
  await expect(editor.getByLabel(/^例句翻译/)).toHaveValue('我每天早晨冥想。')
  expect(dictionaryCalls).toBe(1)
  expect(generations).toBe(1)
  expect(await counts(page)).toEqual({ words: 0, cards: 0, events: 0 })
  await editor.getByRole('button', { name: '关闭', exact: true }).click()
})

test('quick lookup uses system speech even with recording-only preferences and defers all enrichment APIs until collect', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('wordforge-preferences-v1', JSON.stringify({ audioMode: 'recording-only' }))
    const calls: string[] = []
    Object.defineProperty(window, '__speechCalls', { value: calls })
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: class {
      text: string; lang = ''; rate = 1; onend: (() => void) | null = null
      constructor(text: string) { this.text = text }
    } })
    Object.defineProperty(window, 'speechSynthesis', { value: {
      cancel() {}, resume() {}, getVoices: () => [],
      speak(u: { text: string; onend: (() => void) | null }) { calls.push(u.text); setTimeout(() => u.onend?.(), 10) },
    } })
  })
  const apiCalls: string[] = []
  page.on('request', request => { if (/\/api\/(dictionary|pronunciation|learning-content|audio-download)/.test(request.url())) apiCalls.push(request.url()) })
  await setup(page)
  // App-wide account/settings startup requests are outside the lookup gesture.
  apiCalls.length = 0
  await currentContent(page).getByTestId('oxford-sentence').getByRole('button', { name: '查询单词 meditate', exact: true }).click()
  const lookup = page.getByRole('dialog', { name: '查词', exact: true })
  await expect(lookup.getByText('冥想；沉思', { exact: true })).toBeVisible()
  await lookup.getByRole('button', { name: '播放单词发音', exact: true }).click()
  await expect.poll(() => page.evaluate(() => Reflect.get(window, '__speechCalls'))).toEqual(['meditate'])
  expect(apiCalls).toEqual([])
  await lookup.getByRole('button', { name: '收藏', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '添加单词' }).getByLabel('中文核心释义')).toHaveValue('冥想；沉思')
  expect(apiCalls.filter(url => url.includes('/api/dictionary?'))).toHaveLength(1)
  expect(await counts(page)).toEqual({ words: 0, cards: 0, events: 0 })
})

test('the exported Oxford Chinese shards show real Chinese definitions and both IPA and NOAD', async ({ page }, info) => {
  await setup(page)
  await page.unroute('**/data/oxford-chinese/**')
  const calls: string[] = []
  await page.route('**/api/dictionary?**', route => { calls.push(route.request().url()); return route.abort() })
  await currentContent(page).getByTestId('oxford-sentence').getByRole('button', { name: '查询单词 meditate', exact: true }).click()
  const lookup = page.getByRole('dialog', { name: '查词', exact: true })
  await expect(lookup.locator('.local-entry')).toContainText('冥想')
  await expect(lookup.locator('.local-pronunciation')).toHaveText(['NOAD ˈmedəˌtāt', 'IPA ˈmɛdəˌteɪt'])
  await expect(lookup.locator('.local-pronunciations')).not.toContainText(/AmE|\||meditate/)
  expect(calls).toEqual([])
  await lookup.screenshot({ path: info.outputPath('lookup-pronunciations.png') })
})

for (const sample of [
  { word: 'works', sentence: 'She works hard to meditate every day.', headwords: ['work'], meaning: '工作' },
  { word: 'devastated', sentence: 'She was devastated and tried to meditate.', headwords: ['devastate'], meaning: '摧毁' },
  { word: 'hopping', sentence: 'I meditate after hopping around the garden.', headwords: ['hop', 'hop'], meaning: '单足跳行' },
  { word: 'went', sentence: 'She went home to meditate.', headwords: ['go', 'went'], meaning: '去' },
]) test(`system search index resolves ${sample.word} without online lookup or saving`, async ({ page }, info) => {
  await setup(page)
  const pack = structuredClone(examplePack)
  pack.words[0]!.examples[0]!.text = sample.sentence
  await page.route('**/data/oxford-5000-examples.json', route => route.fulfill({ json: pack }))
  await page.unroute('**/data/oxford-chinese/**')
  const calls: string[] = []
  await page.route('**/api/dictionary?**', route => { calls.push(route.request().url()); return route.abort() })
  await page.reload()
  const dictionaryRequests: string[] = []
  page.on('request', request => { if (request.url().includes('/data/oxford-chinese/')) dictionaryRequests.push(request.url()) })
  await currentContent(page).getByTestId('oxford-sentence').getByRole('button', { name: `查询单词 ${sample.word}`, exact: true }).click()
  const lookup = page.getByRole('dialog', { name: '查词', exact: true })
  await expect(lookup.locator('.lookup-lemma')).toHaveText(sample.word)
  await expect(lookup.locator('.local-entry h4')).toHaveText(sample.headwords)
  await expect(lookup.locator('.local-entry').first()).toContainText(sample.meaning)
  await expect(lookup.getByRole('alert')).toHaveCount(0)
  // One alias shard for the clicked spelling; no suffix candidate requests.
  expect(dictionaryRequests.filter(url => url.includes('/aliases/'))).toHaveLength(1)
  if (sample.headwords.length === 1) expect(dictionaryRequests).toHaveLength(3)
  expect(calls).toEqual([])
  expect(await counts(page)).toEqual({ words: 0, cards: 0, events: 0 })
  await lookup.screenshot({ path: info.outputPath(`lookup-${sample.word}.png`) })
})
