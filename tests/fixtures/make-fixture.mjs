// Regenerates tests/fixtures/catalogue.fixture.json (TEST ONLY; every row is fictional).
// Deadlines are stored as offsets (`_fixture.deadline_days` from today in WAT) and resolved to real
// timestamps by tests/e2e/lib/fixture.mjs at build time, so "closing today" is always today.
// Usage: node tests/fixtures/make-fixture.mjs
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const MARKER = 'GRANTBASE-FIXTURE-DO-NOT-PUBLISH';
const rows = [];
let n = 0;
function add(o) {
  n++;
  const slug = o.slug;
  const officialUrl = `https://${slug}.example.org/programme`;
  const doc = {
    cycle_id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, programme_slug: slug, programme_name: o.name, type: o.type,
    disciplines: o.disciplines ?? ['general'],
    summary: `[TEST FIXTURE] ${o.summary ?? 'Fictional opportunity used only by the automated browser tests.'}`,
    org_name: o.org ?? 'Fixture Foundation (TEST)', label: o.label ?? '2027 intake',
    deadline_at: null, rolling: !!o.rolling, opens_at: null, benefit: o.benefit ?? null, funding_level: o.funding ?? null,
    fee_required: !!o.fee, fee_note: o.fee ? (o.feeNote ?? '₦5,000 processing fee (TEST)') : null,
    levels: o.levels ?? [], eligible_states: o.states ?? [], eligible_nationalities: o.nationalities ?? [], participation_mode: null,
    official_url: officialUrl, apply_url: o.apply ?? null, last_checked_at: null,
    status: o.status ?? 'published', version_id: 100 + n, eligibility: o.elig ?? null, fixture_marker: MARKER, evidence: o.evidence ?? [], ...(o.recurring ? { recurring: o.recurring } : {}),
    ...(o.completeness ? { completeness: o.completeness } : {}),
    ...(o.guide ? { application_guide: { ...o.guide, steps: o.guide.steps.map(step => ({ ...step, url: officialUrl })) } } : {}),
    _fixture: { deadline_days: o.days ?? null, deadline_time: o.time ?? '23:59', checked_days_ago: 2 },
  };
  rows.push({ doc, snapshot_hash: createHash('sha256').update(MARKER + slug).digest('hex') });
}
add({ slug: 'fixture-open-scholarship', name: 'Fixture Undergraduate Scholarship (TEST)', type: 'scholarship', disciplines: ['engineering', 'sciences'], days: 20, funding: 'full',
  benefit: 'Annual tuition award of ₦500,000 (fictional).', levels: ['200L', '300L'], states: ['LA', 'OG'],
  evidence: [{ field: 'deadline', url: 'https://fixture-open-scholarship.example.org/programme', quote: 'Applications close on the date shown (fictional quote).', retrieved_at: '2026-11-28T10:00:00Z' }],
  elig: { rule: { all: [] }, verified: false, source_conflict: false, version: 1 } });
add({ slug: 'fixture-closing-today', name: 'Fixture Closing Today Award (TEST)', type: 'award', days: 0, funding: 'partial', benefit: 'US$5,000 prize (fictional).', levels: ['any'] });
add({ slug: 'fixture-closing-tomorrow', name: 'Fixture Closing Tomorrow Internship (TEST)', type: 'internship', disciplines: ['business'], days: 1, funding: 'none', levels: ['300L', '400L'] });
add({ slug: 'fixture-closing-in-three-days', name: 'Fixture Three Day Fellowship (TEST)', type: 'fellowship', disciplines: ['health'], days: 3, funding: 'full', benefit: '₦25,000 monthly stipend (fictional).', levels: ['graduate'],
  evidence: [{ field: 'benefit.recipient_payment', url: 'https://fixture-closing-in-three-days.example.org/programme',
    quote: 'Selected fellows receive a monthly stipend of ₦25,000 (fictional).', retrieved_at: '2026-11-28T10:00:00Z' }] });
