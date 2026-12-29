import { expect, test } from '@playwright/test'
import { addWord, cloudFixture, login, spellingAnswer } from './fixtures'

test('a password recovery callback exchanges its PKCE code and opens the password form', async ({ page }) => {
  const cloud = cloudFixture(); await cloud.install(page)
  await page.goto('/account'); await page.getByRole('button', { name: '忘记密码' }).click()
  await page.getByLabel('邮箱', { exact: true }).fill('recover@example.com')
  await page.getByRole('button', { name: '重置密码', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: '重置邮件' })).toBeVisible()
  await page.goto('/account?reset=1&code=provider-recovery-code')
  await expect(page.getByLabel('新密码', { exact: true })).toBeVisible()
  await page.getByLabel('新密码', { exact: true }).fill('recovered-password')
  await page.getByLabel('确认密码', { exact: true }).fill('recovered-password')
  await page.getByRole('button', { name: '设置新密码', exact: true }).click()
  await expect(page.getByText('密码已更新。')).toBeVisible()
  expect(cloud.controls.codeExchanges).toBe(1)
  expect(cloud.controls.passwordUpdates).toBe(1)
  await expect(page).not.toHaveURL(/[?&]code=/)
  await page.reload()
  await expect(page.getByLabel('新密码', { exact: true })).toBeVisible()
  expect(cloud.controls.codeExchanges).toBe(1)
})

test('recording links sync while devices leave audio downloads to the browser', async ({ page, browser }) => {
  const cloud = cloudFixture(); await cloud.install(page); await login(page)
  await page.goto('/words'); await page.getByRole('button', { name: '添加单词', exact: true }).first().click()
  const dialog = page.getByRole('dialog'); await dialog.getByLabel('英文单词').fill('meditate')
  await expect(dialog.getByLabel('英文例句')).toHaveValue('I meditate every morning.')
  await dialog.getByRole('button', { name: '添加到词库' }).click(); await expect(dialog).not.toBeVisible()
  await page.getByRole('heading', { name: /^meditate/ }).click()
  await expect(page.getByText(/Wiktionary 美式真人录音/).first()).toBeVisible()
  const context = await browser.newContext({ baseURL: 'http://127.0.0.1:4173', viewport: page.viewportSize()! })
  try {
    const second = await context.newPage(); await cloud.install(second); await login(second)
    await second.goto('/words'); await second.getByRole('heading', { name: /^meditate/ }).click()
    await expect(second.getByText(/Wiktionary 美式真人录音/).first()).toBeVisible()
    await expect(second.getByRole('button', { name: '下载录音' })).toHaveCount(0)
  } finally { await context.close() }
  await page.goto('/settings'); await page.getByRole('button', { name: '退出登录' }).click()
  await login(page, 'two@example.com')
  await expect(page.getByRole('region', { name: '离线录音' })).toHaveCount(0)
})

test('email login persists after reload and a fresh browser reads the same cloud library', async ({ page, browser }) => {
  const cloud = cloudFixture(); await cloud.install(page)
  await login(page); await addWord(page)
  await page.reload(); await expect(page.getByRole('heading', { name: 'meditate', exact: true })).toBeVisible()
  const context = await browser.newContext({ baseURL: 'http://127.0.0.1:4173', viewport: page.viewportSize()! })
  try {
    const second = await context.newPage(); await cloud.install(second); await login(second)
    await second.goto('/words'); await expect(second.getByRole('heading', { name: 'meditate', exact: true })).toBeVisible()
    expect(cloud.state('one@example.com').cards).toHaveLength(3)
  } finally { await context.close() }
})

