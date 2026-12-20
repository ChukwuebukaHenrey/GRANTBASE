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

test('admins cannot approve Devpost feeds and can review existing Devpost leads manually', async ({ page }) => {
  await isolate(page, true);
  await seedSession(page);
  const devpostLead = { ...lead, title: 'Existing event lead', url: 'https://event.devpost.com/' };
  const approvals: string[] = [];
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\//, route => {
    const url = new URL(route.request().url());
    const name = url.pathname.split('/').at(-1);
    if (name === 'staff') return route.fulfill({ json: [{ role: 'admin' }] });
    if (name === 'source_lead' && url.searchParams.get('decision') === 'eq.accepted') return route.fulfill({ json: [devpostLead] });
    if (name === 'approve_source_feed') approvals.push(route.request().postDataJSON().p_url);
    return route.fulfill({ json: [] });
  });
  await page.goto('/admin');
  await expect(page.locator('#app')).toBeVisible();
  const picker = page.getByRole('combobox', { name: 'Choose queue' });
  if (await picker.isVisible()) await picker.selectOption('source_feeds');
  else await page.getByRole('button', { name: 'Source feeds' }).click();
  await page.getByLabel('Source name').fill('Manual event source');
  await page.getByLabel('Where permission is recorded').fill('Manual review only.');
  for (const blocked of ['https://devpost.com/feed.xml', 'https://EVENT.DEVPOST.COM./feed.xml']) {
    await page.getByLabel('Feed URL').fill(blocked);
    await page.getByRole('button', { name: 'Approve feed' }).click();
    await expect(page.locator('#queue form [role=status]')).toHaveText('Devpost feed approval is unavailable. Review event pages manually.');
  }
  expect(approvals).toEqual([]);

  if (await picker.isVisible()) await picker.selectOption('source_leads');
  else await page.getByRole('button', { name: 'Collected leads' }).click();
  await page.getByRole('button', { name: 'Show accepted leads' }).click();
  await expect(page.getByRole('link', { name: devpostLead.title })).toHaveAttribute('href', devpostLead.url);
  await expect(page.getByText(/Keep the listing in draft until you have separate, verified organiser evidence/)).toBeVisible();
  await page.getByRole('button', { name: 'Start listing draft' }).click();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Official programme page')).toHaveValue('');
  await expect(page.getByLabel('Official page for this cycle')).toHaveValue('');
  await expect(page.getByRole('link', { name: 'Open official event page' })).toHaveAttribute('href', devpostLead.url);
});

test('Hack Club leads with Devpost links open a blank draft with manual review guidance', async ({ page }) => {
  await isolate(page, true);
  await seedSession(page);
  const event = { title: 'Hack Club event title', url: 'https://event.devpost.com/', virtual: true,
    starts_at: new Date(Date.now() + 86_400_000).toISOString(), ends_at: new Date(Date.now() + 172_800_000).toISOString() };
  const otherEvent = { ...event, title: 'Organiser-hosted event', url: 'https://notdevpost.com/' };
  const automatedRequests: string[] = [];
  await page.route(/^https:\/\/(?:[^/]+\.)?devpost\.com\//i, route => {
    automatedRequests.push(route.request().url());
    return route.abort();
  });
  await page.route('**/api/hackathons', route => route.fulfill({ json: { leads: [event, otherEvent] } }));
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\//, route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/staff')) return route.fulfill({ json: [{ role: 'admin' }] });
    if (path.endsWith('/opp_type')) return route.fulfill({ json: [{ code: 'hackathon', label: 'Hackathon' }] });
    return route.fulfill({ json: [] });
  });
  await page.goto('/admin');
  await expect(page.locator('#app')).toBeVisible();
  const picker = page.getByRole('combobox', { name: 'Choose queue' });
  if (await picker.isVisible()) await picker.selectOption('hackathons');
  else await page.getByRole('button', { name: 'Hackathons' }).click();
  const card = page.locator('article').filter({ hasText: event.title });
  await expect(card.getByRole('link')).toHaveAttribute('href', event.url);
  await expect(card.getByText(/Avoid copying Devpost content, using its branding or implying affiliation/)).toBeVisible();
  await card.getByRole('button', { name: 'Start listing draft' }).click();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Official programme page')).toHaveValue('');
  await expect(page.getByLabel('Official page for this cycle')).toHaveValue('');
  await expect(page.getByLabel('Organisation')).toHaveValue('');
  await expect(page.getByRole('link', { name: 'Open official event page' })).toHaveAttribute('href', event.url);
  expect(automatedRequests).toEqual([]);

  await page.getByRole('button', { name: 'Back to queue' }).click();
  await page.locator('article').filter({ hasText: otherEvent.title }).getByRole('button', { name: 'Start listing draft' }).click();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue(otherEvent.title);
  await expect(page.getByLabel('Official page for this cycle')).toHaveValue(otherEvent.url);
});

test('CNCF schedule is credited and converted to WAT without prefilling a public deadline or address', async ({page}) => {
  await isolate(page,true);
  await seedSession(page);
  const item = {
    ...lead, source_id:'6286300e-8512-4ba2-991c-f4e655127001',
    title:'CNCF LFX Mentorship 2027 – Term 1',
    url:'https://github.com/cncf/mentoring/tree/main/programs/lfx-mentorship/2027/01-Mar-May',
    opens_at:'2027-02-03T00:00:00Z', closes_at:'2027-02-16T23:59:00Z',
  };
  const external: string[] = [];
  await page.route(/^https:\/\/(?:api\.)?github\.com\//, route => {
    external.push(route.request().url());
    return route.abort();
  });
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\//, route => {
    const url = new URL(route.request().url());
    const name = url.pathname.split('/').at(-1);
    if (name === 'staff') return route.fulfill({json:[{role:'admin'}]});
    if (name === 'source_lead' || name === 'staging_source_leads') return route.fulfill({json:[item]});
    return route.fulfill({ json: [] });
  });
  await page.goto('/admin');
  await expect(page.locator('#app')).toBeVisible();
  const picker = page.getByRole('combobox', {name:'Choose queue'});
  if (await picker.isVisible()) await picker.selectOption('source_leads');
  else await page.getByRole('button',{name:'Collected leads'}).click();
  await expect(page.getByRole('link',{name:'CNCF LFX Mentorship',exact:true})).toHaveAttribute('href','https://github.com/cncf/mentoring');
  await expect(page.getByText(/Planned applications from 3 Feb 2027.*01:00 to 17 Feb 2027.*00:59 WAT/)).toBeVisible();
  await expect(page.getByText(/Verify the mentee window, Nigerian eligibility/)).toBeVisible();
  await page.getByRole('button',{name:'Show accepted leads'}).click();
  await page.getByRole('button',{name:'Start listing draft'}).click();
  await expect(page.getByLabel('Name',{exact:true})).toHaveValue(item.title);
  await expect(page.locator('#ed [name=deadline_local]')).toHaveValue('');
  await expect(page.getByLabel('Official programme page')).toHaveValue('');
  await expect(page.getByLabel('Official page for this cycle')).toHaveValue('');
  await expect(page.locator('#lead-origin')).toContainText('Verify the exact destination');
  expect(external).toEqual([]);
});
