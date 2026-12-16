import { expect, test } from '@playwright/test';
import { finishedScanEvents, mockApi, reportWithId, SCAN_ID } from './api.js';

test('a scan from the landing page streams sections and ends on its report', async ({ page }) => {
  await mockApi(page, {
    events: finishedScanEvents(SCAN_ID),
    reports: { [SCAN_ID]: reportWithId(SCAN_ID) },
  });
  await page.goto('/');
  await page.getByLabel('Page address').fill('harbourline-outfitters.example');
  await page.getByRole('button', { name: 'Scan', exact: true }).click();

  await expect(page).toHaveURL(new RegExp(`/r/${SCAN_ID}$`));
  await expect(
    page.getByRole('heading', { name: 'www.harbourline-outfitters.example' }),
  ).toBeVisible();
  // Opened from our own scan, so no "someone shared this" bar.
  await expect(page.getByText('Someone shared this report with you')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: /Findings, most serious first/ })).toBeVisible();
});

test('the live page shows progress and the sections that have arrived', async ({ page }) => {
  const events = finishedScanEvents(SCAN_ID).slice(0, 8); // stops while Lighthouse runs
  await mockApi(page, { events });
  await page.goto(`/scan/${SCAN_ID}`);
  await expect(page.getByText('Lighthouse runs')).toBeVisible();
  await expect(page.locator('[aria-current="step"]')).toContainText('Lighthouse runs');
  await expect(page.locator('#security')).toContainText('65 of 100 points');
  await expect(page.locator('#speed')).toContainText('Not ready yet');
});

test('a scan that stops says why and offers the next step', async ({ page }) => {
  await mockApi(page, {
    events: [
      { type: 'status', stage: 'intake' },
      { type: 'status', stage: 'quick' },
      { type: 'error', reason: 'timeout' },
    ],
  });
  await page.goto(`/scan/${SCAN_ID}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'The scan stopped: the site did not answer in time.',
  );
  await expect(page.getByText('No report was made from this scan')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Scan another page' })).toBeVisible();
});

test('a refused address is explained under the field, which keeps focus', async ({ page }) => {
  await mockApi(page, { submit: { status: 400, body: { reason: 'ip_literal' } } });
  await page.goto('/');
  const field = page.getByLabel('Page address');
  await field.fill('http://192.168.1.20/admin');
  await page.getByRole('button', { name: 'Scan', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('This is an IP address.');
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(field).toHaveValue('http://192.168.1.20/admin');
});

for (const [status, reason, text] of [
  [429, 'rate_limited', 'You have started several scans in a short time. Try again in 4 min.'],
  [429, 'domain_cooldown', 'Another page on this site was scanned less than a minute ago.'],
  [503, 'busy', 'Too many scans are waiting. Try again in about 4 min.'],
  [503, 'daily_capacity', 'X-Ray is at its limit for today. New scans start in 4 min.'],
] as const) {
  test(`a ${reason} answer says how long to wait`, async ({ page }) => {
    await mockApi(page, { submit: { status, body: { reason, retryAfter: 240 } } });
    await page.goto('/');
    await page.getByLabel('Page address').fill('example.com');
    await page.getByRole('button', { name: 'Scan', exact: true }).click();
    await expect(page.getByRole('status')).toContainText(text);
  });
}

test('a shared report says so and dates itself', async ({ page }) => {
  const old = { ...reportWithId(SCAN_ID), finishedAt: '2026-01-10T09:14:00Z' };
  await mockApi(page, { reports: { [SCAN_ID]: old } });
  await page.goto(`/r/${SCAN_ID}`);
  await expect(page.getByText('Someone shared this report with you')).toBeVisible();
  await expect(page.getByRole('note')).toContainText('The site may have changed since.');
  await expect(page.getByRole('button', { name: 'Scan again' })).toBeEnabled();
});

test('a link to a report that does not exist says so', async ({ page }) => {
  await mockApi(page, {});
  await page.goto('/r/Zz99Yy88Xx');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'There is no report at this link.',
  );
});

test('missing data says why and is never shown as zero or blank', async ({ page }) => {
  await page.goto('/r/sample');
  const speed = page.locator('#speed');
  await expect(speed.getByRole('img', { name: 'No grade' })).toBeVisible();
  await expect(speed).toContainText('Lighthouse run 1 of 3 passed the 45 second limit');
  await expect(speed).toContainText("Not enough real-user data in Google's Chrome UX Report");
  await expect(page.locator('#overview')).toContainText('Location not shown');
});
