import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Candidate, Source } from '../../supabase/functions/automation/extract.ts';

type Kind = 'scholarship' | 'grant' | 'internship' | 'fellowship';
type Disposition = 'ready' | 'partial' | 'held';
type FactKey = 'kind' | 'deadline_on' | 'deadline_at' | 'apply_url' | 'fee_required';
type ExpectedFields = { [Key in FactKey]?: Candidate[Key] | null };
type ReviewTask = NonNullable<Candidate['guide']>['steps'][number];
interface Sample {
  id: string;
  kind: Kind;
  organiser: string;
  url: string;
  file: string;
  sha256: string;
  inputBasis: 'official-html' | 'factual-reconstruction';
  expectedDisposition: 'ready' | 'review';
  expectedFields?: ExpectedFields;
}
interface Manifest {
  split: string;
  clock: string;
  cases: Sample[];
}
interface Extractor {
  InspectionError: typeof Error;
  inspectLink(
    url: string, sources: Source[], fetcher: typeof fetch, now: number, options?: { draft: true },
  ): Promise<{ candidate: Candidate }>;
}
interface Reviewer {
  reviewTasks(html: string, candidate: Candidate): ReviewTask[];
}

const usage = 'Usage: node scripts/test/intake-extraction-benchmark.ts MANIFEST [--implementation FILE] [--review-tasks FILE] [--draft] [--details]';
const args = process.argv.slice(2);
const manifestPath = args.shift();
function fileOption(flag: string) {
  const index = args.indexOf(flag);
  if (index === -1) return undefined;
  const value = args.splice(index, 2)[1];
  if (!value || value.startsWith('--')) throw new Error(usage);
  return resolve(value);
}
const existingImplementation = fileOption('--implementation');
const reviewerPath = fileOption('--review-tasks');
if (!manifestPath || manifestPath.startsWith('--') ||
    args.some(arg => arg !== '--draft' && arg !== '--details')) throw new Error(usage);

const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const manifestBytes = await readFile(manifestPath);
const manifest: Manifest = JSON.parse(manifestBytes.toString('utf8'));
const now = Date.parse(manifest.clock);
const kinds: Kind[] = ['scholarship', 'grant', 'internship', 'fellowship'];
if (!manifest.split || !Number.isFinite(now) || new Date(now).toISOString() !== manifest.clock ||
    !Array.isArray(manifest.cases) || kinds.some(kind => !manifest.cases.some(item => item.kind === kind))) {
  throw new Error('Use a named split with an ISO UTC clock and a sample of each opportunity kind.');
}

const implementationPath = existingImplementation ??
  fileURLToPath(new URL('../../supabase/functions/automation/verified.ts', import.meta.url));
const extractor: Extractor = await import(pathToFileURL(implementationPath).href);
const reviewer: Reviewer | undefined = reviewerPath ? await import(pathToFileURL(reviewerPath).href) : undefined;
const root = resolve(dirname(manifestPath));
const ids = new Set<string>();
const counts: Record<Disposition, number> = { ready: 0, partial: 0, held: 0 };
let falseReady = 0;
let missedReady = 0;
let expectedFields = 0;
let matchedFields = 0;
let conflictingFields = 0;
let unknownFields = 0;
let preservedUnknowns = 0;

