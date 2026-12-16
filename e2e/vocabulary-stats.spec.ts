import { expect, test } from './fixtures'
import type { Page } from '@playwright/test'
import { createSchedule, schedulerAdapter, schedulerVersion } from '../src/adapters/scheduler'
import { vocabularyStats } from '../src/domain/vocabulary-stats'
import { cardTypes, type Snapshot, type StudyCard, type Word } from '../src/domain/models'
import { lookupFixture } from '../tests/fixtures/dictionary'

const now = new Date('2026-11-06T12:00:00Z')
const ago = (days: number) => new Date(now.getTime() - days * 86400000)
async function historicalVocabulary(): Promise<Snapshot> {
  const adapter = await schedulerAdapter()
  const words: Word[] = ['dedicate', 'dedicated', 'dedication'].map(lemma => ({ id: crypto.randomUUID(), lemma, meaningZh: '投入；专注', definition: 'To give your time to something.', exampleText: 'I dedicate time to learning.', exampleTranslation: '', phonetic: '', tags: [], contentSource: 'user', createdAt: ago(61).toISOString(), updatedAt: ago(1).toISOString(), archivedAt: null,
    enrichment: { lemma, entryId: lemma, sources: {}, wordForms: lemma === 'dedicate' ? ['dedicated', 'dedication'].map(value => ({ lemma: value, relation: 'derived', label: '', partOfSpeech: '', source: { name: 'Test dictionary', url: 'https://example.test' } })) : [] },
  }))
  const data: Snapshot = { words, cards: [], events: [] }
  for (const word of words) for (const type of cardTypes) {
    const card: StudyCard = { id: crypto.randomUUID(), wordId: word.id, cardType: type, fsrsState: await createSchedule(ago(61)), stage: 'new', dueAt: ago(61).toISOString(), lastReviewAt: null, reviewCount: 0, version: 0, createdAt: ago(61).toISOString(), updatedAt: ago(61).toISOString() }
    if ((word.lemma === 'dedicate' && type !== 'listening') || (word.lemma === 'dedicated' && type === 'recognition')) {
      for (const days of [60, 30, 1]) {
        const reviewedAt = ago(days).toISOString()
        const result = adapter.review(card.fsrsState, 4, new Date(reviewedAt))
        const { log, ...schedule } = result
        Object.assign(card, schedule, { lastReviewAt: reviewedAt, reviewCount: card.reviewCount + 1, version: card.version + 1, updatedAt: reviewedAt })
        data.events.push({ id: crypto.randomUUID(), cardId: card.id, mode: type, reviewedAt, createdAt: reviewedAt, rating: 4, isCorrect: type === 'recognition' ? null : true, answerText: type === 'recognition' ? null : word.lemma, responseMs: 800, schedulerVersion, schedulerLog: log })
      }
    }
    data.cards.push(card)
  }
  return data
}
function metric(page: Page, name: string) { return page.getByRole('article', { name, exact: true }).locator('strong') }

test('vocabulary totals and per-family mastery use saved FSRS history and survive refresh on desktop and mobile', async ({ page }) => {
  await page.clock.setFixedTime(now)
  const data = await historicalVocabulary()
  expect(vocabularyStats(data, now)).toMatchObject({ learned: 2, mastered: 1, familyCount: 1 })
  await page.goto('/')
  await expect(page.getByRole('region', { name: '词汇积累' })).toBeVisible()
  await page.evaluate(async snapshot => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('wordforge-v1', 1)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(['words', 'cards', 'events'], 'readwrite')
        for (const store of ['words', 'cards', 'events'] as const) {
          tx.objectStore(store).clear()
          for (const record of snapshot[store]) tx.objectStore(store).put(record)
        }
        tx.oncomplete = () => resolve()
        tx.onabort = () => reject(tx.error)
      })
    } finally { db.close() }
  }, data)
  await page.reload()
  await expect(metric(page, '累计学习天数')).toHaveText('3天')
  await expect(metric(page, '累计学习词汇量')).toHaveText('2词')
  await expect(metric(page, '长期掌握词汇量')).toHaveText('1词')
  await metric(page, '长期掌握词汇量').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '长期掌握词汇量', exact: true })).toHaveCount(0)
  await expect(page.locator(':popover-open')).toHaveCount(0)
  await expect(metric(page, '词族数量')).toHaveText('1族')
  const overview = page.getByRole('region', { name: '词汇积累' })
  await expect(overview.getByText('词义识别 2', { exact: true })).toBeVisible()
  await expect(overview.getByText('拼写训练 1', { exact: true })).toBeVisible()
  await expect(overview.getByText('听写训练 0', { exact: true })).toBeVisible()
  const trigger = overview.getByRole('button', { name: '查看词族与各词掌握情况（1 族）', exact: true })
  await trigger.click()
  const progress = page.getByRole('dialog', { name: '词族与各词掌握情况' })
  const all = progress.getByRole('tab', { name: '全部' })
  await expect(all).toHaveAttribute('aria-selected', 'true')
  const family = progress.getByRole('tabpanel', { name: '全部' }).getByRole('region', { name: '词族 dedicate', exact: true })
  await expect(family.getByRole('link', { name: 'dedicate 长期掌握', exact: true })).toBeVisible()
  await expect(family.getByRole('link', { name: 'dedicated 学习中', exact: true })).toBeVisible()
  await expect(family.getByRole('link', { name: 'dedication 未学习', exact: true })).toBeVisible()
  await progress.getByRole('tab', { name: '长期掌握' }).click()
  const mastered = progress.getByRole('tabpanel', { name: '长期掌握' })
  await expect(mastered.getByRole('link')).toHaveCount(1)
  await mastered.getByRole('link', { name: 'dedicate', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'dedicate', exact: true })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.goBack()
  const learnedHelp = overview.getByRole('button', { name: '累计学习词汇量说明' })
  const learnedNote = overview.getByText(/每个词只计一次/)
  await learnedHelp.click()
  await expect(learnedNote).toBeInViewport()
  await overview.getByRole('button', { name: '长期掌握词汇量说明' }).click()
  await expect(learnedNote).toBeHidden()
  const masteryNote = overview.getByText(/计入的复习至少相隔 24 小时/)
  await expect(masteryNote).toBeInViewport()
  await page.keyboard.press('Escape')
  await expect(masteryNote).toBeHidden()
  await overview.getByRole('button', { name: '词族数量说明' }).press('Enter')
  const familyNote = overview.getByText(/work 和 worked/)
  await expect(familyNote).toBeInViewport()
  await metric(page, '词族数量').click()
  await expect(familyNote).toBeHidden()
  await page.getByRole('button', { name: '帮助', exact: true }).click()
  const help = page.getByRole('dialog', { name: '帮助', exact: true })
  await expect(help.getByText('词汇统计口径', { exact: true })).toHaveCount(0)
  await help.getByRole('button', { name: '关闭', exact: true }).click()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await trigger.click()
  await family.getByRole('link', { name: 'dedication 未学习', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'dedication', exact: true })).toBeVisible()
  await expect(page.getByRole('article').getByText('0 次', { exact: true })).toHaveCount(3)
})

