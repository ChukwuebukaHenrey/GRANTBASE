// Builds apps/site against the TEST fixture into tests/e2e/.site-dist (isolated), then restores
// apps/site/src/data/catalogue.json exactly as it was (or removes it if it did not exist).
// If there was no catalogue.json, it is left as `[]` (never the fixture). The fixture therefore never stays in apps/site/src/data. Usage: node tests/e2e/scripts/build-site.mjs
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync, renameSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { loadFixture } from '../lib/fixture.mjs';

const root = path.resolve(fileURLToPath(import.meta.url), '../../../..');
const site = path.join(root, 'apps/site');
const target = path.join(site, 'src/data/catalogue.json');
const backup = target + '.e2e-backup';
const out = path.join(root, 'tests/e2e/.site-dist');
const env = { ...process.env, PUBLIC_SUPABASE_URL: 'https://fixture-test.supabase.co', PUBLIC_SUPABASE_ANON_KEY: 'fixture-anon-key', PUBLIC_TURNSTILE_SITE_KEY: '1x00000000000000000000AA', SITE_ORIGIN: 'http://127.0.0.1:4321' };

let hadOriginal = false;
function restore() {
  if (existsSync(backup)) { renameSync(backup, target); }
  else if (!hadOriginal) writeFileSync(target, '[]'); // never leave the fixture behind; an empty catalogue is the safe default
}
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { restore(); process.exit(130); });

try {
  mkdirSync(path.dirname(target), { recursive: true });
  if (existsSync(backup)) { renameSync(backup, target); } // leftover from a crashed run: recover first
  hadOriginal = existsSync(target);
  if (hadOriginal) writeFileSync(backup, readFileSync(target));
  const builtAt = new Date();
  writeFileSync(target, JSON.stringify(loadFixture(builtAt)));
  rmSync(out, { recursive: true, force: true });
  const run = (cmd, args) => { const r = spawnSync(cmd, args, { cwd: site, env, stdio: 'inherit' }); if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed (${r.status})`); };
  run('npx', ['astro', 'build', '--outDir', out]);
  run('npx', ['pagefind', '--site', out]);
  writeFileSync(path.join(out, 'e2e-build-info.json'), JSON.stringify({ builtAt: builtAt.toISOString() }));
  console.log(`fixture site built at ${out}`);
} finally {
  restore();
  if (existsSync(backup)) rmSync(backup, { force: true });
}
