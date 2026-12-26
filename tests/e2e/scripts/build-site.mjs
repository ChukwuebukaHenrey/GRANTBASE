// Builds apps/site against the TEST fixture into tests/e2e/.site-dist* (isolated), then restores
// apps/site/src/data/catalogue.json exactly as it was. If there was no catalogue.json it is left as `[]` (never the
// fixture), so the fixture never stays in apps/site/src/data. Four variants are built, each into its own folder:
//   default   fixture rows with placement display disabled                  -> .site-dist
//   empty     empty catalogue `[]` (honest empty states)    -> .site-dist-empty
//   sponsored fixture rows + two active paid placements (home_featured, browse_inline) -> .site-dist-sponsored
//   staging   application fee examples with staging digest signups enabled -> .site-dist/staging
// Usage: node tests/e2e/scripts/build-site.mjs
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync, renameSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { loadFixture } from '../lib/fixture.mjs';

const root = path.resolve(fileURLToPath(import.meta.url), '../../../..');
const site = path.join(root, 'apps/site');
const dataDir = path.join(site, 'src/data');
const target = path.join(dataDir, 'catalogue.json');
const backup = target + '.e2e-backup';
const placeTarget = path.join(dataDir, 'placements.json');
const placeBackup = placeTarget + '.e2e-backup';
const env = { ...process.env, PAID_PLACEMENTS_ENABLED: 'false', PUBLIC_SUPABASE_URL: 'https://fixture-test.supabase.co', PUBLIC_SUPABASE_ANON_KEY: 'fixture-anon-key', PUBLIC_TURNSTILE_SITE_KEY: '1x00000000000000000000AA', SITE_ORIGIN: 'http://127.0.0.1:4321' };

let hadCatalogue = false, hadPlacements = false;
let originalPlacements;
function restore() {
  if (existsSync(backup)) renameSync(backup, target);
  else if (!hadCatalogue) writeFileSync(target, '[]');
  if (existsSync(placeBackup)) renameSync(placeBackup, placeTarget);
  else if (!hadPlacements) rmSync(placeTarget, { force: true });
}
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { restore(); process.exit(130); });

function build(name, outDir, rows, placements, builtAt, overrides = {}) {
  writeFileSync(target, JSON.stringify(rows));
  if (placements) writeFileSync(placeTarget, JSON.stringify(placements)); else rmSync(placeTarget, { force: true });
  const out = path.join(root, outDir);
  rmSync(out, { recursive: true, force: true });
  const buildEnv = {
    ...env, ...overrides, E2E_BUILT_AT: String(builtAt.getTime()),
    NODE_OPTIONS: [env.NODE_OPTIONS, '--import=' + new URL('./build-clock.mjs', import.meta.url).href].filter(Boolean).join(' '),
  };
  const run = (cmd, args) => {
    const r = spawnSync(cmd, args, { cwd: site, env: buildEnv, stdio: 'inherit' });
    if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed (${r.status})`);
  };
  run('npx', ['astro', 'build', '--outDir', out]);
  run('npx', ['pagefind', '--site', out]);
  writeFileSync(path.join(out, 'e2e-build-info.json'), JSON.stringify({ builtAt: builtAt.toISOString(), variant: name }));
  console.log(`fixture site (${name}) built at ${out}`);
}

try {
  mkdirSync(dataDir, { recursive: true });
  if (existsSync(backup)) renameSync(backup, target);            // leftovers from a crashed run: recover first
  if (existsSync(placeBackup)) renameSync(placeBackup, placeTarget);
  hadCatalogue = existsSync(target); hadPlacements = existsSync(placeTarget);
  if (hadCatalogue) writeFileSync(backup, readFileSync(target));
  if (hadPlacements) {
    originalPlacements = readFileSync(placeTarget);
    writeFileSync(placeBackup, originalPlacements);
  }
  const builtAt = new Date();
  builtAt.setUTCMinutes(0, 0, 0); // Keep the 23:59 WAT example open at any build hour.
  const rows = loadFixture(builtAt);
  const cycle = (slug) => rows.find((r) => r.doc.programme_slug === slug).doc.cycle_id;
  const win = { starts_at: new Date(builtAt.getTime() - 86_400_000).toISOString(), ends_at: new Date(builtAt.getTime() + 30 * 86_400_000).toISOString() };
  const placements = [
    { placement_id: 'e2e-home', cycle_id: cycle('fixture-organic-listing'), slot: 'home_featured', label: 'Sponsored', ...win },
    { placement_id: 'e2e-inline', cycle_id: cycle('fixture-usd-conference'), slot: 'browse_inline', label: 'Sponsored', ...win },
  ];
  build('default', 'tests/e2e/.site-dist', rows, placements, builtAt);
  build('empty', 'tests/e2e/.site-dist-empty', [], null, builtAt);
  // Exercise real HTML pagination and the lazy index without another build.
  const training = rows.find(r => r.doc.programme_slug === 'fixture-rolling-training');
  const extra = Array.from({ length: 25 }, (_, i) => ({
    ...training, doc: { ...training.doc, cycle_id: '00000000-0000-4000-8000-000000000' + (100 + i),
      programme_slug: 'fixture-page-' + i, programme_name: 'Fixture training page ' + i },
  }));
  build('sponsored', 'tests/e2e/.site-dist-sponsored', [...rows, ...extra], placements, builtAt, { PAID_PLACEMENTS_ENABLED: 'true' });
  const feeExample = rows.find(r => r.doc.programme_slug === 'fixture-fee-competition');
  const feeDoc = { ...feeExample.doc, official_domain: new URL(feeExample.doc.official_url).hostname };
  const stagedFee = [
    training,
    { ...training, doc: { ...training.doc, cycle_id: '00000000-0000-4000-8000-000000000202',
      version_id: training.doc.version_id + 100, label: 'Second intake', programme_name: 'Fixture Second Intake (TEST)' } },
    { ...feeExample, doc: { ...feeDoc, apply_url: 'https://outside.example.invalid/payment' } },
    { ...feeExample, doc: { ...feeDoc, cycle_id: '00000000-0000-4000-8000-000000000200', programme_slug: 'fixture-fee-in-evidence',
      programme_name: 'Fixture Fee in Evidence (TEST)', fee_required: false, fee_note: null, evidence: [
        { field: 'eligibility', quote: 'Applicants pay a fee before submitting.', url: 'https://outside.example.invalid/terms' },
      ] } },
    { ...feeExample, doc: { ...feeDoc, cycle_id: '00000000-0000-4000-8000-000000000201', programme_slug: 'fixture-fee-unapproved-host',
      programme_name: 'Fixture Fee with Unapproved Host (TEST)', official_url: 'https://outside.example.invalid/terms' } },
    ...rows.filter(r => r.doc.programme_slug === 'fixture-open-scholarship').map(r => ({ ...r, doc: { ...r.doc, summary: 'There is no application fee.' } })),
  ];
  build('staging', 'tests/e2e/.site-dist/staging', stagedFee, null, builtAt, {
    SITE_ORIGIN: 'https://grantbase-staging.pages.dev', PUBLIC_STAGING_FORMS_ENABLED: 'true', PUBLIC_STAGING_DIGEST_ENABLED: 'true',
  });
} finally {
  restore();
  if (originalPlacements && !readFileSync(placeTarget).equals(originalPlacements)) throw new Error('placements.json was not restored');
  if (existsSync(backup)) rmSync(backup, { force: true });
  if (existsSync(placeBackup)) rmSync(placeBackup, { force: true });
}
