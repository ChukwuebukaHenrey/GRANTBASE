// Run after npm run test:db with TEST_DB=grantbase_browser_test and local PostgreSQL.
// Only the synthetic provider responses and local static host are substitutes.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium, expect } from '@playwright/test';
import { handle as handleWorker } from '../../apps/worker/src/index.ts';
import { onRequest as handleStagingRedirect } from '../../functions/go/[cycle].ts';
import { verifyDeploy } from '../../packages/catalogue/src/verify.ts';
import { automation } from '../../supabase/functions/automation/handler.ts';
import { nonce, sha } from '../../supabase/functions/automation/telegram.ts';

const exec = promisify(execFile);
const root = fileURLToPath(new URL('../../', import.meta.url));
const { PGHOST, TEST_DB } = process.env;
assert.match(PGHOST ?? '', /^(?:localhost|127\.0\.0\.1|\/[^\n]*)$/, 'Use a local PostgreSQL server');
assert.match(TEST_DB ?? '', /^grantbase_(?:browser_)?test$/, 'Initialise a test DB with npm run test:db');

const env = { ...process.env };
delete env.PGHOSTADDR;
delete env.PGSERVICE;
const pg = spawn('psql', ['-XqAt', '-v', 'ON_ERROR_STOP=1', '-d', TEST_DB], { cwd: root, env, stdio: ['pipe', 'pipe', 'inherit'] });
const pgExit = once(pg, 'exit');
const lines = createInterface({ input: pg.stdout })[Symbol.asyncIterator]();
async function query(statement) {
  pg.stdin.write(statement + '\n\\echo END_QUERY\n');
  let result = null;
  for (;;) {
    const { value, done } = await lines.next();
    assert.ok(!done, 'psql exited before the query completed');
    if (value === 'END_QUERY') return result;
    result = value;
  }
}
const literal = value => value == null ? 'null' :
  "'" + (typeof value === 'object' ? JSON.stringify(value) : String(value)).replaceAll("'", "''") + "'";
async function rpc(name, args) {
  assert.match(name, /^[a-z_]+$/);
  const params = Object.entries(args).map(([key, value]) => {
    assert.match(key, /^p_[a-z_]+$/);
    const input = key === 'p_links' ? 'array[' + value.map(literal).join(',') + ']::text[]' : literal(value);
    return key + '=>' + input;
  }).join(',');
  const call = `public.${name}(${params})`;
  const result = ['pending_versions', 'telegram_intake_sources'].includes(name)
    ? `select coalesce(jsonb_agg(to_jsonb(v)), '[]') from ${call} v`
    : `select jsonb_build_array(${call})->0`;
  return JSON.parse(await query(`set local role service_role; ${result}; reset role;`));
}

const admin = 12345;
const bot = 312345;
const config = { enabled: true, admin: String(admin), token: bot + ':' + nonce(), secret: nonce(), origin: 'https://grantbase.example.org' };
const ownerHash = sha(config.admin);
const source = 'https://studyfund.example.org/awards/scholarship';
const lead = 'https://education.example.org/listings/award';
const sibling = 'https://studyfund.example.org/awards/summer-internship-for-engineering-students-in-public-universities-2027';
const expired = 'https://studyfund.example.org/awards/expired';
const external = 'https://studyfund.example.org/unrelated/internship';
const portal = new URL('/admissions', source).href;
const refused = 'https://unregistered.example.org/other';
const title = 'Test Study Fund Scholarship';
const deadline = new Date(Date.now() + 45 * 86400_000).toISOString().slice(0, 10) + 'T23:30Z';
const fixture = (await readFile(new URL('./fixtures/intake/verified-scholarship.html', import.meta.url), 'utf8')).replace('{{deadline}}', deadline)
  .replace('Open to Nigerian students in all fields of study.', 'Nigerian students may apply. Subject area: Engineering.')
  .replace('No application fee.', '');
