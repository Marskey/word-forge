import { expect, test } from './fixtures'
import { serveDictionary } from './local-dictionary'

test('settings fit the screen in both languages and at narrow widths', async ({ page }, info) => {
  await serveDictionary(page, { run: [['dt', 'move quickly', '跑步']] })
  await page.goto('/settings')
  await expect(page.getByRole('button', { name: '下载词典' })).toBeEnabled()
  const language = page.locator('.language-select select')
  const checkLayout = async (name: string) => {
    await page.screenshot({ path: info.outputPath(name + '.png'), fullPage: true, scale: 'css' })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    const switches = await page.locator('.settings-sheet input[type=checkbox]').evaluateAll(elements =>
      elements.map(el => el.getBoundingClientRect().right))
    expect(switches).toHaveLength(2)
    expect(switches[0]).toBe(switches[1])
    const levels = await page.getByRole('radiogroup').getByRole('radio').evaluateAll(inputs =>
      inputs.map(el => el.getBoundingClientRect().toJSON()))
    expect(levels).toHaveLength(6)
    expect(levels.every(level => level.top === levels[0].top && level.height >= 44 && level.width >= 40)).toBe(true)
  }
  await checkLayout('settings')
  const group = page.getByRole('radiogroup', { name: 'CEFR 等级' })
  await group.getByRole('radio', { name: 'A2' }).check()
  await page.keyboard.press('ArrowRight')
  await expect(group.getByRole('radio', { name: 'B1' })).toBeChecked()
  await page.getByRole('checkbox', { name: '只看未收藏' }).check()
  await page.locator('#discover-settings').screenshot({ path: info.outputPath('discover.png'), animations: 'disabled' })
  await language.selectOption('en')
  await checkLayout('english')
  await page.setViewportSize({ width: 320, height: 640 })
  await checkLayout('narrow')
})
