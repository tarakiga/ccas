import { admin, expect, signInAs, test } from './fixtures'

test('no horizontal scroll at 1024px on items and bottlenecks', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  await signInAs(page, admin().email)

  await page.goto('/items')
  await expect(page.getByRole('link', { name: /^REQ-\d+$/ }).first()).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1024)

  await page.goto('/insights/bottlenecks')
  await expect(page.getByRole('heading', { name: 'Bottlenecks', level: 1 })).toBeVisible()
  await expect(page.getByText('Loading bottlenecks')).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1024)
})

test('sidebar never scrolls at 1024x700', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 700 })
  await signInAs(page, admin().email)
  for (const path of ['/work', '/items', '/insights/bottlenecks']) {
    await page.goto(path)
    const nav = page.getByRole('navigation', { name: 'Main' })
    await expect(nav).toBeVisible()
    const sizes = await nav.evaluate((el) => {
      const aside = el.closest('aside') ?? el
      return [el, aside].map((e) => ({
        scroll: e.scrollHeight,
        client: e.clientHeight,
        bottom: e.getBoundingClientRect().bottom,
      }))
    })
    for (const s of sizes) {
      expect(s.scroll, `${path}: the sidebar's content fits its height`).toBeLessThanOrEqual(s.client)
      expect(s.bottom, `${path}: the sidebar ends inside the window`).toBeLessThanOrEqual(700)
    }
  }
})
