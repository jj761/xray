import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { finishedScanEvents, mockApi, SCAN_ID } from './api.js';

const PAGES = ['/', '/r/sample', '/methodology', '/scanner', '/privacy', '/no-such-page'];

async function noAxeViolations(page: Page) {
  // Contrast is judged on what a reader sees, so wait until no arrival fade is running
  // (a live scan that reconnects can start new ones), checked twice 300 ms apart.
  const fading = () =>
    page.evaluate(
      () =>
        document
          .getAnimations()
          .filter((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity)
          .length,
    );
  await expect
    .poll(async () => (await fading()) + (await page.waitForTimeout(300), await fading()), {
      timeout: 5000,
    })
    .toBe(0);
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    result.violations.map(
      (v) =>
        `${v.id}: ${v.nodes
          .map((n) => n.target.join(' '))
          .slice(0, 3)
          .join(', ')}`,
    ),
  ).toEqual([]);
}

async function noSideScroll(page: Page) {
  const [client, scroll] = await page.evaluate(() => [
    document.documentElement.clientWidth,
    document.documentElement.scrollWidth,
  ]);
  expect(scroll, 'the page must not scroll sideways').toBeLessThanOrEqual(client);
}

/** Every pair of timeline labels: their boxes must not touch. */
async function labelsApart(page: Page) {
  const boxes = await page
    .locator('[data-timeline-label]')
    .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON() as DOMRect));
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]!;
      const b = boxes[j]!;
      const apart =
        a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
      expect(apart, `timeline labels ${i} and ${j} overlap`).toBe(true);
    }
  }
  return boxes.length;
}

for (const scheme of ['light', 'dark'] as const) {
  for (const path of PAGES) {
    test(`${path} passes axe checks in ${scheme} mode`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      await noAxeViolations(page);
    });
  }
  test(`the live scan page passes axe checks in ${scheme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await mockApi(page, { events: finishedScanEvents(SCAN_ID).slice(0, 8) });
    await page.goto(`/scan/${SCAN_ID}`);
    await expect(page.getByText('Lighthouse runs')).toBeVisible();
    await noAxeViolations(page);
  });
}

test('the report keeps the one light theme when the system asks for dark', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/r/sample');
  const bg = await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
  expect(bg).toBe('rgb(223, 222, 219)');
});

for (const [name, width, height] of [
  ['desktop', 1440, 900],
  ['laptop', 1024, 768],
  ['200% zoom of a 1280 wide window', 640, 400],
  ['phone', 375, 812],
] as const) {
  test(`timeline labels never touch at ${name} width`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/r/sample');
    await page.evaluate(() => document.fonts.ready);
    await expect(page.locator('#timeline-title')).toBeVisible();
    const n = await labelsApart(page);
    if (width >= 1024) expect(n).toBeGreaterThan(10);
  });

  test(`the landing page's drawn timeline labels never touch at ${name} width`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await page.evaluate(() => document.fonts.ready);
    const boxes = await page
      .locator('.rp__labels > i')
      .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON() as DOMRect));
    expect(boxes.length).toBe(14);
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!;
        const b = boxes[j]!;
        const apart =
          a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
        expect(apart, `landing labels ${i} and ${j} overlap`).toBe(true);
      }
    }
  });

  test(`no page scrolls sideways at ${name} width`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    for (const path of PAGES) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      await noSideScroll(page);
    }
  });
}

test('the report works from the keyboard alone', async ({ page }) => {
  await page.goto('/r/sample');
  await expect(page.locator('#timeline-title')).toBeVisible();
  // The first Tab reaches the skip link, which moves to the main content.
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();

  // Findings are buttons; Enter selects one and the inspector follows.
  const second = page.getByRole('button', { name: /HTTPS is enforced for too short a time/ });
  await second.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#inspector')).toContainText('max-age=86400');
  await expect(second).toHaveAttribute('aria-expanded', 'true');

  // The focus ring is visible.
  const outline = await second.evaluate((e) => getComputedStyle(e).outlineStyle);
  expect(outline).toBe('solid');

  // Waterfall filters are toggle buttons.
  const third = page.getByRole('button', { name: /^Third party \d+/ });
  await third.focus();
  await page.keyboard.press('Enter');
  await expect(third).toHaveAttribute('aria-pressed', 'true');
});

test('reduced motion turns the arrival animation off', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mockApi(page, { events: finishedScanEvents(SCAN_ID).slice(0, 8) });
  await page.goto(`/scan/${SCAN_ID}`);
  const security = page.locator('#security');
  await expect(security).toHaveClass(/settle/);
  expect(await security.evaluate((e) => getComputedStyle(e).animationName)).toBe('none');
});

test('without reduced motion, sections settle in once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await mockApi(page, { events: finishedScanEvents(SCAN_ID).slice(0, 8) });
  await page.goto(`/scan/${SCAN_ID}`);
  expect(await page.locator('#security').evaluate((e) => getComputedStyle(e).animationName)).toBe(
    'settle',
  );
});
