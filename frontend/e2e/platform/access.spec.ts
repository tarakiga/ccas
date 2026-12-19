import { expect, person, referenceOf, signInAs, test, workRows } from './fixtures'

const LIMITED = 'Limited access: you can complete your own steps'
// Actions level 1 never sees (ruling R7). Complete appears only on a step they own or whose role
// they hold at the item's branch; this person holds no step's role and owns no step.
const NEVER = [
  /^Complete step$/,
  /^Complete on behalf$/,
  /^More actions for /,
  /^Reopen /,
  /^New /,
  /^Edit$/,
  /^Update /,
]

test('level 1 sees no complete buttons and admin route shows no access', async ({ page }) => {
  const clerk = person({ level: '1', branch: 'Main warehouse' })
  await signInAs(page, clerk.email)

  // My work, with the department's steps (owned by others) in view.
  await page.goto('/work')
  await expect(page.getByText(LIMITED)).toBeVisible()
  await page.getByRole('group', { name: 'Show steps' }).getByRole('button', { name: 'My department' }).click()
  await expect(workRows(page).first()).toBeVisible()
  for (const name of NEVER) await expect(page.getByRole('button', { name })).toHaveCount(0)
  // An item at the person's own branch: the overview and the workflow tab.
  const row = workRows(page).filter({ hasText: clerk.branch! }).first()
  const reference = await referenceOf(row)
  await row.getByRole('link', { name: reference, exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: new RegExp(`${reference}$`) })).toBeVisible()
  await expect(page.getByText(LIMITED)).toBeVisible()
  for (const name of NEVER) await expect(page.getByRole('button', { name })).toHaveCount(0)
  await page.getByRole('link', { name: 'Workflow', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Workflow', exact: true })).toBeVisible()
  for (const name of NEVER) await expect(page.getByRole('button', { name })).toHaveCount(0)

  // The items list: no "New" button.
  await page.goto('/items')
  await expect(page.getByRole('link', { name: reference, exact: true })).toBeVisible()
  for (const name of NEVER) await expect(page.getByRole('button', { name })).toHaveCount(0)

  // Admin routes.
  await page.goto('/admin/audit')
  await expect(page.getByText('You do not have access to this page')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Audit trail', level: 1 })).toHaveCount(0)
})

test('unknown subdomain shows organisation not found', async ({ page }) => {
  await page.goto('http://nope.localhost:3100/sign-in')
  await expect(page.getByText('We could not find this organisation')).toBeVisible()
  await expect(page.getByLabel('Work email')).toHaveCount(0)
})