let changed = false;
let unavailable = false;
const terms = 'Automated collection of public listings is permitted. Commercial reuse of facts is allowed.';
const outbound = [];
const sourceReads = [];
const unexpected = [];
async function provider(url, options) {
  const destination = String(url);
  if ([lead,source].some(link => destination===new URL('/robots.txt',link).href))
    return new Response('User-agent: *\nDisallow: /private/');
  if ([lead,source].some(link => destination===new URL('/terms',link).href)) return new Response(terms);
  if ([lead,source,sibling,expired].includes(destination)) {
    sourceReads.push(destination);
    if(unavailable) return new Response(null,{status:503});
    const html=destination===lead ? '<p>Directory copy is never evidence.</p><a href="'+source+'">Official website</a>'
      : destination===expired ? fixture.replace(deadline,'2020-04-02T12:00Z')
      : destination===sibling ? fixture.replace(title,'Test Study Fund Internship').replace('Subject area:', 'Fields:')
        .replace('</main>','<p>The application fee is NGN 2,500.</p></main>')
      : changed ? fixture.replace('full tuition','partial tuition')+'<p>New restriction</p>' : fixture;
    return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } });
  }
  const method = destination.split('/').at(-1);
  if (destination === `https://api.telegram.org/bot${config.token}/${method}` &&
      ['sendMessage', 'answerCallbackQuery', 'editMessageReplyMarkup'].includes(method)) {
    outbound.push({ method, ...JSON.parse(options.body) });
    return Response.json({ ok: true, result: { message_id: 42 } });
  }
  unexpected.push(destination === refused ? 'unregistered source read' : 'unexpected provider');
  throw new Error('Unstubbed provider request');
}
const invoke = request => automation(request, config, rpc, provider);
const telegram = (body, secret = config.secret) => invoke(new Request(config.origin + '/automation/telegram', {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': secret },
  body: JSON.stringify(body),
}));
const inbox = () => outbound.filter(message => message.method === 'sendMessage');
const state = () => rpc('telegram_intake_status', { p_chat_hash: ownerHash });
// The entire rehearsal rolls back in one transaction. Keep simulated Telegram
// dates on PostgreSQL's stable transaction clock, even during slow site builds.
let sentAt;
const textMessage = (id, sender, text) => ({ update_id: id, message: {
  message_id: id, date: sentAt, from: { id: sender, is_bot: false },
  chat: { id: sender, type: 'private' }, text,
} });

async function drain() {
  for (let pass = 0; pass < 8; pass++) {
    const id = await query('select app.enqueue_telegram_intake();');
    if (!id) return;
    const job = JSON.parse(await query(`select to_jsonb(r) from test_intake_request r where id=${Number(id)};`));
    assert.equal(new URL(job.url).pathname, '/functions/v1/automation/intake');
    const tick = () => invoke(new Request(job.url, { method: 'POST', headers: job.headers }));
    const response = await tick();
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { processed: 1 });
    assert.equal((await tick()).status, 403, 'A scheduler ticket cannot be reused');
  }
  assert.fail('Intake should drain after processing the fixture links');
}

