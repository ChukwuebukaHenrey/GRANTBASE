import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const cwd = await mkdtemp(join(tmpdir(), 'grantbase-channel-'));
const root = join(cwd, '.channel');
const cli = fileURLToPath(new URL('../whatsapp.ts', import.meta.url));
const fixture = new URL('../../tests/channel-fixture.mjs', import.meta.url).href;
const before = '2031-01-08T07:45:00.000Z';
const due = '2031-01-08T08:00:00.000Z';
const after = '2031-01-08T09:00:00.000Z';

function run(args, { now = due, version = 1, error, page = 'live', project = 'gucafmihsysrqftdeico' } = {}) {
  const { PATH, HOME, PLAYWRIGHT_BROWSERS_PATH } = process.env;
  const result = spawnSync(process.execPath, ['--import', fixture, cli, ...args], {
    cwd, encoding: 'utf8', timeout: 90_000,
    env: {
      PATH, HOME, PLAYWRIGHT_BROWSERS_PATH,
      CHANNEL_QA_NOW: now, CHANNEL_QA_VERSION: String(version),
      SUPABASE_URL: 'https://'+project+'.supabase.co', SUPABASE_ANON_KEY: 'offline-channel-test',
      SITE_ORIGIN: 'https://grantbase-staging.pages.dev', CHANNEL_QA_PAGE: page,
    },
  });
  assert.ifError(result.error);
  const output = result.stdout + result.stderr;
  assert.equal(result.signal, null, output);
  assert.equal(result.status, error ? 1 : 0, output);
  if (error) assert.match(output, error);
  return output;
}

async function png(file, width, height) {
  const bytes = await readFile(file);
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', file);
  assert.ok(bytes.length < 500_000, file);
  assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [width, height], file);
  return bytes;
}

