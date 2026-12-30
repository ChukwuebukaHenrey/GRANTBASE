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

// A programme slug can outlive the intake. Never transplant instructions to
// another cycle, revision, destination or a reordered set of source citations.
export function guideFingerprint(doc: PublicDoc) {
  return createHash('sha256').update(JSON.stringify([
    doc.cycle_id, doc.version_id, doc.official_url, doc.apply_url,
    doc.evidence?.map(e => [e.field, e.url, e.quote]),
  ])).digest('base64url');
}

const present = (s: unknown) => typeof s === 'string' && s.trim().length > 0;
export function applicationGuide(doc: PublicDoc & { application_guide?: Guide }): (Guide & { audience?: string }) | null {
  if (doc.status !== 'published' || !permitted(doc.official_url)) return null;
  const guide = doc.application_guide;
  if (guide) {
    if (!present(guide.route) || !present(guide.summary) || !present(guide.watchOut) ||
        !Array.isArray(guide.steps) || guide.steps.length < 2 || guide.steps.length > 8 ||
        !guide.steps.every(s => s?.url === doc.official_url && present(s.text) && present(s.source)) ||
        new Set(guide.steps.map(s => s.text.trim().toLowerCase())).size !== guide.steps.length) return null;
    const { route, summary, watchOut, steps } = guide;
    return { route, summary, watchOut, steps };
  }
  const entry = verifiedGuides[doc.programme_slug];
  if (!entry || entry.version !== doc.version_id || entry.fingerprint !== guideFingerprint(doc)) return null;
  if (!present(entry.audience.text) || !entry.audience.evidence.length || !entry.audience.evidence.every(index => {
    const citation = doc.evidence?.[index];
    return citation?.field.split('.')[0] === 'eligibility' && citation.quote.trim() && permitted(citation.url);
  })) return null;
  const steps: Guide['steps'] = [];
  for (const step of entry.steps) {
    const citation = doc.evidence?.[step.evidence];
    if (!citation?.quote.trim() || !permitted(citation.url)) return null;
    steps.push({ text: step.text, url: citation.url, source: new URL(citation.url).hostname.replace(/^www\./, '') + ' · ' +
      (citation.field === 'other' ? 'details' : citation.field.split('.')[0]) + ' #' + (step.evidence + 1) });
  }
  return steps.length < 2 ? null : { audience: entry.audience.text, route: entry.route, summary: entry.summary, watchOut: entry.watchOut, steps };
}
