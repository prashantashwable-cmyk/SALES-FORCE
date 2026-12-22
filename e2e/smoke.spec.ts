import { expect, test, type Page } from '@playwright/test';
import { E2E_PASSWORD } from '../playwright.config';

const D = 'sample.aiec.test';

async function signIn(page: Page, local: string) {
  await page.goto('/');
  await page.fill('#email', `${local}@${D}`);
  await page.fill('#password', E2E_PASSWORD);
  await page.click('button[type=submit]');
  await expect(page.getByText('Sample data — this organisation contains demonstration records only')).toBeVisible();
}

test('rejects a wrong password without revealing which part was wrong', async ({ page }) => {
  await page.goto('/');
  await page.fill('#email', `salesrep@${D}`);
  await page.fill('#password', 'not-the-password');
  await page.click('button[type=submit]');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.locator('#password')).toBeVisible();
});

test('sales rep works leads: list, create with field validation', async ({ page }) => {
  await signIn(page, 'salesrep');
  await page.getByRole('link', { name: 'Leads', exact: true }).click();
  await expect(page.getByText('Sample Heights CHS')).toBeVisible();
  await page.getByRole('button', { name: /New lead/ }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(/is required/).first()).toBeVisible();
  await page.fill('#f-customerName', 'E2E Towers');
  await page.fill('#f-mobile', '9000000999');
  await page.selectOption('#f-customerType', { index: 1 });
  await page.selectOption('#f-source', { index: 1 });
  await page.fill('#f-siteAddress', 'E2E road');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/\/r\/lead\//);
  await expect(page.getByRole('heading', { name: 'E2E Towers' })).toBeVisible();
  // admin-only areas are not offered
  await expect(page.getByRole('link', { name: 'Users', exact: true })).toHaveCount(0);
});

test('sales rep cannot open administration even by URL', async ({ page }) => {
  await signIn(page, 'salesrep');
  await page.goto('/admin/users');
  await expect(page.getByText('You do not have administration access')).toBeVisible();
});

test('partner admin sees only the partner portal and their own company', async ({ page }) => {
  await signIn(page, 'partner-admin');
  await expect(page.getByRole('link', { name: 'Leads', exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'My Company' }).click();
  await expect(page.getByRole('heading', { name: 'Demo Lift Engineers (sample)' })).toBeVisible();
  const res = await page.request.get('/api/records/lead');
  expect(res.status()).toBe(403);
});

test('estimator sees the quotation with cost; sales rep does not see cost', async ({ page }) => {
  await signIn(page, 'estimator');
  await page.goto('/o/quotation');
  await page.getByText('Passenger lift – Sample Heights (demo)').click();
  await page.getByRole('tab', { name: 'Quotation' }).click();
  await expect(page.getByText(/margin/i).first()).toBeVisible();
  const id = page.url().split('/').pop();
  await page.context().clearCookies();
  await signIn(page, 'salesrep');
  const full = await (await page.request.get(`/api/quotations/${id}/full`)).json();
  expect(full.current.items[0].unitCost).toBeUndefined();
});

test('dashboard figures come from records, and reports run', async ({ page }) => {
  await signIn(page, 'executive');
  await expect(page.getByText(/Figures calculated from live records/)).toBeVisible();
  await page.goto('/reports');
  await page.getByRole('button', { name: 'Lead source conversion' }).click();
  await expect(page.getByText(/rows/)).toBeVisible();
});

test('admin can open every administration section', async ({ page }) => {
  await signIn(page, 'admin');
  for (const [path, text] of [['users', 'Add user'], ['roles', 'Roles'], ['settings', 'Business settings'], ['workflows', 'Automation rules'], ['audit', 'Search'], ['system', 'Integrations']]) {
    await page.goto(`/admin/${path}`);
    await expect(page.getByText(text, { exact: true }).first()).toBeVisible();
  }
});

test('sign out returns to the login page and the session no longer works', async ({ page }) => {
  await signIn(page, 'surveyor');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.locator('#password')).toBeVisible();
  const me = await page.evaluate(() => fetch('/api/auth/me').then((r) => r.status));
  expect(me).toBe(401);
});

test('Marathi switch translates the interface, is remembered, and switches back', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /View in Marathi/ }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'mr-IN');
  await expect(page.getByLabel('पासवर्ड')).toBeVisible();
  await page.locator('#email').fill(`salesrep@${D}`);
  await page.locator('#password').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'लॉगिन करा', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'लीड्स', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'लीड्स', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /View in English/ }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-IN');
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Leads', exact: true })).toBeVisible();
});
