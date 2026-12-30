import { test } from 'node:test';
import assert from 'node:assert/strict';
import { levelsText, statesText, closedNotice, listingJsonLd, homeSelection, placementsFor, deadlineText, isOpen, NOT_SPECIFIED } from '../src/display.ts';
import { parseDiscover, discoverQuery, appliedFilterCount, matchesQuery, filterOptions } from '../src/display.ts';
import { browse, matchesFilters, type PublicDoc } from '../src/index.ts';

const doc = (o: Partial<PublicDoc>): PublicDoc => ({ cycle_id: 'c', programme_slug: 's', programme_name: 'N', type: 'scholarship', disciplines: ['engineering'],
  summary: 'x', org_name: null, label: '2027 intake', deadline_at: null, rolling: false, opens_at: null, benefit: null, funding_level: null, fee_required: false,
  fee_note: null, levels: [], eligible_states: [], eligible_nationalities: ['NG'], participation_mode: null, official_url: 'https://x.example', apply_url: null,
  last_checked_at: null, status: 'published', version_id: 1, ...o });

test('GB-F-030 empty levels are not specified, never "Any level"; states are state of origin', () => {
  assert.equal(levelsText([]), NOT_SPECIFIED);
  assert.equal(levelsText(['300L', 'final_year']), '300 level, Final year');
  assert.equal(statesText([]), null);
  assert.equal(statesText(['IM', 'LA']), 'State of origin: Imo, Lagos');
  assert.ok(!/resident/i.test(statesText(['IM'])!));
});

test('QA-03 a non-rolling listing with no deadline is "Not announced", not rolling', () => {
  assert.equal(deadlineText({ deadline_at: null, rolling: false }), 'Not announced');
  assert.equal(deadlineText({ deadline_at: null, rolling: true }), 'Rolling: applications reviewed as they arrive');
});

test('GB-F-030 closed notice claims a yearly cycle only when recorded as annual', () => {
  const d = { programme_name: 'Example Award', label: '2026 intake', deadline_at: '2026-03-01T22:59:00Z' };
  assert.ok(!/every year/.test(closedNotice(d).body));
  assert.match(closedNotice(d).body, /past cycle \(2026 intake\)\. Its deadline was 1 Mar 2026\./);
  assert.match(closedNotice({ ...d, recurring: 'annual' }).body, /usually runs every year/);
});

test('GB-F-030 JSON-LD states attendance mode only when known', () => {
  assert.equal(listingJsonLd(doc({}), 'https://g/p/s').eventAttendanceMode, undefined);
  assert.equal(listingJsonLd(doc({ participation_mode: 'unknown' }), 'u').eventAttendanceMode, undefined);
  assert.equal(listingJsonLd(doc({ participation_mode: 'in_person' }), 'u').eventAttendanceMode, 'https://schema.org/OfflineEventAttendanceMode');
  assert.equal(listingJsonLd(doc({ participation_mode: 'remote' }), 'u').eventAttendanceMode, 'https://schema.org/OnlineEventAttendanceMode');
});

test('home selection: only open organic rows, spotlight not repeated, fewer rows give fewer cards', () => {
  const now = '2027-01-01T00:00:00Z';
  const docs = [doc({ cycle_id: 'a', deadline_at: '2027-01-05T00:00:00Z' }), doc({ cycle_id: 'b', status: 'closed' }),
    doc({ cycle_id: 'c', deadline_at: '2026-12-30T00:00:00Z' }), doc({ cycle_id: 'd', type: 'grant', deadline_at: '2027-02-01T00:00:00Z' }),
    doc({ cycle_id: 'e', deadline_at: '2027-01-10T00:00:00Z' }), doc({ cycle_id: 'f', type: 'internship', rolling: true }), doc({ cycle_id: 'sp', deadline_at: '2027-01-02T00:00:00Z' })];
  const s = homeSelection(docs, now, { exclude: ['sp'] });
  assert.equal(s.spotlight?.cycle_id, 'a');
  assert.deepEqual(s.featured.map((d) => d.cycle_id), ['e', 'd', 'f']);
  assert.equal(homeSelection([], now).spotlight, null);
  assert.deepEqual(homeSelection([docs[0]], now).featured, []);
  assert.equal(isOpen(docs[2], now), false);
});

