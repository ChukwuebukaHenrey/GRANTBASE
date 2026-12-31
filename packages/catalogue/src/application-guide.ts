import { createHash } from 'node:crypto';
import type { PublicDoc } from './index.ts';
import { verifiedGuides } from './verified-guides.ts';

type Instruction = { text: string; source: string; url: string };
const sections = ['steps','preparation','documents','beforeFunding'] as const;
type Guide = {
  preparation?: Instruction[];
  documents?: Instruction[];
  beforeFunding?: Instruction[];
  route: string;
  summary: string;
  watchOut: string;
  steps: Instruction[];
};

function permitted(url: string) {
  if (!URL.canParse(url)) return false;
  const parsed = new URL(url);
  return parsed.protocol === 'https:' && !parsed.username && !parsed.password && !parsed.port;
}

const present = (s: unknown) => typeof s === 'string' && s.trim().length > 0;

// Public exports carry a digest. For older exports preserve the exact UTF-8
// bytes, including whitespace. A contradictory pair must never validate.
export function evidenceHash(e: NonNullable<PublicDoc['evidence']>[number]): string | null {
  if (!e || !permitted(e.url)) return null;
  if (e.quote !== undefined) {
    if (typeof e.quote !== 'string' || !e.quote.trim()) return null;
    const digest = createHash('sha256').update(e.quote).digest('hex');
    return e.quote_hash === undefined || e.quote_hash === digest ? digest : null;
  }
  return typeof e.quote_hash === 'string' && /^[a-f0-9]{64}$/.test(e.quote_hash) ? e.quote_hash : null;
}

// A programme slug can outlive the intake. Never transplant instructions to
// another cycle, revision, destination or a reordered set of source citations.
export function guideFingerprint(doc: PublicDoc) {
  if (!doc.evidence?.length) return null;
  const citations = [];
  for (const e of doc.evidence) {
    const digest = evidenceHash(e);
    if (!digest || !present(e.field)) return null;
    citations.push([e.field, e.url, digest]);
  }
  return createHash('sha256').update(JSON.stringify([
    doc.cycle_id, doc.version_id, doc.official_url, doc.apply_url, citations,
  ])).digest('base64url');
}

export function applicationGuide(doc: PublicDoc & { application_guide?: Guide }): (Guide & { audience?: string }) | null {
  if (doc.status !== 'published' || !permitted(doc.official_url)) return null;
  const guide = doc.application_guide;
  if (guide) {
    const { route, summary, watchOut } = guide;
    if (!present(route) || !present(summary) || !present(watchOut)) return null;
    const result: Guide = { route, summary, watchOut, steps: [] };
    for (const section of sections) {
      const items = guide[section];
      if (section !== 'steps' && items === undefined) continue;
      if (!Array.isArray(items) || items.length < (section === 'steps' ? 2 : 1) ||
          items.length > (section === 'steps' ? 8 : 4)) return null;
      const linked: Instruction[] = [];
      for (const item of items) {
        if (item?.url !== doc.official_url || !present(item.text) || !present(item.source)) return null;
        const { text, source, url } = item;
        // Deep links must come from the ordered references in this snapshot.
        if (!source.startsWith('Reference #')) { linked.push({text, source, url}); continue; }
        const ref = /^Reference #([1-9]\d*) · (.+)$/.exec(source);
        if (!ref) return null;
        const citation = doc.evidence?.[Number(ref[1])-1];
        if (!citation || !evidenceHash(citation) || citation.field.replaceAll('_',' ') !== ref[2]) return null;
        linked.push({text, source, url:citation.url});
      }
      if (new Set(linked.map(s => s.text.trim().toLowerCase())).size !== linked.length) return null;
      result[section] = linked;
    }
    return result;
  }
  const entry = verifiedGuides[doc.programme_slug];
  if (!entry || entry.version !== doc.version_id || entry.fingerprint !== guideFingerprint(doc)) return null;
  if (entry.audience === null) {
    if (doc.evidence?.some(e => e.field.split('.')[0] === 'eligibility')) return null;
  } else if (!present(entry.audience.text) || !entry.audience.evidence.length || !entry.audience.evidence.every(index => {
    const citation = doc.evidence?.[index];
    return citation?.field.split('.')[0] === 'eligibility';
  })) return null;
  const { route, summary, watchOut } = entry;
  const result: Guide & { audience?: string } = {
    ...(entry.audience && { audience: entry.audience.text }), route, summary, watchOut, steps: [],
  };
  for (const section of sections) {
    const items = entry[section];
    if (!items) continue;
    const linked: Instruction[] = [];
    for (const item of items) {
      const citation = doc.evidence?.[item.evidence];
      if (!citation || !present(item.text)) return null;
      const field = citation.field === 'other' ? 'details' : citation.field.split('.')[0].replaceAll('_', ' ');
      linked.push({ text:item.text, url:citation.url,
        source:new URL(citation.url).hostname.replace(/^www\./, '') + ' · ' + field + ' #' + (item.evidence + 1) });
    }
    result[section] = linked;
  }
  return result.steps.length < 2 ? null : result;
}
