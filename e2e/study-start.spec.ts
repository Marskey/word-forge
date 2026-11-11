import { expect, test } from './fixtures'
import type { Page } from '@playwright/test'

async function setup(page: Page) {
  await page.route('**/src/adapters/cloud-repository.ts*', route => route.fulfill({ contentType: 'text/javascript', body: `
    import { LocalRepository } from '/src/adapters/database.ts';
    export class CloudRepository extends LocalRepository {
      constructor() { super('wordforge-v1'); }
      async snapshot() {
        if (window.__holdStudyRefresh && location.pathname === '/study') {
          window.__studyRefreshStarted = true;
          await new Promise(resolve => {
            window.__studyRefreshGates ??= [];
            window.__studyRefreshGates.push(resolve);
          });
          if (window.__failStudyRefresh) {
            window.__failStudyRefresh = false;
            throw new Error('测试同步失败，请重试。');
          }
        }
        return super.snapshot();
      }
    }` }))
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '学习概览', exact: true })).toBeVisible()
  const id = await page.evaluate(async () => {
    const path = '/src/adapters/database.ts'
    const { repository } = await import(/* @vite-ignore */ path)
    const word = await repository.saveWord({ lemma: 'meditate', meaningZh: '冥想', definition: 'To think quietly.',
      exampleText: 'I meditate daily.', exampleTranslation: '我每天冥想。', phonetic: '', tags: [] })
    return word.id as string
  })
  await page.reload()
  await expect(page.getByRole('link', { name: '开始今日复习', exact: true })).toBeVisible()
  return id
}
async function hold(page: Page, fail = false) {
  await page.evaluate(fail => { Reflect.set(window, '__holdStudyRefresh', true); Reflect.set(window, '__failStudyRefresh', fail) }, fail)
}
async function release(page: Page) {
  await page.evaluate(() => {
    Reflect.set(window, '__holdStudyRefresh', false)
    for (const resolve of (Reflect.get(window, '__studyRefreshGates') ?? []) as (() => void)[]) resolve()
    Reflect.set(window, '__studyRefreshGates', [])
  })
}
async function waitForSync(page: Page) {
  await expect.poll(() => page.evaluate(() => Boolean(Reflect.get(window, '__studyRefreshStarted')))).toBe(true)
}

test('home review never shows the training selector while its fresh cloud snapshot is pending', async ({ page }, testInfo) => {
  await setup(page)
  await hold(page)
  try {
    const start = page.getByRole('link', { name: '开始今日复习', exact: true })
    if (testInfo.project.name === 'mobile') await start.tap()
    else await start.click()
    await expect(page).toHaveURL(/\/study\?start=all$/)
    await waitForSync(page)
    await expect(page.getByRole('heading', { name: '选择训练', exact: true })).toHaveCount(0)
    await expect(page.getByRole('status', { name: '正在准备复习' })).toBeVisible()
    await release(page)
    await expect(page.getByLabel('英文拼写', { exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: '选择训练', exact: true })).toHaveCount(0)
    await expect(page.getByRole('status', { name: '正在准备复习' })).toHaveCount(0)
  } finally { await release(page) }
})

test('a failed auto-start returns to the selector and can be retried', async ({ page }) => {
  await setup(page)
  await hold(page, true)
  try {
    await page.getByRole('link', { name: '开始今日复习', exact: true }).click()
    await waitForSync(page)
    await release(page)
    await expect(page.getByRole('alert')).toHaveText('测试同步失败，请重试。')
    await expect(page.getByRole('heading', { name: '选择训练', exact: true })).toBeVisible()
    await expect(page.getByRole('status', { name: '正在准备复习' })).toHaveCount(0)
    await page.getByRole('button', { name: '开始练习 · 1 张卡片', exact: true }).click()
    await expect(page.getByLabel('英文拼写', { exact: true })).toBeVisible()
  } finally { await release(page) }
})

test('an empty refreshed queue exits preparation and a direct study visit still offers mode selection', async ({ page }) => {
  const id = await setup(page)
  await hold(page)
  try {
    await page.getByRole('link', { name: '开始今日复习', exact: true }).click()
    await waitForSync(page)
    await page.evaluate(async id => {
      const path = '/src/adapters/database.ts'
      const { repository } = await import(/* @vite-ignore */ path)
      await repository.archiveWord(id, true)
    }, id)
    await release(page)
    await expect(page.getByRole('heading', { name: '选择训练', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '当前没有到期卡片', exact: true })).toBeDisabled()
    await expect(page.getByRole('status', { name: '正在准备复习' })).toHaveCount(0)
    await page.goto('/study?mode=recognition')
    await expect(page.getByRole('heading', { name: '选择训练', exact: true })).toBeVisible()
  } finally { await release(page) }
})