test('placements resolve only active slots on open listings', () => {
  const now = '2027-01-01T00:00:00Z';
  const docs = [doc({ cycle_id: 'a' }), doc({ cycle_id: 'b', status: 'closed' })];
  const pl = [{ placement_id: '1', cycle_id: 'a', slot: 'browse_inline', starts_at: '2026-12-01T00:00:00Z', ends_at: '2027-02-01T00:00:00Z' },
    { placement_id: '2', cycle_id: 'b', slot: 'browse_inline', starts_at: '2026-12-01T00:00:00Z', ends_at: '2027-02-01T00:00:00Z' },
    { placement_id: '3', cycle_id: 'a', slot: 'home_featured', starts_at: '2027-02-01T00:00:00Z', ends_at: '2027-03-01T00:00:00Z' }];
  assert.deepEqual(placementsFor('browse_inline', pl, docs, now).map((d) => d.cycle_id), ['a']);
  assert.deepEqual(placementsFor('home_featured', pl, docs, now), []);
});

test('QA-05/QA-08 Discover URL state round-trips q and sort; unknown values are dropped', () => {
  const s = parseDiscover(new URLSearchParams('q=engineering+scholarship&type=scholarship&closing=week&nofee=1&sort=recent'));
  assert.equal(s.q, 'engineering scholarship'); assert.equal(s.sort, 'recent'); assert.equal(s.nofee, true);
  assert.equal(discoverQuery(s), '?q=engineering+scholarship&type=scholarship&closing=week&nofee=1&sort=recent');
  assert.equal(parseDiscover(new URLSearchParams('closing=year&sort=x')).closing, '');
  assert.equal(discoverQuery(parseDiscover(new URLSearchParams(''))), '');
  assert.equal(appliedFilterCount(s), 3);
});

test('local search needs every word and ignores accents and case', () => {
  assert.ok(matchesQuery('SIWES / industrial training Lagos', 'siwes lagos'));
  assert.ok(!matchesQuery('SIWES / industrial training Ogun', 'siwes lagos'));
  assert.ok(matchesQuery('Café Law', 'cafe'));
  assert.ok(matchesQuery('anything', '   '));
});

test('client filter predicate is the same rule browse() uses; options come from live data (QA-06)', () => {
  const now = '2027-01-01T00:00:00Z';
  const docs = [doc({ cycle_id: 'a', deadline_at: '2027-01-05T22:59:00Z', levels: ['300L'] }), doc({ cycle_id: 'c', deadline_at: '2027-03-01T00:00:00Z', fee_required: true }),
    doc({ cycle_id: 'd', rolling: true, disciplines: ['general'], type: 'grant' }), doc({ cycle_id: 'e', deadline_at: '2027-01-03T00:00:00Z', eligible_states: ['IM'], disciplines: ['law'] })];
  const qs = [{}, { closing: 'week' as const }, { level: '200L' }, { discipline: 'engineering', noFee: true }, { type: 'grant' }];
  for (const q of qs) {
    const viaPredicate = docs.filter((d) => matchesFilters({ type: d.type, disciplines: d.disciplines, levels: d.levels, states: d.eligible_states,
      deadline: d.deadline_at, free: !d.fee_required }, q, now)).map((d) => d.cycle_id).sort();
    assert.deepEqual(browse(docs, q, now).map((d) => d.cycle_id).sort(), viaPredicate);
  }
  assert.deepEqual(filterOptions(docs).levels, ['300L']);
  assert.deepEqual(filterOptions(docs).disciplines, ['law', 'engineering']);   // taxonomy order
});

