import { expect, test } from './fixtures'
import type { Page } from '@playwright/test'
import type { Snapshot } from '../src/domain/models'
import type { GeneratedSense } from '../server/learning-content'

async function seed(page: Page): Promise<Snapshot> {
  await page.route('**/api/learning-content?capabilities=1', route => route.fulfill({ json: { configured: true, accessConfigured: true,
    requiresAuth: true, model: 'bulk-e2e', promptVersion: 'bulk-v1' } }))
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '学习概览', exact: true })).toBeVisible()
  const snapshot = await page.evaluate(async () => {
    const path = '/src/adapters/database.ts'
    const { repository } = await import(/* @vite-ignore */ path)
    const senses = [
      { id: 'tray', partOfSpeech: 'noun', definition: 'A shallow tray for young plants.', meaningZh: '我保存的育苗盘', exampleText: 'Put plants in a flat.', exampleTranslation: '我自己的例句翻译', sources: {} },
      { id: 'home', partOfSpeech: 'noun', definition: 'An apartment.', meaningZh: '公寓', exampleText: 'She rents a flat.', exampleTranslation: '她租了一套公寓。', sources: {} },
    ]
    const flat = await repository.saveWord({ ...senses[0], lemma: 'flat', phonetic: '', tags: ['personal'], senses })
    const card = (await repository.snapshot()).cards.find((card: { cardType: string }) => card.cardType === 'spelling')
    await repository.review({ id: crypto.randomUUID(), cardId: card.id, expectedVersion: 0, rating: 3, isCorrect: true,
      answerText: 'flat', responseMs: 120, reviewedAt: new Date().toISOString() })
    const guard = await repository.saveWord({ lemma: 'guard', meaningZh: '我的守卫释义', definition: '', exampleText: '', exampleTranslation: '', phonetic: '', tags: [] })
    await repository.archiveWord(guard.id, true)
    const known = { id: 'quiet', partOfSpeech: 'verb', definition: 'To think quietly.', meaningZh: '冥想', exampleText: 'I meditate daily.', exampleTranslation: '我每天冥想。', sources: {},
      learningPriority: { level: 'core', definition: 'To think quietly.', partOfSpeech: 'verb', source: { name: 'DeepSeek AI 生成', url: 'https://www.deepseek.com/' } } }
    await repository.saveWord({ ...known, lemma: 'meditate', phonetic: '', tags: [], senses: [known] })
    if (!flat.id) throw new Error('Word was not saved')
    return repository.snapshot()
  }) as Snapshot
  await page.goto('/settings')
  await expect(page.getByRole('group', { name: '批量评估词义优先级' })).toContainText('2 个单词待评估')
  return snapshot
}
async function snapshot(page: Page): Promise<Snapshot> {
  return page.evaluate(async () => {
    const path = '/src/adapters/database.ts'
    const { repository } = await import(/* @vite-ignore */ path)
    return repository.snapshot()
  }) as Promise<Snapshot>
}
function output(body: { senses: GeneratedSense[] }) {
  return { senses: body.senses.map(sense => ({ ...sense, definition: sense.definition || 'A person who protects a place.',
    partOfSpeech: sense.partOfSpeech || 'noun', exampleText: sense.exampleText || 'The guard is here.', exampleTranslation: sense.exampleTranslation || '守卫在这里。',
    priority: sense.id === 'tray' ? 'specialized' : 'core' })), model: 'bulk-e2e', promptVersion: 'bulk-v1' }
}

