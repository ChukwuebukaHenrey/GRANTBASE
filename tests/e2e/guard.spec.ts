// Fixture containment (invariant 14: fictional test opportunities must never enter the production catalogue).
import { test, expect } from '@playwright/test';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { checkCatalogue } from '../../scripts/lib.ts';
import { loadFixture, MARKER } from './lib/fixture.mjs';

const root = path.resolve(fileURLToPath(import.meta.url), '../../..');
const SIGNS = [MARKER, '(TEST)', 'Fixture Foundation', '[TEST FIXTURE]', 'fixture-test.supabase.co'];

test.beforeEach(({}, info) => { test.skip(info.project.name !== 'desktop-1280', 'viewport-independent'); });

test('production catalogue.json (apps/site/src/data) contains no fixture content', () => {
  const f = path.join(root, 'apps/site/src/data/catalogue.json');
  const text = readFileSync(f, 'utf8');
  for (const s of SIGNS) expect(text, `fixture sign "${s}" found in apps/site/src/data/catalogue.json`).not.toContain(s);
});

test('no leftover backups or fixture placements in apps/site/src/data after a fixture build', () => {
  for (const f of ['catalogue.json.e2e-backup', 'placements.json.e2e-backup']) expect(existsSync(path.join(root, 'apps/site/src/data', f)), f).toBe(false);
  const placements = path.join(root, 'apps/site/src/data/placements.json');
  if (existsSync(placements)) {
    const content = readFileSync(placements, 'utf8');
    for (const marker of [...SIGNS, 'e2e-home', 'e2e-inline']) expect(content).not.toContain(marker);
  }
});

test('catalogue.json is back to the safe default: an empty array, or at least valid JSON without fixture rows', () => {
  const f = path.join(root, 'apps/site/src/data/catalogue.json');
  const rows = JSON.parse(readFileSync(f, 'utf8'));
  expect(Array.isArray(rows)).toBe(true);
  expect(rows.some((r: any) => r?.doc?.fixture_marker === MARKER)).toBe(false);
});

test('every fixture row is unmistakably fictional', () => {
  const rows = loadFixture(new Date());
  expect(rows.length).toBeGreaterThanOrEqual(12);
  for (const { doc } of rows) {
    expect(doc.fixture_marker).toBe(MARKER);
    expect(doc.org_name).toContain('(TEST)');
    expect(doc.programme_name).toContain('(TEST)');
    expect(doc.summary).toContain('[TEST FIXTURE]');
    expect(new URL(doc.official_url).hostname.endsWith('.example.org')).toBe(true);
    if (doc.apply_url) expect(new URL(doc.apply_url).hostname.endsWith('.example.org')).toBe(true);
    expect(doc.programme_slug.startsWith('fixture-')).toBe(true);
  }
});

test('scripts/lib.ts checkCatalogue rejects fixture rows (defence in depth for invariant 14; QA-01)', () => {
  const errs = checkCatalogue(loadFixture(new Date()) as never, null);
  expect(errs.length, 'checkCatalogue accepted the fixture catalogue').toBeGreaterThan(0);
});

test('every fixture build escapes embedded JSON and includes its required data blocks', async ({ page }) => {
  for (const variant of ['.site-dist', '.site-dist/staging', '.site-dist-empty', '.site-dist-sponsored']) {
    const dir = path.join(root, 'tests/e2e', variant);
    const pages = readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.html') && !f.startsWith('staging/'));
    for (const route of ['discover', 'calendar', 'tracker', 'notifications', 'preferences']) {
      expect(pages, variant).toContain(route + '.html');
    }
    if (variant !== '.site-dist-empty') expect(pages.some(f => f.startsWith('p/')), variant).toBe(true);
    for (const file of pages) {
      const name = path.join(variant, file);
      const scripts = await page.evaluate(html => {
        // Template contents are inert. Page scripts cannot repair a broken build during this check.
        const template = document.createElement('template');
        template.innerHTML = html;
        return Array.from(template.content.querySelectorAll<HTMLScriptElement>('script[type="application/json"],script[type="application/ld+json"]'),
          element => ({ type: element.type, id: element.id, body: element.textContent ?? '' }));
      }, readFileSync(path.join(dir, file), 'utf8'));
      const ids = scripts.filter(s => s.type === 'application/json').map(s => s.id);
      if (file.startsWith('p/')) {
        expect(scripts.some(s => s.type === 'application/ld+json'), name).toBe(true);
        expect(ids, name).toContain('gb-eligibility');
      }
      if (/^discover(\/\d+)?\.html$/.test(file)) expect(ids, name).toContain('directory-data');
      if (/^(calendar|tracker|preferences|notifications)\.html$/.test(file)) expect(ids, name).toContain('catalogue');
      for (const { body } of scripts) {
        expect(body, name).not.toContain('<');
        expect(() => JSON.parse(body), name).not.toThrow();
      }
    }
  }
});