test('upload requires an explicit account confirmation and transfers existing history without clearing guest data', async ({ page }) => {
  const cloud = cloudFixture(); await cloud.install(page)
  await page.goto('/account')
  // Legacy data remains recoverable, but logged-out users cannot open its UI.
  await page.evaluate(async () => {
    const path = '/src/adapters/database.ts'
    const { repository } = await import(/* @vite-ignore */ path)
    await repository.saveWord({ lemma: 'meditate', definition: 'To think quietly.', meaningZh: '冥想', exampleText: 'I meditate every morning.', exampleTranslation: '', phonetic: '', tags: [], contentSource: 'manual' })
    const snapshot = await repository.snapshot()
    const card = snapshot.cards.find((value: { cardType: string }) => value.cardType === 'spelling')
    await repository.review({ id: crypto.randomUUID(), cardId: card.id, expectedVersion: card.version, reviewedAt: new Date().toISOString(), isCorrect: true, rating: 3, responseMs: 1000, answerText: 'meditate' })
  })
  await login(page)
  expect(cloud.state('one@example.com').words).toHaveLength(0)
  await expect(page.getByRole('button', { name: '确认上传本机词库' })).toBeDisabled()
  await page.getByLabel('上传到 one@example.com', { exact: true }).check()
  await page.getByRole('button', { name: '确认上传本机词库' }).click()
  await expect(page.getByRole('status').filter({ hasText: '已上传' })).toContainText('1 个单词和 1 条复习记录')
  expect(cloud.state('one@example.com').events).toHaveLength(1)
  await page.getByRole('button', { name: '退出登录' }).click()
  await page.goto('/words'); await expect(page.getByRole('heading', { name: '登录', exact: true })).toBeVisible()
  expect(await page.evaluate(async () => { const path = '/src/adapters/database.ts'; const { repository } = await import(/* @vite-ignore */ path); return (await repository.snapshot()).events.length })).toBe(1)
})

test('another device receives new progress and stale review attempts cannot overwrite it', async ({ page, browser }) => {
  const cloud = cloudFixture(); await cloud.install(page); await login(page); await addWord(page)
  const context = await browser.newContext({ baseURL: 'http://127.0.0.1:4173', viewport: page.viewportSize()! })
  try {
    const second = await context.newPage(); await cloud.install(second); await login(second)
    await spellingAnswer(page); await spellingAnswer(second)
    await page.getByRole('button', { name: /Good/ }).click(); await expect(page.getByText('已保存 1 次复习')).toBeVisible()
    await second.getByRole('button', { name: /Good/ }).click()
    await expect(second.getByRole('alert')).toContainText('另一设备')
    expect(cloud.state('one@example.com').events).toHaveLength(1)
    await second.goto('/settings'); await second.getByRole('button', { name: '立即同步' }).click()
    await expect(second.getByText('同步完成。', { exact: true })).toBeVisible()
    await second.goto('/words'); await second.getByRole('heading', { name: 'meditate', exact: true }).click()
    await expect(second.getByRole('article').filter({ has: second.getByRole('heading', { name: '拼写训练' }) }).getByText('1 次')).toBeVisible()
  } finally { await context.close() }
})

test('a lost review response can be retried without duplicating an event or schedule', async ({ page }) => {
  const cloud = cloudFixture(); await cloud.install(page); await login(page); await addWord(page); await spellingAnswer(page)
  cloud.controls.loseReviewResponse = true
  await page.getByRole('button', { name: /Good/ }).click()
  await expect(page.getByRole('alert')).toContainText('重试')
  expect(cloud.state('one@example.com').events).toHaveLength(1)
  await page.getByRole('button', { name: /Good/ }).click()
  await expect(page.getByText('已保存 1 次复习')).toBeVisible()
  expect(cloud.state('one@example.com').events).toHaveLength(1)
  expect(cloud.state('one@example.com').cards.find(c => c.card_type === 'spelling')?.version).toBe(1)
})

