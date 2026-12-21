import { expect, test } from '@playwright/test';

test.describe('overview page', () => {
  test('displays stat cards', async ({ page }) => {
    await page.goto('/workspace');
    const summary = page.getByText('More performance metrics', { exact: true });
    await summary.click();
    const metrics = page.locator('details').filter({ has: summary });
    await expect(metrics.getByText('BA-days', { exact: true })).toBeVisible();
    await expect(metrics.getByText('Units sold')).toBeVisible();
    await expect(metrics.getByText('Completed days')).toBeVisible();
    await expect(metrics.getByText('Open / incomplete')).toBeVisible();
    await expect(metrics.getByText('Active BAs')).toBeVisible();
    await expect(metrics.getByText('Active stores')).toBeVisible();
    await expect(metrics.getByText('Sick-leave days')).toBeVisible();
    await expect(metrics.getByText('Completion rate', { exact: true })).toBeVisible();
  });

  test('filter form is present', async ({ page }) => {
    await page.goto('/workspace');
    await expect(page.getByLabel('Range')).toBeVisible();
    await expect(page.getByLabel('From')).toBeVisible();
    await expect(page.getByLabel('To', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Campaign')).toBeVisible();
    await expect(page.getByLabel('Brand Ambassador')).toBeVisible();
    await expect(page.getByLabel('Store', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Attendance', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Apply' })).toBeVisible();
  });

  test('trends chart section exists', async ({ page }) => {
    await page.goto('/workspace');
    await expect(page.getByText('Sales & completion trends')).toBeVisible();
  });

  test('filter preserves URL params', async ({ page }) => {
    await page.goto('/workspace?preset=7d');
    await expect(page.getByLabel('Range')).toHaveValue('7d');
    const href = await page.getByRole('link', { name: 'View all daily logs' }).getAttribute('href');
    expect(href).toContain('/daily-logs?');
    expect(href).toContain('preset=7d');
  });

  test('field overview prioritizes logs and weekly activity', async ({ page }) => {
    await page.goto('/workspace');
    await expect(page.getByRole('heading', { name: 'Field overview', exact: true })).toBeVisible();
    const logs = page.getByRole('heading', { name: 'Latest field logs', exact: true });
    const weekly = page.getByRole('heading', { name: 'Weekly activity', exact: true });
    await expect(logs).toBeVisible();
    await expect(weekly).toBeVisible();
    await expect(page.getByRole('region', { name: 'Latest field logs' }).getByRole('table')).toBeVisible();
    const headings = await page.getByRole('heading', { level: 2 }).allTextContents();
    expect(headings.indexOf('Latest field logs')).toBeLessThan(headings.indexOf('Weekly activity'));
    await expect(page.getByRole('heading', { name: /^Assigned BAs/ })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Recent activity', exact: true })).toHaveCount(0);
  });

  test('retail assignments and recent activity have dedicated pages', async ({ page }) => {
    await page.goto('/brand-ambassadors');
    await expect(page.getByRole('heading', { name: /^Assigned BAs/ })).toBeVisible();
    await page.goto('/audit-logs');
    await expect(page.getByRole('heading', { name: 'Recent activity', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Full audit log', exact: true })).toBeVisible();
  });
});
