// Shared test fixtures: network isolation (Supabase and Turnstile are mocked, nothing leaves the machine),
// build-time clock, and the known-failure marker.
import { test as base, expect, type Page, type Route } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { loadFixture } from './fixture.mjs';
import { isOpen } from '../../../packages/catalogue/src/display.ts';

export const DIST = path.resolve(fileURLToPath(import.meta.url), '../../.site-dist');
export const ART = path.resolve(fileURLToPath(import.meta.url), '../../artifacts');
export const BUILT_AT = new Date(JSON.parse(readFileSync(path.join(DIST, 'e2e-build-info.json'), 'utf8')).builtAt);
export { MARKER } from './fixture.mjs';

/** Fixture rows as resolved at build time (same function and instant the build used). */
export const ROWS = loadFixture(BUILT_AT) as Array<{ doc: any; snapshot_hash: string }>;
export const doc = (slug: string) => ROWS.find((r) => r.doc.programme_slug === slug)!.doc;
export const OPEN = ROWS.filter((r) => isOpen(r.doc, BUILT_AT.toISOString())).map((r) => r.doc);

/** Whole WAT calendar days from the build instant to an ISO deadline (spec: countdown copy). */
export function watDays(iso: string): number {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit' });
  return Math.round((Date.parse(f.format(new Date(iso))) - Date.parse(f.format(BUILT_AT))) / 86_400_000);
}
/** Countdown copy exactly as docs/05-screens.md "Dates" defines it. */
export function specCountdown(d: { deadline_at: string | null; rolling: boolean; status: string }): string {
  if (d.rolling) return 'Rolling';
  if (d.status !== 'published') return 'Closed';
  const n = watDays(d.deadline_at!);
  return n === 0 ? 'Closes today' : n === 1 ? 'Closes tomorrow' : `Closes in ${n} days`;
}

/**
 * Mark a test as a KNOWN spec deviation. The body still asserts the spec; Playwright's test.fail() keeps the run
 * green while the deviation exists and turns it red the moment it is fixed (then remove the marker).
 * E2E_STRICT=1 disables the marker so the raw failures show.
 */
export function known(id: string, why: string) {
  if (process.env.E2E_STRICT) return;
  base.fail(true, `${id}: ${why}`);
  base.info().annotations.push({ type: 'known-deviation', description: `${id}: ${why}` });
}

const SUPABASE = /fixture-test\.supabase\.co/;
export async function isolate(page: Page, signedIn = false) {
  await page.route(/challenges\.cloudflare\.com/, (r) => r.abort());
  // Fixture-only challenge script. No Cloudflare traffic, no production bypass.
  await page.route(url => {
    const firstLoad = new URL(TURNSTILE_API);
    return url.origin === firstLoad.origin && url.pathname === firstLoad.pathname && url.searchParams.get('render') === 'explicit';
  }, r => r.fulfill({
    contentType: 'application/javascript',
    body: `const widgets = new Map();
      let sequence = 0;
      window.turnstile = {
        render(widget, options) {
          const id = String(++sequence);
          const input = document.createElement('input');
          input.type = 'hidden';
          input.name = 'cf-turnstile-response';
          widget.append(input);
          widgets.set(id, { input, options });
          this.reset(id);
          return id;
        },
        reset(id) {
          const { input, options } = widgets.get(id);
          input.value = 'fixture-' + options.action;
          options.callback(input.value);
        },
        remove(id) {
          widgets.get(id).input.remove();
          widgets.delete(id);
        }
      };`,
  }));
  await page.route(SUPABASE, (r) => supabaseDefault(r, signedIn));
}
export const TURNSTILE_API = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
function supabaseDefault(route: Route, signedIn: boolean) {
  const u = route.request().url();
  if (u.includes('/auth/v1/user')) return signedIn
    ? route.fulfill({ json: { id: 'u1', aud: 'authenticated', email: 'tester@example.org', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' } })
    : route.fulfill({ status: 401, json: { msg: 'no session' } });
  if (u.includes('/auth/v1/otp')) return route.fulfill({ json: {} });
  if (u.includes('/rest/v1/')) return route.fulfill({ json: [] });
  return route.fulfill({ status: 404, json: {} });
}
/** Seed a supabase-js session in localStorage (project ref = first host label of the fixture URL). */
export async function seedSession(page: Page) {
  await page.addInitScript(() => {
    const s = { access_token: 'a.b.c', refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: 'u1', aud: 'authenticated', email: 'tester@example.org', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' } };
    localStorage.setItem('sb-fixture-test-auth-token', JSON.stringify(s));
  });
}

export const test = base.extend<{ csp: string[] }>({
  page: async ({ page }, use) => { await page.clock.setFixedTime(BUILT_AT); await isolate(page); await use(page); },
  csp: async ({ page }, use) => {
    const errs: string[] = [];
    page.on('console', (m) => { if (/Content Security Policy|Refused to (load|execute|apply)/i.test(m.text())) errs.push(m.text()); });
    await use(errs);
  },
});
export { expect };

export const PAGES: Array<{ path: string; name: string }> = [
  { path: '/', name: 'home' }, { path: '/discover', name: 'discover' }, { path: '/p/fixture-open-scholarship', name: 'detail-open' },
  { path: '/p/fixture-closed-grant', name: 'detail-closed' }, { path: '/p/fixture-fee-competition', name: 'detail-fee' },
  { path: '/subscribe', name: 'subscribe' }, { path: '/submit', name: 'submit' }, { path: '/advertise', name: 'advertise' },
  { path: '/saved', name: 'saved' }, { path: '/account', name: 'account' }, { path: '/privacy', name: 'privacy' }, { path: '/terms', name: 'terms' },
  { path: '/about/verification', name: 'verification' }, { path: '/about/advertising-policy', name: 'advertising-policy' }, { path: '/no-such-page', name: '404' },
];

export const AUDIT_PAGES = [
  ...PAGES,
  ...['tracker', 'calendar', 'preferences', 'notifications', 'admin'].map(name => ({ name, path: '/' + name })),
];

/** Base URLs of the extra builds (see playwright.config.ts / build-site.mjs). */
const PORT = Number(process.env.E2E_PORT ?? 4321);
export const EMPTY_URL = `http://127.0.0.1:${PORT + 1}`;
export const SPONSORED_URL = `http://127.0.0.1:${PORT + 2}`;
export const STAGING_URL = `http://127.0.0.1:${PORT + 3}`;

/** Open listings ordered the way docs/05 orders them: soonest deadline first, rolling and undated last, then name. */
export const OPEN_BY_DEADLINE = [...OPEN].sort((a, b) =>
  (a.deadline_at ? Date.parse(a.deadline_at) : Infinity) - (b.deadline_at ? Date.parse(b.deadline_at) : Infinity) || a.programme_name.localeCompare(b.programme_name));

/** Colours from docs/11-visual-handoff.md. */
export const CLAY_BG = 'rgb(233, 182, 162)';      // #E9B6A2: "closes within 7 days" badge
export const DANGER_TEXT = 'rgb(142, 31, 11)';    // #8E1F0B: fee badge / danger text
/** Words that must never appear anywhere: template filler and template credit (ADR-41, docs/11). */
export const FORBIDDEN_TEXT = /\b(Sample listing|Design example|Book an audit|Powered by Framer|Made in Framer|Built with Framer|Contact details coming soon)\b|\bSample\b/i;
