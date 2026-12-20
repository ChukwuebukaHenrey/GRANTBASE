/** Fixed, public, editorial-only sources. The scheduler can request a key, never a URL. */
export const sources = {
  cncf: {
    id: '6286300e-8512-4ba2-991c-f4e655127001',
    url: 'https://api.github.com/repos/cncf/mentoring/contents/programs/lfx-mentorship/automation/terms?ref=main',
    name: 'CNCF LFX Mentorship',
    credit: 'https://github.com/cncf/mentoring',
    review: 'Planning schedule. Verify the mentee window, Nigerian eligibility, time commitment and stipend with the Linux Foundation.',
  },
  microsoft: {
    id: '6286300e-8512-4ba2-991c-f4e655127002',
    url: 'https://api.github.com/search/repositories?q=org%3Amicrosoft%20topic%3Amicrosoft-for-beginners%20archived%3Afalse&per_page=30',
    name: 'Microsoft for Beginners',
    credit: 'https://github.com/microsoft',
    review: 'Online curriculum. Check access in Nigeria, equipment and any paid services. No enrolment deadline or certificate is confirmed.',
  },
  skills: {
    id: '6286300e-8512-4ba2-991c-f4e655127003',
    url: 'https://api.github.com/repos/skills/introduction-to-github',
    name: 'GitHub Skills',
    credit: 'https://github.com/skills',
    review: 'Online exercise. Check Nigerian access, account requirements, public repository visibility and any Actions charges.',
  },
} as const;

export type SourceKey = keyof typeof sources;
export type OpportunityLead = {
  external_id: string;
  url: string;
  title: string;
  opens_at?: string;
  closes_at?: string;
};
type JsonObject = Record<string, unknown>;
type Batch = { result: 'ok' | 'unreachable' | 'denied' | 'invalid_feed'; leads: OpportunityLead[] };

function check(value: unknown): asserts value {
  if (!value) throw new Error('invalid_feed');
}

function object(value: unknown): JsonObject {
  check(value && typeof value === 'object' && !Array.isArray(value));
  return value as JsonObject;
}

function utc(value: unknown): number {
  check(typeof value === 'string' && /^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value));
  const stamp = Date.parse(value);
  check(Number.isFinite(stamp) && new Date(stamp).toISOString() === value.replace('Z', '.000Z'));
  return stamp;
}

// Only open, active, official starter curricula. Never use a repository description,
// homepage, fork, template project or arbitrary user-supplied application URL.
function course(item: unknown, skills: boolean, now: number): OpportunityLead | null {
  const repo = object(item);
  const owner = object(repo.owner);
  const org = skills ? 'skills' : 'microsoft';
  check(owner.login === org && owner.id === (skills ? 103777734 : 6154722) && owner.type === 'Organization');
  check(typeof repo.name === 'string' && typeof repo.id === 'number' && Number.isSafeInteger(repo.id) && repo.id > 0);
  const path = org + '/' + repo.name;
  const url = 'https://github.com/' + path;
  check(repo.full_name === path && repo.html_url === url && Array.isArray(repo.topics));
  if (repo.fork !== false || repo.private !== false || repo.disabled !== false || repo.archived !== false ||
      repo.visibility !== 'public' || !repo.license || object(repo.license).spdx_id !== 'MIT') return null;
  const pushed = utc(repo.pushed_at);
  if (pushed > now + 60000 || pushed < now - 365 * 86400000) return null;
  let title: string;
  if (skills) {
    check(repo.name === 'introduction-to-github' && repo.id === 445316705);
    if (!repo.topics.includes('beginner') || !repo.topics.includes('skills-exercise')) return null;
    title = 'GitHub Skills – Introduction to GitHub';
  } else {
    if (!repo.topics.includes('microsoft-for-beginners') || !/^[a-z0-9]+(?:-[a-z0-9]+)*-for-beginners$/i.test(repo.name)
      || repo.name.length > 100) return null;
    const subject = repo.name.slice(0, -'-for-beginners'.length).split('-').map(word =>
      word.toLowerCase() === 'ai' ? 'AI' : word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
    title = 'Microsoft ' + subject + ' for Beginners';
  }
  return { external_id: 'repo-' + repo.id, title, url };
}

const termPath = 'programs/lfx-mentorship/automation/terms/';
const termDirs = ['01-Mar-May', '02-Jun-Aug', '03-Sep-Nov'];

// Recognise the documented plain schedule fields only. Do not execute a YAML
// loader, resolve aliases or substitute any other deadline when this shape changes.
function applicationWindow(data: unknown, file: JsonObject, now: number): OpportunityLead | null {
  const doc = object(data);
  check(doc.path === file.path && doc.sha === file.sha && doc.type === 'file' && doc.encoding === 'base64'
    && typeof doc.content === 'string' && doc.size === file.size && typeof doc.name === 'string' && doc.name === file.name);
  const year = doc.name.slice(0, 4);
  const term = doc.name[6];
  const bytes = Uint8Array.from(atob(doc.content), c => c.charCodeAt(0));
  check(bytes.length === file.size);
  const lines = new TextDecoder('utf-8', {fatal:true}).decode(bytes).replaceAll('\r\n', '\n');
  check(lines.split(/^schedule:$/m).length === 2 && lines.split(/^term:$/m).length === 2 &&
    lines.includes('term:\n  year: ' + year + '\n  number: ' + term + '\n') && /^repo: cncf\/mentoring$/m.test(lines));
  const entries = lines.split(/^schedule:$/m)[1].split(/^  - key: /m).slice(1);
  const candidates = entries.filter(block => block.startsWith('applications_open\n'));
  check(candidates.length === 1);
  const row = /^applications_open\n    label: Mentee Applications Open\n    start: (20\d\d-\d\d-\d\d)\n    start_time: (\d\d:\d\d) UTC\n    end: (20\d\d-\d\d-\d\d)\n    end_time: (\d\d:\d\d) UTC$/.exec(candidates[0].trimEnd());
  check(row && row[1].startsWith(year) && row[3].startsWith(year));
  const opens_at = row[1] + 'T' + row[2] + ':00Z';
  const closes_at = row[3] + 'T' + row[4] + ':00Z';
  const start = utc(opens_at), end = utc(closes_at);
  check(start < end && end - start <= 90 * 86400000);
  if (end <= now || start > now + 120 * 86400000) return null;
  return {
    external_id: 'lfx-' + year + '-t' + term,
    title: 'CNCF LFX Mentorship ' + year + ' – Term ' + term,
    url: 'https://github.com/cncf/mentoring/tree/main/programs/lfx-mentorship/' + year + '/' + termDirs[Number(term) - 1],
    opens_at, closes_at,
  };
}

async function readApi(url: string, signal: AbortSignal, fetcher: typeof fetch): Promise<unknown> {
  const response = await fetcher(url, {
    signal, redirect: 'error', credentials: 'omit',
    headers: {Accept:'application/vnd.github+json', 'User-Agent':'GrantbaseFeedCollector/1.0 (+https://grantbase-staging.pages.dev/about/verification)'},
  });
  const limit = 256 * 1024;
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel();
    const limited = response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after');
    throw new Error(response.status === 401 || (response.status === 403 && !limited) ? 'denied' : 'unreachable');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal:true });
  let body = '', bytes = 0;
  try {
    check(/^application\/json\b/i.test(response.headers.get('content-type') ?? '') &&
      Number(response.headers.get('content-length')) <= limit);
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      check(bytes <= limit);
      body += decoder.decode(chunk.value, {stream:true});
    }
    return JSON.parse(body + decoder.decode());
  } finally { await reader.cancel(); }
}

