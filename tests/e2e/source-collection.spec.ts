import { test, expect, seedSession, isolate } from './lib/base.ts';

const feedUrl = 'https://foundation.example.org/feed.xml';
const sourceId = '00000000-0000-0010-0000-000000000005';
const lead = { id: 14, source_id: sourceId, title: 'Research fellowship', url: 'https://foundation.example.org/fellowship',
  discovered_at: '2026-12-02T10:00:00Z' };

test('admin approves and pauses a source, then accepts a lead for editorial drafting', async ({ page }) => {
  await isolate(page, true);
  await seedSession(page);
  let approved = false;
  let paused = false;
  let accepted = false;
  const calls: string[] = [];
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\//, route => {
    const url = new URL(route.request().url());
    const name = url.pathname.split('/').at(-1)!;
    calls.push(name);
    switch (name) {
      case 'staff': return route.fulfill({ json: [{ role: 'admin' }] });
      case 'source_feed': return route.fulfill({ json: approved ? [
        { source_id: sourceId, url: feedUrl, enabled: !paused, last_result: null, next_run_at: lead.discovered_at },
      ] : [] });
      case 'source_lead': return route.fulfill({
        json: accepted === (url.searchParams.get('decision') === 'eq.accepted') ? [lead] : [],
      });
      case 'approve_source_feed':
        expect(route.request().postDataJSON()).toEqual({
          p_name: 'Foundation feed', p_url: feedUrl, p_basis: 'terms_of_service', p_note: 'Publisher permits scheduled access.',
        });
        approved = true;
        return route.fulfill({ json: sourceId });
      case 'pause_source_feed':
        expect(route.request().postDataJSON()).toEqual({ p_source: sourceId });
        paused = true;
        return route.fulfill({ json: true });
      case 'review_source_lead':
        expect(route.request().postDataJSON()).toEqual({ p_lead: lead.id, p_decision: 'accepted' });
        accepted = true;
        return route.fulfill({ json: true });
      default: return route.fulfill({ json: [] });
    }
  });

  await page.goto('/admin');
  await expect(page.locator('#app')).toBeVisible();
  const picker = page.getByRole('combobox', { name: 'Choose queue' });
  if (await picker.isVisible()) await picker.selectOption('source_feeds');
  else await page.getByRole('button', { name: 'Source feeds' }).click();
  await page.getByLabel('Source name').fill('Foundation feed');
  await page.getByLabel('Feed URL').fill(feedUrl);
  await page.getByLabel('Where permission is recorded').fill('Publisher permits scheduled access.');
  await page.getByRole('button', { name: 'Approve feed' }).click();
  await expect(page.getByText('Waiting for the collector')).toBeVisible();
  await page.getByRole('button', { name: 'Pause feed' }).click();
  await expect(page.getByText('Paused', { exact: true })).toBeVisible();

  if (await picker.isVisible()) await picker.selectOption('source_leads');
  else await page.getByRole('button', { name: 'Collected leads' }).click();
  await expect(page.getByRole('link', { name: lead.title })).toHaveAttribute('href', lead.url);
  await page.getByRole('button', { name: 'Accept lead' }).click();
  await expect(page.getByText('No leads awaiting review.')).toBeVisible();
  await page.getByRole('button', { name: 'Show accepted leads' }).click();
  await page.getByRole('button', { name: 'Start listing draft' }).click();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue(lead.title);
  await expect(page.getByLabel('Official programme page')).toHaveValue('');
  await expect(page.getByText('Collected lead. Verify the official page and evidence before publishing.')).toBeVisible();
  expect(calls).not.toContain('publish_cycle');
  expect(calls).not.toContain('publish_editor_draft');
});

test('editors can see collected leads but cannot approve them', async ({ page }) => {
  await isolate(page, true);
  await seedSession(page);
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\//, route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/staff')) return route.fulfill({ json: [{ role: 'editor' }] });
    return route.fulfill({ json: path.endsWith('/source_lead') ? [lead] : [] });
  });
  await page.goto('/admin');
  await expect(page.locator('#app')).toBeVisible();
  const picker = page.getByRole('combobox', { name: 'Choose queue' });
  if (await picker.isVisible()) await picker.selectOption('source_leads');
  else await page.getByRole('button', { name: 'Collected leads' }).click();
  await expect(page.getByRole('link', { name: lead.title })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Source feeds' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Accept lead' })).toHaveCount(0);
});
