import { expect, test } from './fixtures'
import type { Page } from '@playwright/test'

async function seedLongWord(page: Page) {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '学习概览', exact: true })).toBeVisible()
  await page.evaluate(async () => {
    const path = '/src/adapters/database.ts'
    const { repository } = await import(/* @vite-ignore */ path)
    const source = { name: 'Merriam-Webster Learners Dictionary', url: 'https://dictionaryapi.com/products/api-learners-dictionary', exportable: false }
    await repository.saveWord({ lemma: 'adverb', meaningZh: '副词', partOfSpeech: 'noun', phonetic: '', tags: [],
      definition: 'A word that describes a verb, an adjective, another adverb, or a sentence.',
      exampleText: 'The words home and hard are adverbs.', exampleTranslation: 'home 和 hard 都是副词。',
      enrichment: { lemma: 'adverb', entryId: 'adverb', sources: { definition: source, exampleText: source }, wordForms: [
        { lemma: 'adverbial', relation: 'derived', partOfSpeech: 'adjective', label: '', source },
        { lemma: 'adverbially', relation: 'derived', partOfSpeech: 'adverb', label: '', source },
        { lemma: 'adverbs', relation: 'inflection', partOfSpeech: 'noun', label: 'plural', source },
      ] } })
  })
}

for (const submit of ['enter', 'button'] as const) test(`a long review answer submitted by ${submit} keeps its reading position and all bottom actions remain reachable`, async ({ page }, testInfo) => {
  await seedLongWord(page)
  await page.goto('/study?mode=spelling')
  await page.getByRole('button', { name: '开始练习' }).click()
  const input = page.getByLabel('英文拼写', { exact: true })
  await input.fill('adverb')
  await input.evaluate(element => {
    element.addEventListener('blur', () => { document.body.dataset.reviewInputBlurred = String(element.isConnected) }, { once: true })
    element.closest('form')!.addEventListener('submit', () => { document.body.dataset.reviewReadingTop = String(scrollY) }, { capture: true, once: true })
  })
  await input.evaluate(element => element.scrollIntoView({ block: 'center' }))
  if (submit === 'enter') await input.press('Enter')
  else if (testInfo.project.use.isMobile) await page.getByRole('button', { name: '检查拼写' }).tap()
  else await page.getByRole('button', { name: '检查拼写' }).click()
  await expect(page.getByRole('region', { name: '词族参考' })).toBeVisible()
  // Revealing the answer must not automatically jump past it to the ratings.
  await expect.poll(() => page.evaluate(() => Math.abs(scrollY - Number(document.body.dataset.reviewReadingTop)))).toBeLessThan(3)
  await expect(input).toHaveCount(0)
  await expect(page.locator('body')).toHaveAttribute('data-review-input-blurred', 'true')
  const buttons = page.locator('.rating-button')
  await expect(buttons).toHaveCount(4)
  const viewport = page.viewportSize()!
  for (const height of [viewport.height, 390, viewport.height]) {
    await page.setViewportSize({ width: viewport.width, height })
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    for (const button of await buttons.all()) {
      expect(await button.evaluate(element => {
        const box = element.getBoundingClientRect(), viewport = window.visualViewport
        const top = viewport?.offsetTop ?? 0, bottom = top + (viewport?.height ?? innerHeight)
        return box.top >= top && box.bottom <= bottom && element.contains(document.elementFromPoint(box.x + box.width / 2, box.bottom - 2))
      })).toBe(true)
    }
    await expect(page.getByRole('button', { name: '跳过此卡片 →', exact: true })).toBeInViewport()
  }
  await page.screenshot({ path: testInfo.outputPath(`review-bottom-${submit}-${testInfo.project.name}.png`) })
  await page.getByRole('button', { name: /Good/ }).click()
  await expect(page.getByText('已保存 1 次复习')).toBeVisible()
})

test('the completed review result returns to the top after the final rating', async ({ page }) => {
  await seedLongWord(page)
  await page.goto('/study?mode=spelling')
  await page.getByRole('button', { name: '开始练习' }).click()
  const input = page.getByLabel('英文拼写', { exact: true })
  await input.fill('adverb')
  await input.press('Enter')
  await expect(page.getByRole('button', { name: /Good/ })).toBeVisible()
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0)
  await page.getByRole('button', { name: /Good/ }).click()
  await expect(page.getByRole('heading', { name: '本轮已完成', exact: true })).toBeVisible()
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0)
})