const results = [];
for (const sample of manifest.cases) {
  const path = resolve(root, sample.file);
  const alias = relative(root, path);
  const url = new URL(sample.url);
  if (!alias || alias === '..' || alias.startsWith('../') || !sample.id || ids.has(sample.id) ||
      !sample.organiser || url.protocol !== 'https:' || url.username || url.password ||
      !kinds.includes(sample.kind) || !['official-html', 'factual-reconstruction'].includes(sample.inputBasis) ||
      !['ready', 'review'].includes(sample.expectedDisposition)) {
    throw new Error('Invalid benchmark sample ' + sample.id);
  }
  ids.add(sample.id);
  const capture = await readFile(path);
  if (hash(capture) !== sample.sha256) throw new Error('Capture fingerprint changed for ' + sample.id);
  const source: Source = { id: sample.id, url: sample.url, domain: url.hostname, organisation: sample.organiser };
  let requests = 0;
  let unexpectedRequest = false;
  const replay: typeof fetch = async (request) => {
    const target = request instanceof Request ? request.url : String(request);
    if (target !== source.url || ++requests > 1) {
      unexpectedRequest = true;
      throw new Error('Unexpected replay request');
    }
    return new Response(Uint8Array.from(capture), { headers: {
      'Content-Type': 'text/html; charset=utf-8', 'Content-Length': String(capture.byteLength),
    } });
  };

  let disposition: Disposition;
  let reasons: string[];
  let candidate: Candidate | undefined;
  try {
    const output = args.includes('--draft')
      ? await extractor.inspectLink(source.url, [source], replay, now, { draft: true })
      : await extractor.inspectLink(source.url, [source], replay, now);
    candidate = output.candidate;
    if (candidate.confidence !== 'high' && candidate.confidence !== 'review') {
      throw new Error('Unknown extraction confidence');
    }
    disposition = candidate.confidence === 'high' ? 'ready' : 'partial';
    reasons = candidate.flags;
  } catch (error) {
    if (!(error instanceof extractor.InspectionError)) throw error;
    disposition = 'held';
    reasons = [error.message];
  }
  if (unexpectedRequest) throw new Error('Extractor tried to read beyond the sample URL for ' + sample.id);
  counts[disposition]++;
  if (disposition === 'ready' && sample.expectedDisposition === 'review') falseReady++;
  if (disposition !== 'ready' && sample.expectedDisposition === 'ready') missedReady++;

  const fields = Object.entries(sample.expectedFields ?? {}).map(([key, expected]) => {
    const actual = candidate?.[key as FactKey];
    const outcome = !candidate ? 'missing'
      : actual == null ? expected === null ? 'match' : 'missing'
      : actual === expected ? 'match' : 'conflict';
    if (expected === null) {
      unknownFields++;
      if (outcome === 'match') preservedUnknowns++;
    } else {
      expectedFields++;
      if (outcome === 'match') matchedFields++;
    }
    if (outcome === 'conflict') conflictingFields++;
    return { key, outcome };
  });
  let tasks: ReviewTask[] | undefined;
  if (reviewer && candidate?.confidence === 'review') {
    const original = JSON.stringify(candidate);
    tasks = reviewer.reviewTasks(capture.toString('utf8'), candidate);
    if (JSON.stringify(candidate) !== original) throw new Error('Review tasks changed the candidate for ' + sample.id);
    if (tasks.some(task => task.url !== source.url || !task.text || !task.source)) {
      throw new Error('Review tasks lacked an official reference for ' + sample.id);
    }
  }
  results.push({
    id: sample.id, kind: sample.kind, inputBasis: sample.inputBasis,
    expectedDisposition: sample.expectedDisposition, disposition, reasons, fields,
    evidenceFields: Object.keys(candidate?.lines ?? {}).filter(key => !['title', 'organiser'].includes(key)),
    proposedSteps: candidate?.guide?.steps.length ?? 0,
    ...(tasks ? { reviewTaskCount: tasks.length, reviewTaskCitations: new Set(tasks.map(task => task.source)).size } : {}),
    ...(args.includes('--details') ? { candidate, tasks } : {}),
  });
}
console.log(JSON.stringify({
  split: manifest.split, clock: manifest.clock, manifestSha256: hash(manifestBytes),
  implementationSha256: hash(await readFile(implementationPath)), draft: args.includes('--draft'),
  ...(reviewerPath ? { reviewTasksSha256: hash(await readFile(reviewerPath)) } : {}),
  total: results.length, counts, falseReady, missedReady, expectedFields, matchedFields, conflictingFields,
  unknownFields, preservedUnknowns,
  results,
}, null, 2));