test('actual reviews count a word once; archiving preserves totals and permanent deletion removes its history', async ({ page }) => {
  await page.route('**/api/dictionary?**', route => route.fulfill({ json: lookupFixture }))
  await page.goto('/words')
  await page.getByRole('button', { name: '添加单词', exact: true }).first().click()
  const dialog = page.getByRole('dialog', { name: '添加单词' })
  await dialog.getByLabel('英文单词').fill('meditate')
  await expect(dialog.getByLabel('中文核心释义')).toHaveValue('冥想；沉思')
  await dialog.getByRole('button', { name: '添加到词库' }).click()
  await expect(dialog).not.toBeVisible()
  await page.goto('/')
  await expect(metric(page, '累计学习词汇量')).toHaveText('0词')
  await expect(metric(page, '词族数量')).toHaveText('1族')
  await page.goto('/study?mode=spelling')
  await page.getByRole('button', { name: '开始练习' }).click()
  await page.getByLabel('英文拼写', { exact: true }).fill('wrong')
  await page.getByRole('button', { name: '检查拼写' }).click()
  await page.getByRole('button', { name: /Again/ }).click()
  await expect(page.locator('.review-progress')).toContainText('2 / 2')
  await page.goto('/study?mode=recognition')
  await page.getByRole('button', { name: '开始练习' }).click()
  await page.getByRole('button', { name: '显示答案', exact: true }).click()
  await page.getByRole('button', { name: /Good/ }).click()
  await expect(page.getByText('已保存 1 次复习')).toBeVisible()
  await page.goto('/')
  await page.reload()
  await expect(metric(page, '累计学习词汇量')).toHaveText('1词')
  await expect(metric(page, '长期掌握词汇量')).toHaveText('0词')
  const trigger = page.getByRole('button', { name: /查看词族与各词掌握情况/ })
  await trigger.press('Enter')
  const progress = page.getByRole('dialog', { name: '词族与各词掌握情况' })
  await progress.getByRole('tab', { name: '全部' }).press('ArrowRight')
  await expect(progress.getByRole('tab', { name: '长期掌握' })).toBeFocused()
  await expect(progress.getByText('暂无长期掌握的单词')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(progress).toBeHidden()
  await expect(trigger).toBeFocused()
  await page.goto('/words')
  await page.getByRole('link').filter({ has: page.getByRole('heading', { name: /^meditate/ }) }).click()
  await page.getByRole('button', { name: '归档，暂停复习', exact: true }).click()
  await expect(page.getByRole('button', { name: '恢复到词库', exact: true })).toBeVisible()
  await page.goto('/')
  await expect(metric(page, '累计学习词汇量')).toHaveText('1词')
  await expect(metric(page, '词族数量')).toHaveText('1族')
  await page.getByText('查看词族与各词掌握情况（1 族）', { exact: true }).click()
  await page.getByRole('link', { name: 'meditate 学习中 已归档', exact: true }).click()
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: '永久删除', exact: true }).click()
  await expect(page).toHaveURL(/\/words$/)
  await page.goto('/')
  await expect(metric(page, '累计学习词汇量')).toHaveText('0词')
  await expect(metric(page, '词族数量')).toHaveText('0族')
  await trigger.click()
  await expect(progress.getByRole('tabpanel', { name: '全部' })).toHaveText('暂无词族')
  await progress.getByRole('button', { name: '关闭' }).click()
  await expect(progress).toBeHidden()
})