test('mixed review saves consecutive grades locally while the first upload is blocked', async ({ page }) => {
  const cloud = cloudFixture(); await cloud.install(page); await login(page); await addWord(page)
  await expect(page.locator('.save-status')).toContainText('云端已同步')
  await page.addInitScript(() => {
    localStorage.setItem('wordforge-preferences-v1', JSON.stringify({ audioMode: 'tts' }))
    Object.defineProperty(window, 'speechSynthesis', { value: {
      cancel() {}, resume() {}, getVoices: () => [],
      speak(utterance: SpeechSynthesisUtterance) { setTimeout(() => utterance.onend?.(new Event('end') as SpeechSynthesisEvent), 1) },
    } })
  })
  await page.goto('/study?start=all')
  await page.getByRole('button', { name: '播放听写发音' }).click()
  await page.getByLabel('英文拼写', { exact: true }).fill('meditate')
  await page.getByRole('button', { name: '检查拼写' }).click()
  const requests: string[] = []
  let releaseUpload = () => {}
  const blocked = new Promise<void>(resolve => { releaseUpload = resolve })
  await page.route('**/rest/v1/rpc/*', async route => {
    const req = route.request()
    if (req.method() === 'POST') {
      const name = new URL(req.url()).pathname.split('/').at(-1)!
      requests.push(name)
      if (name === 'submit_review') await blocked
    }
    await route.fallback()
  })
  const state = cloud.state('one@example.com')
  try {
    await page.getByRole('button', { name: 'Good' }).click()
    await expect(page.locator('.review-progress')).toContainText('2 / 2')
    await page.getByRole('button', { name: '揭晓释义' }).click()
    await page.getByRole('button', { name: 'Good' }).click()
    await expect(page.getByText('已保存 2 次复习')).toBeVisible()
    await expect.poll(() => requests).toEqual(['submit_review'])
    expect(state.events).toHaveLength(0)
  } finally { releaseUpload() }
  await expect(page.locator('.save-status')).toContainText('云端已同步')
  expect(state.events.map(event => event.mode)).toEqual(['listening', 'recognition'])
  expect(requests).toEqual(['submit_review', 'submit_review'])
})

for (const lost of ['request', 'response']) test(`mixed grades survive a lost ${lost} and sync once after reopening`, async ({ page }) => {
  const cloud = cloudFixture(); await cloud.install(page); await login(page); await addWord(page)
  await expect(page.locator('.save-status')).toContainText('云端已同步')
  await page.goto('/study?start=all')
  await page.getByRole('button', { name: /跳过此卡片/ }).click()
  await page.getByRole('button', { name: '揭晓释义' }).click()
  const state = cloud.state('one@example.com')
  const uploads: string[] = []
  let interrupted = true
  cloud.controls.loseReviewResponse = lost === 'response'
  await page.route('**/rest/v1/rpc/submit_review', async route => {
    if (route.request().method() === 'POST') {
      uploads.push(route.request().postDataJSON().p_event.id)
      if (interrupted && lost === 'request') return route.abort()
    }
    await route.fallback()
  })
  cloud.controls.failSnapshots = true
  await page.getByRole('button', { name: 'Good' }).click()
  await expect(page.getByText(/已保存 1 次复习/)).toBeVisible()
  await expect(page.locator('.save-status')).toContainText('待同步 1 条')
  await expect(page.getByRole('alert')).toBeVisible()
  expect(state.events).toHaveLength(lost === 'request' ? 0 : 1)
  interrupted = false
  cloud.controls.failSnapshots = false
  await page.goto('/')
  await expect(page.locator('.save-status')).toContainText('云端已同步')
  expect(state.events).toHaveLength(1)
  expect(state.events[0]!.id).toBe(uploads[0])
  expect(state.cards.find(card => card.card_type === 'recognition')?.version).toBe(1)
})

test('finishing a review only waits for the rating to be saved', async ({ page }) => {
  const cloud = cloudFixture(); await cloud.install(page); await login(page); await addWord(page); await spellingAnswer(page)
  let releaseSnapshot = () => {}
  const pendingSnapshot = new Promise<void>(resolve => { releaseSnapshot = resolve })
  await page.route('**/rest/v1/rpc/wordforge_snapshot', async route => {
    if (route.request().method() === 'POST') await pendingSnapshot
    await route.fallback()
  })
  try {
    await page.getByRole('button', { name: /Good/ }).click()
    await expect(page.getByText('已保存 1 次复习')).toBeVisible()
    await expect(page.locator('.nav-count')).toHaveCount(0)
    expect(cloud.state('one@example.com').events).toHaveLength(1)
  } finally { releaseSnapshot() }
})