add({ slug: 'fixture-rolling-training', name: 'Fixture Rolling Training (TEST)', type: 'training', rolling: true, disciplines: ['computing'], levels: ['any'], benefit: 'Free online course.',
  guide: { route: 'Direct application', summary: 'Choose a session on the organiser’s programme page before registering.',
    watchOut: 'You need an email address that can receive the session confirmation.', steps: [
      { text: 'Open the programme page and choose a training session from the session list.', source: 'Official page · available sessions' },
      { text: 'Select Register for your chosen session and enter an email address you can check.', source: 'Official page · registration form' },
    ] } });
add({ slug: 'fixture-closed-grant', name: 'Fixture Closed Research Grant (TEST)', type: 'grant', status: 'closed', days: -10, disciplines: ['sciences'], funding: 'full', benefit: 'US$5,000 research grant (fictional).', levels: ['masters', 'phd'] });
add({ slug: 'fixture-fee-competition', name: 'Fixture Fee Charging Competition (TEST)', type: 'competition', days: 10, fee: true, feeNote: '₦5,000 entry fee, stated on the organiser page (TEST)', disciplines: ['arts'], levels: ['any'] });
const citizenshipQuote = { url: 'https://fixture-organic-listing.example.org/programme',
  quote: 'Applicants must be Nigerian citizens (fictional quote).', retrieved_at: '2026-11-28T10:00:00Z' };
add({ slug: 'fixture-organic-listing', name: 'Fixture Organic Listing With No Sponsor (TEST)', type: 'bootcamp', days: 14, disciplines: ['computing'], levels: ['100L', '200L'], apply: 'https://apply.fixture-organic-listing.example.org/form',
  nationalities: ['NG'], completeness: 'partial', evidence: [{ field: 'eligibility.citizenship', ...citizenshipQuote }],
  elig: { rule: { kind: 'pred', id: 'nigerian-citizenship', pred: { field: 'citizenship', value: ['NG'] }, evidence: citizenshipQuote },
    verified: true, source_conflict: false, version: 1 } });
add({ slug: 'fixture-multi-everything', name: 'Fixture Multi Discipline Hackathon (TEST)', type: 'hackathon', days: 6, disciplines: ['computing', 'engineering', 'business', 'arts', 'health'],
  levels: ['100L', '200L', '300L', '400L', '500L', 'graduate'], states: ['LA', 'AB', 'KN'], funding: 'partial', benefit: 'Prizes of ₦1,000,000 and US$2,000 (fictional).' });
add({ slug: 'fixture-long-title', name: 'Fixture Extraordinarily Long Titled International Postgraduate Research Fellowship For Emerging Scholars In Sub-Saharan African Universities Across Engineering Medicine And Agriculture (TEST)',
  type: 'fellowship', days: 30, disciplines: ['engineering', 'health', 'agriculture'], funding: 'full',
  summary: 'A deliberately long summary to test wrapping on a 320 pixel screen: Averyveryveryverylongunbrokenword and then some more ordinary words so it runs over several lines.' });
add({ slug: 'fixture-no-deadline', name: 'Fixture Deadline Not Announced Exchange (TEST)', type: 'exchange', disciplines: ['general'], levels: [] });
add({ slug: 'fixture-usd-conference', name: 'Fixture USD Conference Travel Grant (TEST)', type: 'conference', days: 45, funding: 'partial', benefit: 'US$1,200 travel support (fictional).', disciplines: ['sciences'], levels: ['graduate'],
  // hostile characters on purpose (SEC-08): a raw "<" or "</script>" must never reach a JSON-LD / JSON script block
  summary: 'Compare <b>fees</b> & dates </script><script>window.__xss=1</script><img src=x onerror="window.__xss=2"> before travelling.' });
add({ slug: 'fixture-closed-annual', name: 'Fixture Closed Annual Prize (TEST)', type: 'award', status: 'closed', days: -40, recurring: 'annual', disciplines: ['arts'], levels: ['any'] });

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(new URL('./catalogue.fixture.json', import.meta.url), JSON.stringify(rows, null, 2) + '\n');
  console.log(`wrote ${rows.length} fixture rows`);
}
