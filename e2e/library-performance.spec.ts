import { expect, test } from './fixtures'
import type { Locator } from '@playwright/test'
import { writeFile } from 'node:fs/promises'

async function activate(link: Locator, mobile: boolean) { if (mobile) await link.tap(); else await link.click() }

test('a large library limits initial rows and searches all words beyond the first page', async ({ page }, testInfo) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '学习概览', exact: true })).toBeVisible()
  const last = await page.evaluate(async () => {
    const databasePath = '/src/adapters/database.ts', schedulerPath = '/src/adapters/scheduler.ts'
    const { repository } = await import(/* @vite-ignore */ databasePath)
    const { createSchedule } = await import(/* @vite-ignore */ schedulerPath)
    const now = new Date().toISOString(), schedule = await createSchedule(new Date(now))
    const words = Array.from({ length: 1000 }, (_, index) => ({ id: `large-word-${index}`,
      lemma: `entry${String.fromCharCode(97 + Math.floor(index / 676), 97 + Math.floor(index / 26) % 26, 97 + index % 26)}`,
      meaningZh: `测试词义 ${index}`, definition: 'A word in a large library.', exampleText: 'This is a saved word.', exampleTranslation: '这是一个已保存的单词。',
      phonetic: '', tags: [], partOfSpeech: 'noun', contentSource: 'user', archivedAt: null, createdAt: new Date(Date.now() - index * 1000).toISOString(), updatedAt: now }))
    const cards = words.flatMap(word => ['recognition', 'spelling', 'listening'].map(cardType => {
      const id = `${word.id}-${cardType}`
      return { id, wordId: word.id, cardType, fsrsState: { ...schedule, cardId: id }, stage: 'new', dueAt: now, lastReviewAt: null,
        reviewCount: 0, version: 0, createdAt: now, updatedAt: now }
    }))
    await repository.replaceSnapshot({ words, cards, events: [] })
    for (const card of cards.filter(card => card.wordId === words[0]!.id)) {
      const subjective = card.cardType === 'recognition'
      await repository.review({ id: crypto.randomUUID(), cardId: card.id, expectedVersion: 0, reviewedAt: now,
        rating: 3, responseMs: 900, isCorrect: subjective ? null : true, answerText: subjective ? null : words[0]!.lemma })
    }
    return words.at(-1)!.lemma
  })
  await page.reload()
  await expect(page.getByRole('heading', { name: '学习概览', exact: true })).toBeVisible()
  const started = Date.now()
  await activate(page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '我的词库' }), testInfo.project.name === 'mobile')
  await expect(page.getByRole('heading', { name: /^我的词库/ })).toBeVisible()
  const rows = await page.locator('.word-row').count(), elapsed = Date.now() - started
  const metrics = JSON.stringify({ words: 1000, rows, elapsedMs: elapsed })
  await writeFile(testInfo.outputPath('library-render.json'), metrics)
  await testInfo.attach('library-render.json', { body: metrics, contentType: 'application/json' })
  console.log(JSON.stringify({ project: testInfo.project.name, words: 1000, rows, elapsedMs: elapsed }))
  expect(rows).toBe(100)
  await expect(page.locator('.word-row').first().locator('.card-summary')).toHaveText('3 / 3 种已练习')
  await expect(page.locator('.library-footnote')).toContainText('1000 个单词')
  await page.getByRole('searchbox', { name: '搜索词库' }).fill(last)
  await expect(page.locator('.word-row')).toHaveCount(1)
  await expect(page.getByRole('heading', { name: last, exact: true })).toBeVisible()
})

test('the library opens without downloading a late page module', async ({ page }, testInfo) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '学习概览', exact: true })).toBeVisible()
  let release = () => {}, requests = 0
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route('**/src/views/WordsView.vue*', async route => { requests++; await gate; await route.continue().catch(() => undefined) })
  try {
    await activate(page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '我的词库' }), testInfo.project.name === 'mobile')
    await expect(page.getByRole('heading', { name: /^我的词库/ })).toBeVisible()
    expect(requests).toBe(0)
  } finally { release() }
})

test('slow navigation shows progress and a failed page can be reopened', async ({ page }, testInfo) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '学习概览', exact: true })).toBeVisible()
  let release = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route('**/src/views/SettingsView.vue*', async route => { await gate; await route.continue().catch(() => undefined) })
  const nav = page.getByRole('navigation', { name: '主导航' })
  try {
    await activate(nav.getByRole('link', { name: '数据与设置' }), testInfo.project.name === 'mobile')
    await expect(page.getByRole('status', { name: '正在打开页面' })).toBeVisible()
    release()
    await expect(page.getByRole('heading', { name: '数据与设置', exact: true })).toBeVisible()
    await expect(page.getByRole('status', { name: '正在打开页面' })).toHaveCount(0)
    let failures = 0
    await page.route('**/src/views/StudyView.vue*', route => ++failures === 1 ? route.abort('failed') : route.continue())
    await activate(nav.getByRole('link', { name: /^专注复习/ }), testInfo.project.name === 'mobile')
    await expect(page.getByRole('alert').filter({ hasText: '页面加载失败' })).toBeVisible()
    await expect(page.getByRole('status', { name: '正在打开页面' })).toHaveCount(0)
    await page.getByRole('link', { name: '重新打开', exact: true }).click()
    await expect(page.getByRole('heading', { name: '专注复习', exact: true })).toBeVisible()
  } finally { release() }
})
