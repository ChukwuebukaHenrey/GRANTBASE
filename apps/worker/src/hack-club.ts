/// <reference lib="dom.asynciterable" />
// Link the required attribution wherever these leads are displayed. See https://hackathons.hackclub.com/data/
import { safeTarget } from '../../../packages/platform/src/index.ts';

const endpoint = 'https://hackathons.hackclub.com/api/events/upcoming/';
const maxBytes = 256 * 1024;
const attribution = { name: 'Hack Club Hackathons', url: 'https://hackathons.hackclub.com/' };

function label(value: unknown, limit: number) {
  if (typeof value !== 'string') return null;
  const s = value.trim().replace(/\s+/g, ' ');
  return s && s.length <= limit && !/[\p{Cc}\p{Cf}<>@]/u.test(s) ? s : null;
}

function instant(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)) return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return null;
  const iso = new Date(time).toISOString();
  return iso === value.replace(/(\d\d:\d\d:\d\d)Z$/, '$1.000Z') ? iso : null;
}

// This checks link syntax only. Do not fetch links or trust them for publication.
function eventLink(value: unknown) {
  if (typeof value !== 'string' || value.length > 2048) return null;
  let u: URL;
  try { u = new URL(value); } catch { return null; }
  if (!/\.[a-z][a-z0-9-]+$/.test(u.hostname) || /\.(local|localhost|internal|invalid|test|onion|arpa)$/.test(u.hostname)) return null;
  if (!safeTarget(value, { allowedHosts: [u.hostname] }).ok) return null;
  u.hash = '';
  u.search = '';
  return u.href;
}

export function reviewHackClub(data: unknown, now = Date.now()) {
  if (!Array.isArray(data)) throw new Error('Expected an array of Hack Club events');
  const ids = new Set<string>();
  const occurrences = new Set<string>();
  const leads = [];
  for (const row of data) {
    if (!row || typeof row !== 'object') continue;
    const countryCode = label(row.countryCode, 2)?.toUpperCase() ?? null;
    if (countryCode !== 'NG' && row.virtual !== true && row.hybrid !== true) continue;
    const title = label(row.name, 200);
    const url = eventLink(row.website);
    const starts_at = instant(row.start);
    const ends_at = instant(row.end);
    if (!title || !url || !starts_at || !ends_at || starts_at >= ends_at || Date.parse(ends_at) <= now) continue;
    if (typeof row.id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(row.id)) continue;
    // A recurring event may legitimately reuse its homepage.
    const occurrence = url + ' ' + starts_at;
    if (ids.has(row.id) || occurrences.has(occurrence)) continue;
    ids.add(row.id);
    occurrences.add(occurrence);
    leads.push({
      external_id: row.id, title, url, starts_at, ends_at,
      country_code: countryCode, city: label(row.city, 100), state: label(row.state, 100),
      virtual: row.virtual === true, hybrid: row.hybrid === true,
    });
  }
  return {
    attribution, source: endpoint,
    review: 'Check eligibility, registration, costs and deadline with the organiser. Event dates are not application deadlines.',
    leads,
  };
}

export async function readEvents(chunks: AsyncIterable<Uint8Array>) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let body = '';
  let size = 0;
  for await (const part of chunks) {
    size += part.byteLength;
    if (size > maxBytes) throw new Error('Hack Club response exceeds 256 KiB');
    body += decoder.decode(part, { stream: true });
  }
  body += decoder.decode();
  try { return JSON.parse(body) as unknown; }
  catch { throw new Error('Invalid Hack Club JSON'); }
}

export async function fetchHackClub(fetcher: typeof fetch = fetch) {
  const res = await fetcher(endpoint, {
    credentials: 'omit', redirect: 'manual', signal: AbortSignal.timeout(8000),
    headers: { Accept: 'application/json', 'User-Agent': 'GrantbaseManualReview/1.0 (+https://grantbase-staging.pages.dev/about/verification)' },
  });
  if (!res.ok || !res.body || !/^application\/json(?:\s*;|$)/i.test(res.headers.get('content-type') ?? '')) {
    await res.body?.cancel();
    throw new Error('Expected Hack Club JSON, HTTP ' + res.status);
  }
  return reviewHackClub(await readEvents(res.body));
}
