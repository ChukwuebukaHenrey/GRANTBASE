import { createHash } from 'node:crypto';
import type { PublicDoc } from './index.ts';
import { verifiedGuides } from './verified-guides.ts';

type Guide = {
  route: string;
  summary: string;
  watchOut: string;
  steps: { text: string; source: string; url: string }[];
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
    if (!present(guide.route) || !present(guide.summary) || !present(guide.watchOut) ||
        !Array.isArray(guide.steps) || guide.steps.length < 2 || guide.steps.length > 8 ||
        !guide.steps.every(s => s?.url === doc.official_url && present(s.text) && present(s.source)) ||
        new Set(guide.steps.map(s => s.text.trim().toLowerCase())).size !== guide.steps.length) return null;
    const { route, summary, watchOut, steps } = guide;
    // Telegram review steps are submitted against the official page. Deep links
    // can only come from the ordered public evidence in that same snapshot.
    const linked=[];
    for (const step of steps) {
      if (!step.source.startsWith('Reference #')) { linked.push(step); continue; }
      const ref=/^Reference #([1-9]\d*) · (.+)$/.exec(step.source);
      if (!ref) return null;
      const citation=doc.evidence?.[Number(ref[1])-1];
      if (!citation || !evidenceHash(citation) || citation.field.replaceAll('_',' ')!==ref[2]) return null;
      linked.push({...step,url:citation.url});
    }
    return { route, summary, watchOut, steps:linked };
  }
  const entry = verifiedGuides[doc.programme_slug];
  if (!entry || entry.version !== doc.version_id || entry.fingerprint !== guideFingerprint(doc)) return null;
  if (entry.audience === null) {
    if (doc.evidence?.some(e => e.field.split('.')[0] === 'eligibility')) return null;
  } else if (!present(entry.audience.text) || !entry.audience.evidence.length || !entry.audience.evidence.every(index => {
    const citation = doc.evidence?.[index];
    return citation?.field.split('.')[0] === 'eligibility';
  })) return null;
  const steps: Guide['steps'] = [];
  for (const step of entry.steps) {
    const citation = doc.evidence?.[step.evidence];
    if (!citation) return null;
    steps.push({ text: step.text, url: citation.url, source: new URL(citation.url).hostname.replace(/^www\./, '') + ' · ' +
      (citation.field === 'other' ? 'details' : citation.field.split('.')[0]) + ' #' + (step.evidence + 1) });
  }
  return steps.length < 2 ? null : { ...(entry.audience && { audience: entry.audience.text }), route: entry.route, summary: entry.summary, watchOut: entry.watchOut, steps };
}