const workspace = await mkdtemp(join(tmpdir(), 'grantbase-intake-browser-'));
const site = join(workspace, 'apps/site');
const dist = join(site, 'dist');
let mutation;
const assets = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const server = createServer(async (request, response) => {
  const url = new URL(request.url, config.origin);
  const path = url.pathname;
  if (path === '/api/usage') { response.writeHead(204).end(); return; }
  if (path.startsWith('/go/')) {
    const result = await handleWorker(new Request(url, { method: request.method, headers: request.headers }),
      { SITE_ORIGIN: config.origin, IP_HASH_SECRET: 'offline-intake-test' }, {
        db: { rpc }, log: () => {},
        fetcher: async () => { throw new Error('The Worker must use the local RPC adapter'); },
      });
    response.writeHead(result.status, Object.fromEntries(result.headers)).end(await result.text());
    return;
  }
  const file = resolve(dist, '.' + path + (extname(path) ? '' : '.html'));
  if (!file.startsWith(dist + sep)) { response.writeHead(404).end(); return; }
  try {
    const content = await readFile(file);
    const type = extname(file);
    const body = mutation && type === '.html' ? content.toString().replaceAll(...mutation) : content;
    response.writeHead(200, { 'content-type': assets[type] ?? 'application/octet-stream' }).end(body);
  } catch (error) {
    response.writeHead(error.code === 'ENOENT' ? 404 : 500).end();
  }
});
let browser;
try {
  assert.equal(await query(`select to_regprocedure('t.ok(boolean,text)') is not null
    and to_regclass('cron.jobs') is not null
    and not exists(select from pg_extension where extname in ('pg_net','pg_cron'));`), 't', 'Supabase test shim required');
  assert.equal(await query('select count(*) from app.telegram_intake;'), '0', 'Run npm run test:db before this test');
  const scheduler = await readFile(join(root, 'db/staging-telegram-intake.sql'), 'utf8');
  await query(`begin;
    \\i db/staging-dispatch.sql
    ${scheduler.replace(/^(begin|commit);$/gm, '')}
    create temp table test_intake_request(id bigint generated always as identity, url text, headers jsonb);
    create or replace function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds int)
      returns bigint language sql as $$ insert into test_intake_request(url,headers) values($1,$2) returning id $$;
    delete from public.outbox where channel='build';
    update public.publication_version set build_status='superseded' where id in (select version_id from public.pending_versions());
    select app.bind_scholarship_admin(${literal(ownerHash)},'00000000-0000-0000-0000-0000000000a1');
  `);
  sentAt=Number(await query('select ceil(extract(epoch from now()))::bigint - 10;'));
  assert.equal(await query('select count(*) from app.intake_scope;'),'0');
  assert.equal(await query('select count(*) from public.telegram_intake_sources();'),'0');

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;

  assert.equal((await telegram(textMessage(1, admin, source), nonce())).status, 403);
  assert.equal(await (await telegram(textMessage(2, admin + 1, source))).text(), 'Ignored');
  assert.deepEqual(await state(), []);
  assert.deepEqual(sourceReads, []);
  const paste = textMessage(3, admin, `${lead}\n${refused}`);
  assert.equal((await telegram(paste)).status, 200);
  assert.equal((await telegram(paste)).status, 200);
  assert.equal(inbox().length, 1, 'A replay cannot duplicate the intake receipt');
  assert.match(inbox()[0].text, /Received 2 · 2 queued/);
  assert.deepEqual(sourceReads, [], 'Webhook acknowledges before fetching anything');
  await drain();
  assert.deepEqual((await state()).map(entry => entry.state), ['held','held']);
  assert.deepEqual(sourceReads, [], 'Neither unregistered URL was read');
  const click = async button => {
    assert.ok(button?.callback_data && Buffer.byteLength(button.callback_data)<=64);
    const choice = { callback_query: { id: 'fixture-approval', from: { id: admin, is_bot: false }, data: button.callback_data,
      message: { message_id: 42, chat: { id: admin, type: 'private' }, from: { id: bot, is_bot: true } } } };
    assert.equal((await telegram(choice)).status,200);
  };
  const buttons = msg => msg?.reply_markup?.inline_keyboard.flat() ?? [];
  const action = (msg,name) => {
    const button=buttons(msg).find(b=>name.test(b.text));
    assert.ok(button, JSON.stringify({expected:String(name),message:msg?.text,buttons:buttons(msg).map(b=>b.text)}));
    return button;
  };
  async function allow(url,role,publisher,update,folder=false) {
    const prompt=inbox().findLast(m=>m.text.includes('Review source')&&m.text.includes(url));
    const ref=prompt?.text.match(/Review source · ([a-f0-9]{8})/)?.[1];
    assert.ok(ref,JSON.stringify(inbox().map(m=>m.text)));
    const command='/source '+ref+' '+role+' '+new URL('/terms',url).href+' '+publisher;
    assert.equal((await telegram(textMessage(update,admin,command))).status,200);
    await drain();
    assert.ok(!sourceReads.includes(url),'Rights review cannot read the listing');
    const button=action(inbox().at(-1),folder?/Allow this folder/:/Allow this page/);
    await click(button);
    await click(button);
    await drain();
  }
  await allow(lead,'lead','Education Directory',4);
  assert.deepEqual(sourceReads,[lead]);
  await allow(source,'official','Test Study Fund',5,true);
  const partial=inbox().at(-1);
  assert.match(partial.text,/Partial draft/);
  assert.ok(!buttons(partial).some(b=>b.text==='Approve'));
  await click(action(partial,/Confirm fields · Engineering/));
  await drain();
  assert.equal((await state())[0].state,'pending',JSON.stringify(inbox().at(-1)));
  const card=inbox().at(-1);
  const approve=action(card,/^Approve$/);
  assert.match(card.text,/Fee · Unknown/);
  assert.match(card.text,/academic transcript and CV|academic transcript, CV/);
  assert.doesNotMatch(card.text,/Directory copy|Free to apply/);
  const published=()=>query(`select count(*) from public.v_public_cycle where doc->>'official_url'=${literal(source)};`);
  assert.equal(await published(),'0');
  await click({...approve,callback_data:'a'+approve.callback_data.slice(1)});
  assert.equal(await published(),'0','A legacy approval cannot confirm a scoped draft');
  unavailable=true;
  await click(approve);
  assert.equal((await state())[0].state,'pending','A temporary failure must leave the card retryable');
  assert.match(inbox().at(-1).text,/tap Approve again later/);
  unavailable=false;
  changed=true;
  await click(approve);
  assert.equal(await published(),'0','A changed source cannot be published');
  assert.equal((await state())[0].state,'stale');
  changed=false;
  await click(approve);
  assert.equal(await published(),'0','Restoring the old HTML must not reactivate a stale card');
  await telegram(textMessage(6,admin,lead));
  await drain();
  const freshPartial=inbox().findLast(m=>m.text.includes('Partial draft'));
  assert.notEqual(freshPartial,partial,'Pasting the same link must work after a stale decision');
  await click(action(freshPartial,/Confirm fields · Engineering/));
  await drain();
  const freshApprove=action(inbox().findLast(m=>m.text.includes('Ready for approval')),/^Approve$/);
  assert.notEqual(freshApprove.callback_data,approve.callback_data);
  await click(freshApprove);
  await click(freshApprove);
  assert.equal(await published(),'1');
  const [waiting] = await state();
  assert.equal(waiting.state, 'building');
  assert.ok(!('path' in waiting));
  assert.equal(inbox().some(message => message.text.includes('Verified live')), false);
  const row = JSON.parse(await query(`select jsonb_build_object('doc',doc,'snapshot_hash',snapshot_hash)
    from public.v_public_cycle where doc->>'official_url'=${literal(source)};`));
  assert.equal(row.doc.programme_name, title);
  assert.equal(row.doc.fee_required, false);
  assert.match(row.doc.fee_note,/unconfirmed/i);
  assert.deepEqual(row.doc.disciplines,['engineering']);
  assert.match(row.doc.eligibility_summary,/Engineering/);
  assert.equal(row.doc.apply_url, portal);
  assert.equal(new Date(row.doc.deadline_at).toISOString(), new Date(deadline).toISOString());
  assert.equal(row.doc.application_guide.steps.length, 3);
  assert.ok(row.doc.source_lines.route > 0 && row.doc.source_lines.documents > 0);
  assert.deepEqual(row.doc.evidence, [], 'Do not republish private source excerpts');
  assert.ok(inbox().some(m=>m.text.includes('Reading ')));
  assert.ok(inbox().some(m=>m.text.includes('Drafted · Checks passed')));
  const version = row.doc.version_id;
  const path = `/p/${row.doc.programme_slug}/${row.doc.cycle_id}`;
  assert.equal(await query(`select count(*) from public.publication_version where cycle_id=${literal(row.doc.cycle_id)};`), '1');
  assert.equal(await query(`select count(*) from public.outbox where channel='build' and payload->>'reason'=${literal('publish ' + row.doc.cycle_id)};`), '1');

  const verify = async () => {
    const results = await verifyDeploy(rpc, async slug => {
      const response = await fetch(`${origin}/p/${slug}`, { redirect: 'error', signal: AbortSignal.timeout(4000) });
      return response.ok ? response.text() : null;
    }, {
      timeoutMs: 0,
      loadApproved: async id => JSON.parse(await query(`select snapshot from public.publication_version where id=${Number(id)};`)),
    });
    assert.equal(results.length, 1);
    assert.equal(results[0].version, version);
    return results[0].outcome;
  };
  assert.match(await verify(), /^not live/);
  assert.ok(!(await state())[0].path, 'No URL for a publication that has no served page');

  await mkdir(dirname(site), { recursive: true });
  const originalSite = join(root, 'apps/site');
  await cp(originalSite, site, { recursive: true, filter: path =>
    !['node_modules', 'dist', '.astro'].includes(path.split(sep).at(-1)) && path !== join(originalSite, 'src/data'),
  });
  for (const dependency of ['docs', 'emails', 'node_modules', 'packages', 'scripts']) {
    await symlink(join(root, dependency), join(workspace, dependency), 'dir');
  }
  if (await stat(join(originalSite, 'node_modules')).then(() => true, () => false)) {
    await symlink(join(originalSite, 'node_modules'), join(site, 'node_modules'), 'dir');
  }
  await mkdir(join(site, 'src/data'), { recursive: true });
  await writeFile(join(site, 'src/data/catalogue.json'), JSON.stringify([row]));
  await exec('npm', ['run', 'build'], { cwd: site, env: { ...env, SITE_ORIGIN: 'https://grantbase-staging.pages.dev',
    ASTRO_TELEMETRY_DISABLED: '1', XDG_CONFIG_HOME: join(workspace, 'config'),
    PUBLIC_SUPABASE_URL: 'https://fixture-test.supabase.co', PUBLIC_SUPABASE_ANON_KEY: 'fixture-anon-key',
    PUBLIC_TURNSTILE_SITE_KEY: '', PAID_PLACEMENTS_ENABLED: 'false' } });

  for (const original of [title, row.doc.application_guide.route, row.doc.application_guide.watchOut,
    row.doc.application_guide.summary, row.doc.application_guide.steps[0].text, row.doc.application_guide.steps[0].source]) {
    mutation = [original, 'Unapproved change'];
    assert.equal(await verify(), 'mismatch', original);
    assert.equal((await state())[0].state, 'mismatch');
    assert.ok(!(await state())[0].path);
    await drain();
    assert.equal(inbox().some(message => message.text.includes('Verified live')), false);
  }
  mutation = undefined;

  assert.equal(await verify(), 'live');
  await drain();
  const live = inbox().filter(message => message.text.includes('Verified live'));
  assert.equal(live.length, 1);
  assert.equal((await state())[0].seconds,10);
  assert.match(live[0].text, /10 seconds from paste/);
  assert.ok(live[0].text.endsWith(config.origin + path));
  assert.equal((await state())[0].path, path);
  assert.ok(inbox().every(message => String(message.chat_id) === config.admin));
  assert.deepEqual(unexpected, []);

  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true });
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  assert.equal((await page.goto(origin + path))?.status(), 200);
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page.locator('.cutoff')).toContainText('00:30 WAT');
  const guide = page.getByRole('region', { name: 'How to apply' });
  await expect(guide).toContainText('Direct application');
  await expect(guide.getByRole('listitem')).toHaveCount(3);
  await expect(guide.getByRole('listitem').first()).toContainText('academic transcript');
  await expect(guide.getByRole('listitem').first()).toContainText('CV');
  const citations = guide.getByRole('link', { name: /Official page · line/ });
  await expect(citations).toHaveCount(3);
  for (const citation of await citations.all()) {
    await expect(citation).toHaveAttribute('href', source);
  }
  await expect(page.getByText('Free to apply',{exact:true})).toHaveCount(0);
  await expect(page.locator('.decision-cost')).toContainText('unconfirmed');
  const apply = page.getByRole('link', { name: 'Apply on the official site' });
  const goPath = `/go/${row.doc.cycle_id}?s=web`;
  await expect(apply).toHaveAttribute('href', goPath);
  const check = guide.getByRole('checkbox', { name: 'Mark step 1 done' });
  await check.check();
  await expect(guide.getByRole('status')).toHaveText('1 of 3 steps checked');
  await page.reload();
  await expect(check).toBeChecked();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  const desktop = await browser.newPage({viewport:{width:1320,height:860}});
  await desktop.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  assert.equal((await desktop.goto(origin+path))?.status(),200);
  await expect(desktop.locator('.eligibility-summary')).toContainText('Engineering');
  await desktop.locator('[data-step="2"]').check();
  await desktop.reload();
  await expect(desktop.locator('[data-step="2"]')).toBeChecked();
  assert.equal(await desktop.evaluate(()=>document.documentElement.scrollWidth),1320);
  await desktop.close();
  // Request the rendered action without following its external redirect.
  const redirect = await page.request.get(new URL(await apply.getAttribute('href'), page.url()).href, { maxRedirects: 0 });
  assert.equal(redirect.status(), 302);
  assert.equal(redirect.headers().location, portal);

  const realFetch = globalThis.fetch;
  const project = 'https://gucafmihsysrqftdeico.supabase.co';
  try {
    globalThis.fetch = async (url, request) => {
      assert.equal(url, project + '/rest/v1/rpc/staging_destination');
      assert.equal(request.method, 'POST');
      assert.deepEqual(JSON.parse(request.body), { p_cycle: row.doc.cycle_id });
      const target = JSON.parse(await query(`set local role anon;
        select jsonb_build_array(public.staging_destination(${literal(row.doc.cycle_id)}))->0; reset role;`));
      return Response.json(target);
    };
    const staging = await handleStagingRedirect({
      request: new Request('https://grantbase-staging.pages.dev' + goPath),
      params: { cycle: row.doc.cycle_id },
      env: { PUBLIC_SUPABASE_URL: project, PUBLIC_SUPABASE_ANON_KEY: 'offline-test-key' },
    });
    assert.equal(staging.status, 302);
    assert.equal(staging.headers.get('location'), portal);
  } finally {
    globalThis.fetch = realFetch;
  }

  const before=sourceReads.length;
  await telegram(textMessage(7,admin,[sibling,external,source].join(' ')));
  await drain();
  assert.deepEqual(sourceReads.slice(before),[sibling],'Only the approved folder is reusable');
  assert.deepEqual((await state()).slice(0,3).map(x=>x.state),['pending','held','duplicate']);
  const paidCard=inbox().findLast(m=>m.text.includes('Test Study Fund Internship'));
  assert.match(paidCard.text,/Fee · Required · NGN 2500/);
  assert.doesNotMatch(paidCard.text,/Free to apply/);
  const siblingButton=action(paidCard,/^Approve$/);
  await telegram(textMessage(8,admin,expired));
  await drain();
  assert.equal((await state())[0].state,'held');
  assert.match(inbox().at(-1).text,/deadline has passed/);
  assert.equal(buttons(inbox().at(-1)).length,0);
  const revoke=inbox().findLast(m=>m.text.includes('/revoke ')&&m.text.includes(sibling)).text.split('\n').at(-1);
  await telegram(textMessage(9,admin,revoke));
  await click(siblingButton);
  assert.equal(await query(`select count(*) from public.v_public_cycle where doc->>'official_url'=${literal(sibling)};`),'0');
  assert.deepEqual(unexpected,[]);
  console.log('PASS: unseen directory and official URL, chat-only source decisions, line correction, unknown fee, approval, verified release, 320px and 1320px checklists, both redirects, scoped reuse, revocation and dedupe');
} finally {
  if (pg.exitCode === null) pg.stdin.end('rollback;\n\\q\n');
  await pgExit;
  await browser?.close();
  if (server.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  await rm(workspace, { recursive: true, force: true });
}
