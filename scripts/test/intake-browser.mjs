import {testCompose} from './compose-browser.mjs';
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
import { catalogueReport } from '../catalogue-report.ts';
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
    const input = ['p_links', 'p_urls'].includes(key) ? 'array[' + value.map(literal).join(',') + ']::text[]' : literal(value);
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
const nlngLead = 'https://nlngscholarships.smapply.io/prog/ugss/';
const searchRequests = [];
const suggested = 'https://www.nlng.com/fixture/ugss';
const unsupported = 'https://researchfund.smapply.io/prog/fellowship/';
const alternative = 'https://researchfund.example.org/awards/notice';
const title = 'Test Study Fund Scholarship';
const alternativePublisher = 'Test Research Fund';
const alternativeTitle = alternativePublisher + ' Fellowship';
const deadline = new Date(Date.now() + 45 * 86400_000).toISOString().slice(0, 10) + 'T23:30Z';
const fixture = (await readFile(new URL('./fixtures/intake/verified-scholarship.html', import.meta.url), 'utf8')).replace('{{deadline}}', deadline)
  .replace('Open to Nigerian students in all fields of study.', 'Nigerian students may apply. Subject area: Engineering.')
  .replace('No application fee.', '');
const discovered = 'https://discoveryfund.example.org/notices/winter';
const later = 'https://discoveryfund.example.org/notices/summer';
const researchPublisher = 'Test Discovery Fund';
const researchPage = name => fixture.replace(title, researchPublisher + ' ' + name)
  .replace('Organiser: Test Study Fund', 'Organiser: ' + researchPublisher).replace('Subject area:', 'Fields:');
const alternativeFixture = fixture.replace('href="/admissions"', 'href="'+unsupported+'"').replace(title, alternativeTitle).replace('Organiser: Test Study Fund', 'Organiser: ' + alternativePublisher)
  .replace('Subject area:', 'Fields:').replace('</main>', '<p>No application fee.</p></main>');