test('settings assesses all pending words with one click and preserves content, archived status and review progress', async ({ page }) => {
  const calls: string[] = []
  await page.route('**/api/learning-content', route => {
    const body = route.request().postDataJSON()
    calls.push(body.lemma)
    return route.fulfill({ json: output(body) })
  })
  const before = await seed(page)
  const batch = page.getByRole('group', { name: '批量评估词义优先级' })
  await batch.getByRole('button', { name: '一键评估已有词义' }).click()
  await expect(batch.getByRole('status')).toHaveText('处理完成：已保存 2 个单词。')
  await expect(batch.getByRole('button', { name: '全部词义已评估' })).toBeDisabled()
  expect(calls.sort()).toEqual(['flat', 'guard'])
  const after = await snapshot(page)
  expect(after.cards).toEqual(before.cards)
  expect(after.events).toEqual(before.events)
  for (const original of before.words) {
    const saved = after.words.find(word => word.id === original.id)!
    expect(saved).toMatchObject({ id: original.id, lemma: original.lemma, phonetic: original.phonetic, tags: original.tags,
      contentSource: original.contentSource, createdAt: original.createdAt, archivedAt: original.archivedAt })
    for (const sense of original.senses ?? []) expect(saved.senses?.find(value => value.id === sense.id)).toMatchObject({ ...sense })
    expect(saved.senses?.every(sense => sense.learningPriority)).toBe(true)
    if (saved.lemma === 'flat') {
      expect(saved).toMatchObject({ meaningZh: '公寓', definition: 'An apartment.' })
      expect(saved.senses?.[0]?.id).toBe('home')
    }
    if (saved.lemma === 'guard') expect(saved).toMatchObject({ definition: '', exampleText: '', exampleTranslation: '', archivedAt: original.archivedAt })
    if (saved.lemma === 'meditate') expect(saved).toEqual(original)
  }
  await page.reload()
  await expect(batch.getByRole('button', { name: '全部词义已评估' })).toBeDisabled()
  const flat = after.words.find(word => word.lemma === 'flat')!
  await page.goto(`/words/${flat.id}`)
  await expect(page.getByRole('heading', { name: '公寓', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: '我保存的育苗盘', exact: true })).not.toBeVisible()
  await page.getByText('其他词义（1）', { exact: true }).click()
  await expect(page.getByRole('heading', { name: '我保存的育苗盘', exact: true })).toBeVisible()
})

test('stopping keeps saved words and a second click resumes only unfinished words', async ({ page }) => {
  let calls = 0, release = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/learning-content', async route => {
    calls++
    if (calls === 2) await gate
    await route.fulfill({ json: output(route.request().postDataJSON()) }).catch(() => undefined)
  })
  await seed(page)
  const batch = page.getByRole('group', { name: '批量评估词义优先级' })
  try {
    await batch.getByRole('button', { name: '一键评估已有词义' }).click()
    await expect(batch.getByRole('status')).toContainText('1 / 2，已保存 1 个')
    await expect(batch.getByRole('progressbar')).toHaveAttribute('value', '1')
    await batch.getByRole('button', { name: '停止评估', exact: true }).click()
    await expect(batch.getByRole('status')).toHaveText('已停止：已保存 1 个单词。')
    await expect(batch).toContainText('1 个单词待评估')
    release()
    await batch.getByRole('button', { name: '一键评估已有词义' }).click()
    await expect(batch.getByRole('status')).toHaveText('处理完成：已保存 1 个单词。')
    await expect(batch.getByRole('button', { name: '全部词义已评估' })).toBeDisabled()
    expect(calls).toBe(3)
  } finally { release() }
})

test('failed words can be retried without repeating successful words', async ({ page }) => {
  let calls = 0, fail = true
  await page.route('**/api/learning-content', route => {
    calls++
    const body = route.request().postDataJSON()
    return body.lemma === 'flat' && fail
      ? route.fulfill({ status: 502, json: { error: '这个词的评估暂时失败' } })
      : route.fulfill({ json: output(body) })
  })
  await seed(page)
  const batch = page.getByRole('group', { name: '批量评估词义优先级' })
  await batch.getByRole('button', { name: '一键评估已有词义' }).click()
  await expect(batch.getByRole('status')).toHaveText('处理完成：已保存 1 个单词，失败 1 个。')
  await batch.getByText('未完成（1）', { exact: true }).click()
  await expect(batch).toContainText('flat：这个词的评估暂时失败')
  fail = false
  await batch.getByRole('button', { name: '重试未完成的评估' }).click()
  await expect(batch.getByRole('status')).toHaveText('处理完成：已保存 1 个单词。')
  expect(calls).toBe(3)
})

test('permission denial stops the batch after its first request', async ({ page }) => {
  let calls = 0
  await page.route('**/api/learning-content', route => { calls++; return route.fulfill({ status: 403, json: { error: '当前账号没有 AI 使用权限。' } }) })
  await seed(page)
  const batch = page.getByRole('group', { name: '批量评估词义优先级' })
  await batch.getByRole('button', { name: '一键评估已有词义' }).click()
  await expect(batch.getByRole('alert')).toHaveText('当前账号没有 AI 使用权限。')
  await expect(batch.getByRole('status')).toHaveText('已停止：已保存 0 个单词，失败 1 个。')
  expect(calls).toBe(1)
})