test('Date-only listings keep calendar precision through the Lagos closing day', () => {
  const d = doc({ deadline_on: '2027-01-31' });
  assert.equal(deadlineText(d), '31 Jan 2027 (time not stated)');
  assert.equal(listingJsonLd(d, 'https://example.org/').endDate, '2027-01-31');
  assert.equal(isOpen(d, '2027-01-31T22:59:00Z'), true);
  assert.equal(isOpen(d, '2027-01-31T23:00:00Z'), false);
  assert.deepEqual(browse([d], { closing: 'week' }, '2027-01-31T13:00:00Z'), [d]);
});
test('Undated registrations expire exactly seven days after approval and never imply a deadline', () => {
  const d = doc({ open_when_checked: true, last_checked_at: '2026-12-19T04:00:00Z' });
  assert.match(deadlineText(d), /Deadline not listed/);
  assert.equal(listingJsonLd(d, 'https://example.org/').endDate, undefined);
  assert.equal(isOpen(d, '2026-12-26T03:59:59Z'), true);
  assert.equal(isOpen(d, '2026-12-26T04:00:00Z'), false);
  assert.deepEqual(browse([d], {}, '2026-12-26T04:00:00Z'), []);
});

test('funding filter is independent of the application fee and survives a shared link', () => {
  const fully = doc({ funding_level: 'full', fee_required: true });
  const items = [fully, doc({ funding_level: 'partial' }), doc({ funding_level: 'unknown' }), doc({ funding_level: null })];
  const state = parseDiscover(new URLSearchParams('funded=1'));
  assert.equal(discoverQuery(state), '?funded=1');
  assert.equal(appliedFilterCount(state), 1);
  assert.deepEqual(browse(items, { fullyFunded: state.funded }, '2026-12-19T00:00:00Z'), [fully]);
  assert.deepEqual(browse(items, { fullyFunded: true, noFee: true }, '2026-12-19T00:00:00Z'), []);
  assert.equal(matchesQuery('MEXT scholarship', 'scholarships'), true);
  assert.equal(matchesQuery('MEXT scholarship', 'law scholarships'), false);
});

test('recipient payments and confirmed application charges are independent of funding and cost caveats', () => {
  const now = '2026-12-20T00:00:00Z';
  const evidence = [{field:'benefit.recipient_payment', quote:'Recipients receive a stipend.', url:'https://example.org/terms'}];
  const paid = doc({evidence, fee_required:true, fee_note:'Organiser charges a fee.'});
  const free = doc({evidence});
  const credit = doc({benefit:'US$100 in cloud credits', funding_level:'full', fee_note:'Cost unconfirmed.'});
  const unknown = doc({benefit:'Cash award details to be announced.', fee_note:'Check the website.'});
  const rows = [paid, free, credit, unknown];
  assert.deepEqual(browse(rows, {recipientPayment:true}, now), [paid, free]);
  assert.deepEqual(browse(rows, {recipientPayment:true, feeRequired:true}, now), [paid]);
  assert.deepEqual(browse(rows, {noFee:true}, now), [free]);
  const qualified = {field:'benefit', url:'https://www.rockefeller.edu/surf/',
    quote_hash:'b7a83005e71e1e262842aef81305fc354b1458a4f348a58930538fa7c42387cb'};
  const legacy = doc({evidence:[qualified]});
  const revised = doc({evidence:[{...qualified, quote_hash:'0'.repeat(64)}]});
  const missing = doc({evidence:[{field:'benefit',url:'https://example.org/'}]});
  const moved = doc({evidence:[{...qualified,url:'https://example.org/'}]});
  assert.deepEqual(browse([legacy, revised, missing, moved], {recipientPayment:true}, now), [legacy]);
  const shared = parseDiscover(new URLSearchParams('fee=1&nofee=1&paid=1&placements=1'));
  assert.equal(discoverQuery(shared), '?fee=1&paid=1&placements=1');
  assert.equal(appliedFilterCount(shared), 3);
});
