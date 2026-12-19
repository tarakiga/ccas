import { admin, expect, isoDay, person, personNamed, referenceOf, rowFor, signInAs, test, toast, workRows } from './fixtures'

test('level 2 person creates an item, completes its first step, and the next owner sees it in My work', async ({
  page,
  browser,
}) => {
  // A level 2 holder of the first step's role, at one branch.
  const creator = person({ level: '2', role: 'Requester', branch: 'Main warehouse' })
  await signInAs(page, creator.email)

  await page.goto('/items')
  await page.getByRole('button', { name: /^New / }).click()
  const form = page.getByRole('dialog')
  await form.getByLabel('Branch').selectOption({ label: creator.branch! })
  const summary = `End-to-end check ${Date.now()}`
  await form.getByLabel('Summary').fill(summary)
  await form.getByLabel('Needed by').fill(isoDay(14))
  await form.getByRole('button', { name: /^Create / }).click()

  const created = toast(page, /created\. Its first step is with /)
  await expect(created).toBeVisible()
  const [, reference, firstOwner] = /^(\S+) created\. Its first step is with (.+)\.$/.exec((await created.innerText()).trim())!
  expect(firstOwner).toBe(creator.name)

  await page.goto('/work')
  const row = rowFor(page, reference)
  await expect(row).toBeVisible()
  await row.getByRole('button', { name: 'Complete step' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Complete step' }).click()

  const passed = toast(page, / can now start, owned by /)
  await expect(passed).toBeVisible()
  const [, nextStep, nextOwnerName] = /^(.+) can now start, owned by (.+)\.$/.exec((await passed.innerText()).trim())!
  await expect(rowFor(page, reference)).toHaveCount(0)

  // The next owner signs in afterwards, in their own browser session.
  const nextOwner = personNamed(nextOwnerName)
  expect(nextOwner.email).not.toBe(creator.email)
  const other = await browser.newContext()
  try {
    const page2 = await other.newPage()
    await signInAs(page2, nextOwner.email)
    await page2.goto('/work')
    const theirs = rowFor(page2, reference)
    await expect(theirs).toBeVisible()
    await expect(theirs).toContainText(nextStep)
    await expect(theirs.getByRole('button', { name: 'Complete step' })).toBeVisible()
  } finally {
    await other.close()
  }
})

test('admin completes on behalf with a reason and the audit trail shows it', async ({ page }) => {
  await signInAs(page, admin().email)
  await page.goto('/work')
  const row = workRows(page).filter({ has: page.getByRole('button', { name: 'Complete on behalf' }) }).first()
  await expect(row).toBeVisible()
  const reference = await referenceOf(row)

  await row.getByRole('button', { name: 'Complete on behalf' }).click()
  const dialog = page.getByRole('dialog')
  const reason = `Owner confirmed by phone, check ${Date.now()}`
  await dialog.getByLabel('Reason for completing on behalf').fill(reason)
  await dialog.getByRole('button', { name: 'Complete step' }).click()
  await expect(dialog).toHaveCount(0)

  await page.goto('/admin/audit')
  await page.getByLabel('Search by user, record or reference').fill(reference)
  await expect(page.getByText(`Reason: ${reason}`)).toBeVisible()
})

test('waiting on an external party shows the waiting badge', async ({ page }) => {
  await signInAs(page, admin().email)
  await page.goto('/work')
  const row = workRows(page)
    .filter({ hasNotText: /Waiting on/ })
    .filter({ has: page.getByRole('button', { name: /^More actions for / }) })
    .first()
  await expect(row).toBeVisible()
  const reference = await referenceOf(row)

  await row.getByRole('button', { name: `More actions for ${reference}` }).click()
  await page.getByRole('menuitem', { name: 'Waiting on an external party' }).click()
  const dialog = page.getByRole('dialog')
  const party = dialog.getByLabel('Who are you waiting on?')
  // The first party in the workspace's "waiting on" list.
  const partyName = (await party.locator('option').nth(1).innerText()).trim()
  await party.selectOption({ label: partyName })
  await dialog.getByLabel('When do you expect it?').fill(isoDay(7))
  await dialog.getByRole('button', { name: 'Mark as waiting' }).click()
  await expect(dialog).toHaveCount(0)

  await expect(rowFor(page, reference)).toContainText(`Waiting on ${partyName}`)
})