export async function collectOpportunities(key: SourceKey, fetcher: typeof fetch = fetch, now = Date.now()): Promise<Batch> {
  try {
    check(Object.hasOwn(sources, key) && Number.isFinite(now));
    const signal = AbortSignal.timeout(12000);
    const url = sources[key].url;
    const payload = await readApi(url, signal, fetcher);
    let leads: (OpportunityLead | null)[];
    if (key === 'cncf') {
      check(Array.isArray(payload) && payload.length <= 100);
      const thisYear = new Date(now).getUTCFullYear();
      const files = payload.map(object).filter(file => {
        if (typeof file.name !== 'string' || !/^20\d\d-t[123]\.yml$/.test(file.name)) return false;
        const year = Number(file.name.slice(0, 4));
        return year >= thisYear && year <= thisYear + 1;
      });
      check(files.length <= 6 && new Set(files.map(file => file.name)).size === files.length);
      leads = [];
      for (const file of files) {
        check(file.type === 'file' && file.path === termPath + file.name && typeof file.size === 'number' &&
          file.size > 0 && file.size <= 32768 && typeof file.sha === 'string' && /^[a-f0-9]{40}$/.test(file.sha));
        // Rebuild the URL from the exact approved prefix and validated filename.
        const endpoint = url.replace('?ref=main', '/' + file.name + '?ref=main');
        const lead = applicationWindow(await readApi(endpoint, signal, fetcher), file, now);
        if (lead) leads.push(lead);
      }
      // One upcoming intake per programme. Prefer the nearest closing window.
      leads.sort((a,b) => a!.closes_at!.localeCompare(b!.closes_at!));
      leads = leads.slice(0, 1);
    } else if (key === 'skills') {
      leads = [course(payload, true, now)];
    } else {
      const result = object(payload);
      check(result.incomplete_results === false && Array.isArray(result.items) &&
        result.items.length === result.total_count && result.items.length <= 30);
      leads = result.items.map(repo => course(repo, false, now));
    }
    const unique = new Map<string, OpportunityLead>();
    const seen = new Set<string>();
    for (const lead of leads) {
      if (!lead || seen.has(lead.external_id)) continue;
      seen.add(lead.external_id);
      unique.set(lead.url.toLowerCase(), lead);
    }
    return {result:'ok', leads:[...unique.values()]};
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const result = message === 'denied' ? 'denied' : message === 'invalid_feed' || error instanceof SyntaxError ? 'invalid_feed' : 'unreachable';
    return {result, leads:[]};
  }
}

/** Bound to the authenticated staging route. Each failure is isolated so it
 * cannot block other providers. Counts are the only data returned to pg_net. */
export async function runOpportunitySources(
  rpc: (name: 'claim_opportunity_sources' | 'finish_opportunity_source', args?: Record<string, unknown>) => Promise<unknown>,
  fetcher: typeof fetch = fetch,
) {
  const rows = await rpc('claim_opportunity_sources');
  check(Array.isArray(rows) && rows.length <= Object.keys(sources).length);
  const attempted = new Set<SourceKey>();
  let failed = 0, added = 0;
  for (const value of rows) {
    try {
      const {key, url, lease} = object(value);
      check(typeof key === 'string' && Object.hasOwn(sources, key) && typeof lease === 'string');
      const name = key as SourceKey;
      check(sources[name].url === url && !attempted.has(name));
      attempted.add(name);
      const batch = await collectOpportunities(name, fetcher);
      const count = await rpc('finish_opportunity_source', {
        p_key: name, p_lease: lease, p_result: batch.result, p_leads: batch.leads,
      });
      if (batch.result !== 'ok' || typeof count !== 'number') failed++;
      else added += count;
    } catch { failed++; }
  }
  return {checked:attempted.size, failed, added};
}
