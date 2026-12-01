// Fixture containment (invariant 14: fictional test opportunities must never enter the production catalogue).
import { test, expect } from '@playwright/test';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { checkCatalogue } from '../../scripts/lib.ts';
import { loadFixture, MARKER } from './lib/fixture.mjs';
import { known } from './lib/base.ts';

const root = path.resolve(fileURLToPath(import.meta.url), '../../..');
const SIGNS = [MARKER, '(TEST)', 'Fixture Foundation', '[TEST FIXTURE]', 'fixture-test.supabase.co'];

test.beforeEach(({}, info) => { test.skip(info.project.name !== 'desktop-1280', 'viewport-independent'); });

test('production catalogue.json (apps/site/src/data) contains no fixture content', () => {
  const f = path.join(root, 'apps/site/src/data/catalogue.json');
  if (!existsSync(f)) return; // CI writes it; absent on a fresh checkout is fine
  const text = readFileSync(f, 'utf8');
  for (const s of SIGNS) expect(text, `fixture sign "${s}" found in apps/site/src/data/catalogue.json`).not.toContain(s);
});

test('no leftover backup of catalogue.json after a fixture build', () => {
  expect(existsSync(path.join(root, 'apps/site/src/data/catalogue.json.e2e-backup'))).toBe(false);
});

test('default build outputs (apps/site/dist, apps/site/public) contain no fixture content', () => {
  const walk = (d: string): string[] => !existsSync(d) ? [] : readdirSync(d).flatMap((n) => { const p = path.join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
  const files = [...walk(path.join(root, 'apps/site/dist')), ...walk(path.join(root, 'apps/site/public'))].filter((f) => /\.(html|json|js|txt|xml)$/.test(f));
  for (const f of files) { const t = readFileSync(f, 'utf8'); for (const s of SIGNS) expect(t, `${s} in ${path.relative(root, f)}`).not.toContain(s); }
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

test('scripts/lib.ts checkCatalogue rejects fixture rows (defence in depth for invariant 14)', () => {
  known('QA-01', 'checkCatalogue only validates slug/https/hash/duplicates/shrinkage; fixture rows (example.org, "(TEST)", marker) pass it');
  const errs = checkCatalogue(loadFixture(new Date()) as never, null);
  expect(errs.length, 'checkCatalogue accepted the fixture catalogue').toBeGreaterThan(0);
});
