import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test, expect, doc } from './lib/base.ts';

const listing = doc('fixture-rolling-training');
const path = `/p/${listing.programme_slug}`;
const canonicalPath = `${path}/${listing.cycle_id}`;
const axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');

test('application guide explains the route and retains the safe organiser handoff', async ({ page }) => {
  await page.goto(path);
  await page.getByRole('link', { name: 'How to apply' }).click();
  await expect(page).toHaveURL(/#how-to-apply$/);
  const guide = page.getByRole('region', { name: 'How to apply' });
  await expect(guide).toBeVisible();
  await expect(guide).toContainText('Direct application');
  const steps = guide.getByRole('list', { name: 'Application steps' }).getByRole('listitem');
  await expect(steps).toHaveCount(2);
  await expect(steps.first()).toContainText('Open the programme page and choose a training session from the session list.');
  await expect(steps.first().getByRole('link', { name: 'Source · Official page · available sessions' })).toBeVisible();
  for (const step of await steps.all()) {
    const source = step.getByRole('link', { name: /^Source/ });
    await expect(source).toHaveAttribute('href', /^https:\/\/fixture-rolling-training\.example\.org\//);
    await expect(source).toHaveAttribute('rel', /noreferrer/);
  }
  const organiser = page.getByRole('link', { name: /^(Official )?Organiser site$/i });
  await expect(organiser).toHaveAttribute('href', `/go/${listing.cycle_id}?s=web`);
  await expect(organiser).not.toHaveAttribute('data-apply-outbound');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
});

test('checkmarks use the keyboard and persist privately for the same version', async ({ page }) => {
  await page.addInitScript(({ cycle, version }) => {
    localStorage.setItem(`gb.application-guide.${cycle}.${version - 1}.1`, '1');
  }, { cycle: listing.cycle_id, version: listing.version_id });
  await page.goto(path);
  const guide = page.getByRole('region', { name: 'How to apply' });
  const first = guide.getByRole('checkbox', { name: 'Mark step 1 done' });
  await expect(first).not.toBeChecked();
  await first.focus();
  await page.keyboard.press('Space');
  await expect(first).toBeChecked();
  await expect(guide.getByRole('status')).toHaveText(/^1 of \d+ steps checked$/);
  await expect(guide).toContainText('Your checkmarks stay in this browser');
  await page.goto(canonicalPath);
  await expect(first).toBeChecked();
  await first.uncheck();
  await page.reload();
  await expect(first).not.toBeChecked();
});

test('missing guides are described honestly and closed listings have no live guide', async ({ page }) => {
  await page.goto('/p/fixture-open-scholarship');
  const guide = page.getByRole('region', { name: 'How to apply' });
  await expect(guide).toContainText('We haven’t confirmed the application steps.');
  await expect(guide.getByRole('checkbox')).toHaveCount(0);
  await page.goto('/p/fixture-closed-grant');
  await expect(guide).toHaveCount(0);
  await expect(page.locator('a[href^="/go/"]')).toHaveCount(0);
});

test('the guide remains accessible in dark appearance', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(path);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.evaluate(axeSource);
  const violations = await page.evaluate(async () => {
    const { violations } = await (window as any).axe.run('#how-to-apply', {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    });
    return violations.map((violation: { id: string; help: string }) => ({ id: violation.id, help: violation.help }));
  });
  expect(violations).toEqual([]);
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('instructions and sources remain readable', async ({ page }) => {
    await page.goto(path);
    const guide = page.getByRole('region', { name: 'How to apply' });
    await expect(guide.getByRole('list', { name: 'Application steps' })).toBeVisible();
    await expect(guide.getByRole('link', { name: /^Source/ }).first()).toBeVisible();
    await expect(guide.getByRole('checkbox')).toHaveCount(0);
  });
});

test('the first phone screen shows eligibility, deadline and the safe next action without scrolling', async ({ page }) => {
  await page.setViewportSize({width:360, height:800});
  for (const slug of ['fixture-open-scholarship', 'fixture-rolling-training', 'fixture-long-title']) {
    await page.goto('/p/' + slug);
    await page.evaluate(() => document.fonts.ready);
    const deadline = page.locator('.cutoff');
    const who = page.locator('.audience');
    const action = page.locator('.actions .cta');
    await expect(who).toContainText('Who can apply');
    await expect(who.locator('.eligibility-summary')).toHaveText(/\S+/);
    await expect(deadline).toContainText(doc(slug).rolling ? 'Rolling' : 'WAT');
    for (const item of [deadline, who, action]) await expect(item).toBeInViewport({ratio:1});
    const dock = await page.locator('.actions').boundingBox();
    const audience = await who.boundingBox();
    expect(audience!.y + audience!.height).toBeLessThan(dock!.y);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  }
});

test('the checklist keeps the cost, deadline and keyboard route to the official action together', async ({ page }) => {
  await page.goto(path);
  const guide = page.getByRole('region', {name:'How to apply'});
  await expect(guide).toContainText('Rolling');
  await expect(guide).toContainText('Free to apply');
  await guide.getByRole('link', {name:'Go to the official link'}).press('Enter');
  const action = page.locator('.actions .cta');
  await expect(action).toBeFocused();
  await expect(action).toHaveAttribute('href', '/go/' + listing.cycle_id + '?s=web');
});