try {
  run(['preview','drop',due], { now:before, project:'unrelated', error:/approved GrantBase staging site/ });
  run(['preview','drop','2031-02-30T08:00:00Z'], { now:before, error:/future ISO timestamp/ });
  const preview = run(['preview', 'drop', due], { now: before });
  assert.match(preview, /Held .+ Too few verified scholarships/);
  assert.match(preview, /1 ready for review/);
  const ids = await readdir(root);
  assert.equal(ids.length, 1);
  const [id] = ids;
  assert.match(id, /^[a-f0-9]{64}$/);
  const review = join(root, id);
  const cardFile = join(review, 'card.png');
  const card = await png(cardFile, 1080, 1350);
  const captionFile = join(review, 'caption.txt');
  const caption = await readFile(captionFile, 'utf8');
  assert.match(caption, /QA Books & Tuition Award/);
  assert.match(caption, /Official source · demo\.grantbase\.ng/);
  assert.doesNotMatch(caption, /Unsafe QA title|<[^>]+>/);
  const link = new URL(caption.trimEnd().split('\n').at(-1));
  assert.equal(link.origin, 'https://grantbase-staging.pages.dev');
  assert.deepEqual(
    ['utm_source', 'utm_medium', 'utm_campaign'].map(key => link.searchParams.get(key)),
    ['whatsapp', 'channel', 'drop'],
  );

  run(['release', id], { error: /Approval required|ENOENT.*approved/ });
  const index = join(review,'index.html');
  const original = await readFile(index,'utf8');
  await writeFile(index,original.replace('Books','Wrong'));
  run(['approve',id], {now:before, error:/Review page differs/});
  await writeFile(index,original);
  run(['approve', id], { now: before });
  assert.equal(run(['preview','drop',due], { now:before }), preview, 'repeat scheduling should retain the reviewed packet');
  run(['release', id], { now: before, error: /Not due yet/ });
  run(['release', id], { now: after, error: /Release window closed/ });
  run(['release', id], { version: 2, error: /Listing or copy changed/ });
  run(['release', id], { page:'missing', error:/Listing unavailable \(404\)/ });
  run(['release', id], { page:'stale', error:/Public page differs/ });
  await writeFile(captionFile, caption + '\nChanged caption');
  run(['release', id], { error: /Caption differs/ });
  await writeFile(captionFile, caption);
  await writeFile(cardFile, Buffer.concat([card, Buffer.from([0])]));
  run(['release', id], { error: /Unreviewed package/ });
  await writeFile(cardFile, card);
  assert.ok(!(await readdir(review)).includes('ready'));

  const ready = join(review, 'ready');
  assert.match(run(['release', id]), /Ready for the Channel admin\. Nothing sent\./);
  assert.deepEqual(await png(join(ready, 'card.png'), 1080, 1350), card);
  assert.equal(await readFile(join(ready, 'caption.txt'), 'utf8'), caption);
  run(['release', id], { error: /(?:already|ENOTEMPTY|EEXIST)/i });

  run(['demo']);
  const demos = (await readdir(root)).filter(name => name.startsWith('sample-'));
  assert.equal(demos.length, 1);
  const demo = join(root, demos[0]);
  const cards = ['long-title', 'short-title', 'deadline', 'international', 'local', 'roundup'];
  const brands = [['avatar', 1080, 1080], ['banner', 1500, 600], ['watermark', 848, 192]];
  const expectedAssets = [...cards.map(name => [name, 1080, 1350]), ...brands];
  assert.deepEqual((await readdir(demo)).filter(name => name.endsWith('.png')).sort(),
    expectedAssets.map(([name]) => name + '.png').sort());
  await Promise.all(expectedAssets.map(([name, w, h]) => png(join(demo, name + '.png'), w, h)));
  const captions = await Promise.all(cards.map(name => readFile(join(demo, name + '.txt'), 'utf8')));
  for (const text of captions) {
    assert.match(text, /SAMPLE · Fictional scholarship examples/);
    assert.match(text, /https:\/\/grantbase\.example\//);
    assert.doesNotMatch(text, /https:\/\/grantbase\.ng\//);
  }

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ offline: true, viewport: { width: 360, height: 800 } });
    const remote = [];
    const origin = 'https://channel-preview.invalid';
    const galleries = { demo, review, ready };
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      const [, gallery, file] = /^\/(demo|review|ready)\/(index\.html|[a-z-]+\.png)$/.exec(url.pathname) ?? [];
      if (url.origin === origin && gallery && !url.search) {
        return route.fulfill({ path: join(galleries[gallery], file) });
      }
      remote.push(url.href);
      return route.abort();
    });
    await page.goto(origin + '/demo/index.html');
    assert.match(await page.locator('header').innerText(), /Fictional examples/);
    assert.deepEqual(await page.locator('article section p').allTextContents(), captions);
    assert.deepEqual(await page.locator('article img').evaluateAll(images => images.map(img => [
      img.getAttribute('src'), img.naturalWidth, img.naturalHeight, Boolean(img.alt),
    ])), cards.map(name => [name + '.png', 1080, 1350, true]));
    assert.deepEqual(await page.locator('article a[download]').evaluateAll(links => links.map(a => a.getAttribute('href'))),
      cards.map(name => name + '.png'));
    assert.equal(await page.locator('article button').count(), cards.length);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Mobile gallery overflows');
    assert.deepEqual(await page.evaluate(async names => Promise.all(names.map(async name => {
      const image = new Image();
      image.src = name + '.png';
      await image.decode();
      return [name, image.naturalWidth, image.naturalHeight];
    })), brands.map(([name]) => name)), brands);
    await page.goto(origin + '/review/index.html');
    assert.equal(await page.locator('article small').textContent(), 'Review ID ' + id);
    assert.equal(await page.locator('article p').textContent(), caption);
    assert.equal(await page.locator('article button, article a[download]').count(), 0);
    await page.clock.setFixedTime(new Date(due));
    await page.addInitScript(() => {
      Object.defineProperties(navigator, {
        canShare: { value: data => data.files.length === 1 },
        share: { value: async data => { window.shared = [data.text, data.files[0].type, data.files[0].size]; } },
      });
    });
    await page.goto(origin + '/ready/index.html');
    assert.equal(await page.locator('article p').textContent(), caption);
    assert.equal(await page.locator('article img').evaluate(img => img.naturalWidth), 1080);
    assert.equal(await page.evaluate(() => window.shared), undefined);
    await page.getByRole('button',{name:'Share card and caption'}).click();
    assert.deepEqual(await page.evaluate(() => window.shared), [caption, 'image/png', card.length]);
    await page.clock.setFixedTime(new Date(after));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    assert.match(await page.locator('.tools').textContent(), /Release window closed/);
    assert.equal(await page.locator('.tools button, .tools a').count(), 0);
    assert.deepEqual(remote, []);
  } finally {
    await browser.close();
  }
  console.log('Offline Channel CLI, review gates, PNG assets and 360 px gallery passed.');
} finally {
  await rm(cwd, { recursive: true, force: true });
}