let changed = false;
let unavailable = false;
const terms = 'Automated collection of public listings is permitted. Commercial reuse of facts is allowed.';
const outbound = [];
const sourceReads = [];
const unexpected = [];
async function provider(url, options) {
  const destination = String(url);
  if (destination === 'https://api.tavily.com/search') {
    searchRequests.push(JSON.parse(options.body));
    return Response.json({results:[
      {url:'https://offdomain.example.org/award'}, {url:suggested,content:'Never show or ingest search snippets.'},
      {url:suggested+'/'},
    ]});
  }
  if (new URL(destination).hostname.endsWith('.smapply.io')) {
    unexpected.push('unsupported host was fetched, including a possible policy check');
    throw new Error('The unsupported host must not be fetched');
  }
  if ([lead,source,alternative,discovered].some(link => destination===new URL('/robots.txt',link).href))
    return new Response('User-agent: *\nDisallow: /private/');
  if ([lead,source,alternative,discovered].some(link => destination===new URL('/terms',link).href)) return new Response(terms);
  if ([lead,source,sibling,expired,alternative,discovered,later].includes(destination)) {
    sourceReads.push(destination);
    if(unavailable) return new Response(null,{status:503});
    const html=destination===lead ? '<p>Directory copy is never evidence.</p><a href="'+source+'">Official website</a>'
      : destination===expired ? fixture.replace(deadline,'2020-04-02T12:00Z')
      : destination===sibling ? fixture.replace(title,'Test Study Fund Internship').replace('Subject area:', 'Fields:')
        .replace('</main>','<p>The application fee is NGN 2,500.</p></main>')
      : destination===alternative ? alternativeFixture
      : destination===discovered ? researchPage('Fellowship')
      : destination===later ? researchPage('Grant')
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
  const spans=(message,type)=>message.entities?.filter(e=>e.type===type)
    .map(e=>message.text.slice(e.offset,e.offset+e.length))??[];
  const linksTo=(message,url)=>message.entities?.some(e=>e.type==='text_link'&&e.url===url);
  async function allow(url,role,publisher,update,folder=false) {
    const prompt=inbox().findLast(m=>linksTo(m,url)&&m.text.includes('/source '));
    const ref=prompt?.text.match(/\/source ([a-f0-9]{8}) official POLICY_URL NAME/)?.[1];
    assert.ok(prompt && spans(prompt,'code').includes('/source '+ref+' official POLICY_URL NAME'));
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
      staging: true, timeoutMs: 0,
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
  const report = catalogueReport([row],1,new Date().toISOString());
  await writeFile(join(site, 'public/catalogue-meta.json'), JSON.stringify(report));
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
  await testCompose(browser);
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

  const alternativeReads = sourceReads.length;
  const alternativePublications = () => query(`select count(*) from public.v_public_cycle
    where doc->>'official_url' in (${literal(unsupported)},${literal(alternative)});`);
  const heldPaste = textMessage(10, admin, unsupported);
  assert.equal((await telegram(heldPaste)).status, 200);
  await drain();
  const held = inbox().at(-1);
  const alternativeRef = held.text.match(/\/notice ([a-f0-9]{8})/)?.[1];
  assert.ok(alternativeRef, held.text);
  assert.deepEqual(buttons(held), []);
  assert.equal((await state())[0].state, 'held');
  assert.equal((await state())[0].ref, alternativeRef);
  const heldMessageCount = inbox().length;
  assert.equal((await telegram(heldPaste)).status, 200);
  await drain();
  assert.equal(inbox().length, heldMessageCount, 'Replaying the paste cannot duplicate the alternative notice');
  assert.equal(sourceReads.length, alternativeReads);
  assert.equal(await alternativePublications(), '0');
  assert.deepEqual(unexpected, []);

  const manualTitle = alternativeTitle;
  const facts = '/facts ' + alternativeRef + ' ' + [
    manualTitle, 'Nigerian students', 'Full tuition', 'No fee', deadline, 'Submit an application form',
  ].join(' | ');
  assert.equal((await telegram(textMessage(11, admin, facts))).status, 200);
  await drain();
  const factsPreview = inbox().at(-1);
  assert.match(factsPreview.text, /Unverified/i);
  assert.ok(factsPreview.text.includes(manualTitle));
  assert.deepEqual(buttons(factsPreview), []);
  assert.equal((await state())[0].state, 'held');
  assert.equal(await query(`select count(*) from app.scholarship_candidate
    where candidate->>'original_url'=${literal(unsupported)} or candidate->>'title'=${literal(manualTitle)};`), '0');
  assert.equal(await alternativePublications(), '0');
  assert.equal(sourceReads.length, alternativeReads);

  const notice = textMessage(12, admin, '/notice ' + alternativeRef + ' ' + alternative);
  assert.equal((await telegram(notice)).status, 200);
  await drain();
  assert.ok(spans(inbox().at(-1),'code').includes('/source '+alternativeRef+' official POLICY_URL NAME'));
  assert.ok(linksTo(inbox().at(-1),alternative));
  const replay = textMessage(12, admin, '/notice ' + alternativeRef + ' https://anotherfund.example.org/notice');
  assert.equal((await telegram(replay)).status, 200);
  await drain();
  assert.equal(await query(`select target from app.intake_work where left(id::text,8)=${literal(alternativeRef)};`), alternative);
  assert.equal(await query(`select count(*) from app.telegram_intake where link=${literal(unsupported)} or update_id=12;`), '1');
  assert.equal(sourceReads.length, alternativeReads, 'Retargeting requires separate permission before reading a notice');
  assert.equal(await alternativePublications(), '0');

  await allow(alternative, 'official', alternativePublisher, 13);
  const alternativeCard = inbox().at(-1);
  assert.match(alternativeCard.text, /Ready for approval/);
  assert.ok(alternativeCard.text.includes(alternativeTitle));
  assert.match(alternativeCard.text, /Original lead/);
  assert.ok(alternativeCard.text.includes(unsupported));
  assert.match(alternativeCard.text,/Open the organiser’s notice and follow its admissions portal link/);
  assert.equal(buttons(alternativeCard).find(b => b.text === 'Official source')?.url, alternative);
  assert.equal((await state())[0].state, 'pending');
  assert.equal((await state())[0].ref, alternativeRef);
  assert.deepEqual(sourceReads.slice(alternativeReads), [alternative]);
  assert.equal(await alternativePublications(), '0');
  const alternativeApprove = action(alternativeCard, /^Approve$/);
  await click(alternativeApprove);
  await click(alternativeApprove);
  assert.equal(await alternativePublications(), '1');
  assert.deepEqual(sourceReads.slice(alternativeReads), [alternative, alternative], 'Approval rechecks the official notice');
  assert.equal((await state())[0].state, 'building');
  const provenance = JSON.parse(await query(`select jsonb_build_object(
    'originalUrl',c.candidate->>'original_url','officialUrl',p.doc->>'official_url',
    'title',p.doc->>'programme_name','versions',(select count(*) from public.publication_version where cycle_id=p.cycle_id))
    from app.telegram_intake i join app.scholarship_candidate c on c.id=i.candidate_id
    join public.v_public_cycle p on p.cycle_id=c.cycle_id where left(i.id::text,8)=${literal(alternativeRef)};`));
  assert.equal(await query("select count(*) from public.v_public_cycle where doc::text like '%smapply.io%';"),'0',
    'The application portal is private provenance, never a public evidence or redirect URL');
  assert.deepEqual(provenance, { originalUrl: unsupported, officialUrl: alternative, title: alternativeTitle, versions: 1 });
  // The real portal address is only a routing input. No real notice, search
  // provider or application portal is contacted by this test.
  const searchConfig = {INTAKE_SEARCH_ENABLED:'true',TAVILY_FREE_TIER_ENABLED:'true',TAVILY_API_KEY:nonce()};
  config.research = key => searchConfig[key] ?? '';
  const beforeSearch = sourceReads.length;
  assert.equal((await telegram(textMessage(14,admin,nlngLead))).status,200);
  await drain();
  assert.equal(searchRequests.length,1);
  assert.match(searchRequests[0].query,/Undergraduate Scholarship/);
  assert.deepEqual(searchRequests[0].include_domains,['www.nlng.com','nlng.com']);
  assert.doesNotMatch(JSON.stringify(searchRequests),/smapply|https:|12345|chat_hash/);
  const options=inbox().at(-1);
  assert.match(options.text,/NLNG undergraduate scholarship/);
  assert.ok(options.text.includes(suggested));
  assert.doesNotMatch(options.text,/offdomain|Never show/);
  assert.equal(buttons(options).length,2);
  const enquiry=new URL(buttons(options).find(b=>b.text==='Open email draft').url);
  assert.equal(enquiry.href,'https://grantbase-compose-staging.chukwuebukahlove.workers.dev/#nlng');
  assert.doesNotMatch(decodeURIComponent(enquiry.href),/smapply|\/notice|chat_hash/);
  assert.ok(linksTo(options,'https://www.nlng.com/contact-us'));
  const selection=action(options,/Review notice 1/);
  await click(selection);
  await click(selection);
  await drain();
  const prompt=inbox().at(-1);
  assert.match(prompt.text,/Check the publisher/);
  assert.ok(linksTo(prompt,suggested));
  const ref=prompt.text.match(/\/source ([a-f0-9]{8})/)[1];
  assert.equal((await telegram(textMessage(15,admin,'/find '+ref+' www.nlng.com NLNG scholarship'))).status,200);
  await drain();
  assert.equal(searchRequests.length,2);
  assert.equal(searchRequests[1].query,'NLNG scholarship');
  assert.equal((await state())[0].state,'held');
  assert.equal(sourceReads.length,beforeSearch);
  assert.equal(await query('select count(*) from app.scholarship_candidate where candidate->>\'original_url\'='+literal(nlngLead)+';'),'0');
  assert.deepEqual(unexpected,[]);
  // Exercise the scheduled handoff with real SQL and the production Edge router.
  // No Telegram paste, network access, pre-registered URLs or real decisions.
  await query(`create table cron.job(jobid bigint primary key,jobname text,active boolean);
    alter table cron.job_run_details add column jobid bigint, add column status text;
    create table app.operation_incident(id bigint primary key,title text,resolved_at timestamptz);
    \\i db/staging-research.sql
    \\i db/staging-automation.sql
    \\i db/staging-research-intake.sql
    select app.set_research_intake(true);
    insert into app.research_run(day,provider) values(app.research_now()::date,'search');`);
  const researchRun=async link=>{
    const batch=[{url:link,title:'Unverified lead title',evidence:'Search text must never become listing facts.'}];
    return query(`select app.store_research_leads(app.research_now()::date,${literal(batch)});
      select app.run_research_intake();`);
  };
  assert.equal(await researchRun(discovered),'1');
  await drain();
  const sourcePrompt=inbox().at(-1);
  assert.match(sourcePrompt.text,/Permission needed/);
  assert.ok(linksTo(sourcePrompt,discovered));
  const ticket=sourcePrompt.text.match(/Reference · ([a-f0-9]{8})/)[1];
  assert.deepEqual(buttons(sourcePrompt).map(b=>b.text),['Draft request','Check terms']);
  const preview=action(sourcePrompt,/^Draft request$/);
  await click(preview);
  const draft=inbox().at(-1);
  assert.match(draft.text,/Permission draft · not sent/);
  assert.ok(spans(draft,'pre')[0].includes(discovered));
  assert.ok(!spans(draft,'pre')[0].includes('/requested'));
  assert.ok(spans(draft,'code').includes('/requested '+ticket));
  await click(action(sourcePrompt,/^Check terms$/));
  assert.ok(spans(inbox().at(-1),'code').includes('/source '+ticket+' official POLICY_URL NAME'));
  assert.equal(await query(`select state from app.research_permissions where ref=${literal(ticket)};`),'pending');
  assert.equal(sourceReads.includes(discovered),false);
  await telegram(textMessage(16,admin,'/permissions'));
  assert.ok(inbox().at(-1).text.includes('/draft '+ticket));
  await telegram(textMessage(17,admin,'/draft '+ticket));
  assert.match(inbox().at(-1).text,/Permission draft · not sent/);
  await telegram(textMessage(18,admin,'/requested '+ticket));
  assert.match(inbox().at(-1).text,/No access granted/);
  assert.equal(await researchRun(discovered),'0');
  assert.equal(sourceReads.includes(discovered),false);
  await allow(discovered,'official',researchPublisher,19,true);
  assert.ok(inbox().some(m=>m.text.includes('scheduled discovery') && m.text.includes(discovered)));
  const discoveredCard=inbox().at(-1);
  await click(preview);
  assert.match(inbox().at(-1).text,/no longer available/);
  assert.ok(!inbox().at(-1).text.includes(discovered));
  assert.match(discoveredCard.text,/Research · Drafted · Checks passed/);
  assert.match(discoveredCard.text,/Category · fellowship/);
  assert.doesNotMatch(discoveredCard.text,/Unverified lead|Search text/);
  const publication=async url=>query(`select doc->>'type' from public.v_public_cycle where doc->>'official_url'=${literal(url)};`);
  assert.equal(await publication(discovered),null);
  const decision=action(discoveredCard,/^Approve$/);
  await click(decision);
  await click(decision);
  assert.equal(await publication(discovered),'fellowship');
  assert.equal(await query(`select count(*) from app.telegram_intake i join public.outbox b on i.build_id=b.id
    where i.link=${literal(discovered)} and i.version_id is not null and b.channel='build';`),'1');
  assert.equal(await researchRun(later),'1');
  await drain();
  const laterCard=inbox().at(-1);
  assert.match(laterCard.text,/Category · grant/);
  assert.ok(buttons(laterCard).some(b=>b.text==='Approve'));
  assert.deepEqual(sourceReads.filter(u=>[discovered,later].includes(u)),[discovered,discovered,later]);
  assert.equal(await publication(later),null);
  await click(action(laterCard,/^Reject$/));
  await click(action(outbound.findLast(m=>m.method==='editMessageReplyMarkup'),/^Ineligible$/));
  await drain();
  assert.equal(await researchRun(later),'0');
  assert.equal(await publication(later),null);
  assert.equal(await query(`select status from app.scholarship_candidate where candidate->>'url'=${literal(later)};`),'rejected');
  await telegram(textMessage(20,admin,'/pipeline'));
  assert.match(inbox().at(-1).text,/running[\s\S]+2\/10 queued/);
  assert.deepEqual(unexpected,[]);
  console.log('PASS: scheduled discovery → permission draft → folder rights → verified card → one approval and build, second card rejected and suppressed');
  console.log('PASS: unseen directory and official URL, chat-only source decisions, line correction, unknown fee, approval, verified release, 320px and 1320px checklists, both redirects, scoped reuse, revocation, dedupe, and alternative-source approval with original lead provenance');
} finally {
  if (pg.exitCode === null) pg.stdin.end('rollback;\n\\q\n');
  await pgExit;
  await browser?.close();
  if (server.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  await rm(workspace, { recursive: true, force: true });
}
