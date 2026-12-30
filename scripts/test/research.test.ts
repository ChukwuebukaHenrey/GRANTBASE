import { test } from 'node:test';
import assert from 'node:assert/strict';
import { automation } from '../../supabase/functions/automation/handler.ts';
import { monthlyMicros } from '../../supabase/functions/automation/research.ts';
import { sha, type Rpc } from '../../supabase/functions/automation/telegram.ts';

const base = { enabled: false, token: '', secret: '', admin: '', origin: '' };
const path = 'https://fixture.invalid/functions/v1/automation/research';
const key = 'e'.repeat(64);
const request = (token = key) => new Request(path, { method: 'POST', headers: { Authorization: 'Bearer ' + token } });
const offline = async () => { throw Error('No provider should be called'); };

test('only an explicit budget up to $2 allows paid reasoning', () => {
  for (const v of ['', '0', '1e0', '2.000001', '.05', '-1', '1.0000001', ' 1', '3', '2 USD', 'Infinity']) {
    assert.equal(monthlyMicros(v), 0, v);
  }
  assert.equal(monthlyMicros('2.00'), 2_000_000);
  assert.equal(monthlyMicros('0.003200'), 3200);
  assert.equal(monthlyMicros('0.000001'), 1);
});

test('research is staging-only, POST-only, scoped and authenticated independently of Telegram', async () => {
  const calls: unknown[] = [];
  const rpc: Rpc = async (name,args) => { calls.push([name,args]); return false; };
  const cfg = { ...base, research: () => '' };
  assert.equal((await automation(request(),base,rpc,offline)).status,404);
  assert.equal((await automation(new Request(path),cfg,rpc,offline)).status,405);
  assert.equal((await automation(request('invalid'),cfg,rpc,offline)).status,403);
  assert.equal((await automation(request(),cfg,rpc,offline)).status,403);
  assert.deepEqual(calls,[['consume_dispatch_ticket',{p_digest:'research:' + sha(key)}]]);
});

test('expired claim, no usable keys and unconfirmed completion cannot report a successful search', async () => {
  for (const mode of ['taken','disabled','lost receipt'] as const) {
    const lease = crypto.randomUUID();
    const events: string[] = [];
    const vars: Record<string,string> = {
      DEEPSEEK_API_KEY: 'unused', TAVILY_API_KEY: 'test', TAVILY_FREE_TIER_ENABLED: mode === 'disabled' ? '' : 'true',
      AI_MONTHLY_BUDGET_USD: mode === 'disabled' ? '0' : '1',
    };
    const rpc: Rpc = async (name,args) => {
      events.push(name);
      if (name === 'consume_dispatch_ticket') return true;
      if (name === 'take_research_run') return mode === 'taken' ? null : lease;
      if (name === 'reserve_research') return args.p_provider === 'tavily';
      if (name === 'finish_research_run') {
        events.push(String(args.p_provider));
        return mode !== 'lost receipt';
      }
      return false;
    };
    const result = await automation(request(),{ ...base,research:key=>vars[key]??'' },rpc,async () => {
      events.push('search'); return Response.json({results:[]});
    });
    assert.equal(result.status,mode === 'taken' ? 200 : 503);
    const start = ['consume_dispatch_ticket','take_research_run'];
    if (mode === 'taken') {
      assert.deepEqual(await result.json(), {processed:0});
      assert.deepEqual(events,start);
    } else if (mode === 'disabled') assert.deepEqual(events,[...start,'finish_research_run','null']);
    else assert.deepEqual(events,[...start,'reserve_research','search','finish_research_run','search']);
  }
});

test('scheduled research stores quoted leads without spending on a model', async t => {
  t.mock.method(Date, 'now', () => Date.parse('1970-01-01T06:00:00Z'));
  const lease = crypto.randomUUID();
  const vars: Record<string,string> = {
    TAVILY_API_KEY: 'test', TAVILY_FREE_TIER_ENABLED: 'true', DEEPSEEK_API_KEY: 'unused', AI_MONTHLY_BUDGET_USD: '0',
  };
  const writes: unknown[] = [];
  const rpc: Rpc = async (name,args) => {
    if (name === 'consume_dispatch_ticket') return true;
    if (name === 'take_research_run') return lease;
    writes.push([name,args]);
    return true;
  };
  const lead = { title: 'Test Scholarship', url: 'https://www.ng.emb-japan.go.jp/itpr_en/edu.html',
    evidence: 'The scholarship is open to Nigerian applicants.' };
  const response = await automation(request(),{ ...base,research:name=>vars[name]??'' },rpc,async (endpoint, init) => {
    assert.equal(endpoint, 'https://api.tavily.com/search');
    assert.match(JSON.parse(String(init?.body)).query, /^scholarship /);
    return Response.json({ results: [{ url: lead.url, title: lead.title, content: lead.evidence }] });
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { processed: 1, provider: 'search', leads: 1 });
  assert.deepEqual(writes, [
    ['reserve_research', { p_lease: lease, p_provider: 'tavily', p_units: 1, p_budget_micros: 0 }],
    ['finish_research_run', { p_lease: lease, p_provider: 'search', p_leads: [lead] }],
  ]);
});
