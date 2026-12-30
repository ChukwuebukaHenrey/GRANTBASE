// Site build step 1: pull the approved public catalogue (all pages) and write it where Astro reads it.
// Usage: SUPABASE_URL=... SUPABASE_ANON_KEY=... SITE_ORIGIN=... node scripts/fetch-catalogue.ts
// Overrides (explicit, per run): ALLOW_EMPTY_CATALOGUE=1, ALLOW_SHRINK=1.
import { writeFileSync, mkdirSync } from 'node:fs';
import { postgrest, screenCatalogue, type CatalogueRow } from './lib.ts';
import { catalogueReport } from './catalogue-report.ts';
import { eligibilityRuleProblems } from '../packages/catalogue/src/check.ts';

const origin = process.env.SITE_ORIGIN ?? 'https://grantbase.ng';
const db = postgrest(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!);
// paged with Range headers and an exact count; throws if the pages do not add up (no silent truncation at PostgREST's max_rows)
const rows = await db.selectAll<CatalogueRow>('v_public_cycle?select=doc,snapshot_hash&order=deadline_at.asc.nullslast,version_id.asc');
// previous size comes from the LIVE site, so a fresh CI checkout still detects a catalogue that collapsed
let prev: number | null = null;
try { const r = await fetch(`${origin}/catalogue-meta.json`); if (r.ok) prev = ((await r.json()) as { count: number }).count; } catch { /* first deploy */ }
const invalidRules: { slug: string; reasons: string[] }[] = [];
const validRuleRows = rows.filter((row) => {
  const problems = eligibilityRuleProblems(row.doc);
  if (!problems.length) return true;
  invalidRules.push({ slug: row.doc.programme_slug, reasons: problems.map((p) => `invalid eligibility rule: ${p}`) });
  return false;
});
const screened = screenCatalogue(validRuleRows, prev, { allowEmpty: process.env.ALLOW_EMPTY_CATALOGUE === '1', allowShrink: process.env.ALLOW_SHRINK === '1' });
const screen = { ...screened, excluded: [...invalidRules, ...screened.excluded] };
// Any exclusion must also fail the database-to-site count check below.
for (const e of screen.excluded) console.warn(`::warning::catalogue row excluded from this build: ${e.slug}: ${e.reasons.join('; ')}`);
if (screen.errors.length) { console.error('catalogue check failed; the live site is left unchanged:\n- ' + screen.errors.join('\n- ')); process.exit(1); }
mkdirSync('apps/site/src/data', { recursive: true }); mkdirSync('apps/site/public', { recursive: true });
writeFileSync('apps/site/src/data/catalogue.json', JSON.stringify(screen.rows));
const report = catalogueReport(screen.rows, rows.length, new Date().toISOString());
writeFileSync('apps/site/public/catalogue-meta.json', JSON.stringify(report));
console.log(`catalogue: ${screen.rows.length} cycles, ${screen.excluded.length} excluded (previous live: ${prev ?? 'unknown'})`);