test('logging out and changing accounts never shows or uploads the previous account library', async ({ page }) => {
  const cloud = cloudFixture(); await cloud.install(page); await login(page); await addWord(page)
  await expect(page.locator('.save-status')).toContainText('云端已同步')
  await page.goto('/settings'); await page.getByRole('button', { name: '退出登录' }).click()
  await login(page, 'two@example.com')
  await page.goto('/words'); await expect(page.getByRole('heading', { name: 'meditate', exact: true })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: '还没有收藏单词' })).toBeVisible()
  expect(cloud.state('two@example.com').words).toHaveLength(0)
  await addWord(page, 'grow')
  await expect(page.locator('.save-status')).toContainText('云端已同步')
  expect(cloud.state('one@example.com').words.map(w => w.lemma)).toEqual(['meditate'])
  expect(cloud.state('two@example.com').words.map(w => w.lemma)).toEqual(['grow'])
})

test('offline accounts read cached words and defer archive actions until connected', async ({ page, context }) => {
  const cloud = cloudFixture(); await cloud.install(page); await login(page); await addWord(page)
  await page.goto('/settings'); await page.getByRole('button', { name: '立即同步' }).click()
  await expect(page.getByText('同步完成。', { exact: true })).toBeVisible()
  await page.goto('/words'); await page.getByRole('heading', { name: 'meditate', exact: true }).click()
  await expect(page.getByRole('button', { name: '归档，暂停复习' })).toBeVisible()
  await context.setOffline(true)
  await page.getByRole('button', { name: '归档，暂停复习' }).click()
  await expect(page.getByRole('alert').filter({ hasText: '当前离线' })).toBeVisible()
  expect(cloud.state('one@example.com').words[0]?.archived_at).toBeNull()
  await context.setOffline(false)
  await page.getByRole('button', { name: '归档，暂停复习' }).click()
  await expect(page.getByText('已归档', { exact: true })).toBeVisible()
})

test('public registration stays unavailable and login errors and password reset have usable feedback', async ({ page }) => {
  const cloud = cloudFixture(); await cloud.install(page)
  await page.goto('/account?mode=signup')
  await expect(page.getByRole('heading', { name: '登录', exact: true })).toBeVisible()
  await expect(page.getByText('账号由管理员创建')).toBeVisible()
  await expect(page.getByRole('button', { name: '创建账号', exact: true })).toHaveCount(0)
  await page.getByLabel('邮箱', { exact: true }).fill('one@example.com')
  await page.getByLabel('密码', { exact: true }).fill('wrong-password')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('邮箱或密码不正确')
  await page.getByRole('button', { name: '忘记密码' }).click()
  await page.getByRole('button', { name: '重置密码', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: '重置邮件' })).toBeVisible()
  expect(cloud.controls.resetRequests).toBe(1)
  expect(cloud.controls.signupRequests).toBe(0)
  await login(page)
  await page.getByRole('link', { name: '修改密码' }).click()
  await page.getByLabel('新密码', { exact: true }).fill('a-new-password')
  await page.getByLabel('确认密码', { exact: true }).fill('a-new-password')
  await page.getByRole('button', { name: '设置新密码', exact: true }).click()
  await expect(page.getByText('密码已更新。')).toBeVisible()
  expect(cloud.controls.passwordUpdates).toBe(1)
})

test('cloud reads fail visibly and account screens fit desktop and mobile', async ({ page }, testInfo) => {
  const cloud = cloudFixture(); await cloud.install(page)
  await page.goto('/account'); await expect(page.getByLabel('邮箱')).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('account.png'), fullPage: true })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await login(page); await addWord(page)
  cloud.controls.failSnapshots = true
  await page.reload()
  await expect(page.getByRole('heading', { name: 'meditate', exact: true })).toBeVisible()
  await page.goto('/settings'); await page.getByRole('button', { name: '立即同步' }).click()
  await expect(page.getByRole('region', { name: '账号与同步' }).getByRole('alert')).toContainText('重试')
  await page.screenshot({ path: testInfo.outputPath('cloud-settings.png'), fullPage: true })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  cloud.controls.failSnapshots = false
  await page.getByRole('button', { name: '立即同步' }).click()
  await expect(page.getByText('同步完成。', { exact: true })).toBeVisible()
})
