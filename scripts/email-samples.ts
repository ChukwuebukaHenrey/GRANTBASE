// Fixed examples for local previews and the staging-only design gallery. No live subscriber records.
import type { CycleCtx } from '../packages/distribution/src/emails.ts';
import type { OutboxRow } from '../packages/distribution/src/dispatch.ts';

export const origin = 'https://grantbase.ng';
const cycles: Record<string, CycleCtx> = {
  a: { programme_name: 'Example Foundation Undergraduate Scholarship', label: '2027 intake',
    deadline_at: '2027-02-12T22:59:00Z', fee_required: false, page_url: origin + '/p/example-foundation-undergraduate-scholarship',
    go_url: origin + '/go/a', status: 'published' },
  b: { programme_name: 'Sample Tech Fellowship', label: 'Cohort 5', deadline_at: '2027-02-10T17:00:00Z',
    fee_required: false, page_url: origin + '/p/sample-tech-fellowship', go_url: origin + '/go/b', status: 'published' },
  c: { programme_name: 'Demo Agritech Innovation Challenge', label: '2027', deadline_at: null, rolling: true,
    fee_required: true, fee_note: '₦2,000 per team', page_url: origin + '/p/demo-agritech-innovation-challenge',
    go_url: origin + '/go/c', status: 'published' },
  d: { programme_name: 'Sample Research Bursary', label: '2027 intake', page_url: origin + '/p/sample-research-bursary', status: 'withdrawn' },
};
export const deps = { origin, now: new Date('2027-02-10T09:00:00Z'), unsubscribeSecret: 'preview', loadCycle: async (id: string) => cycles[id] ?? null };
const token = 'PREVIEWtokenPREVIEW123';
export const rows: OutboxRow[] = [
  { id: 1, channel: 'email', priority: 'P0', recipient: 'ada@example.com', template: 'subscribe_confirm', payload: { token } },
  { id: 2, channel: 'email', priority: 'P1', recipient: 'ada@example.com', template: 'deadline_reminder', payload: { cycle_id: 'a', days: 2 } },
  { id: 3, channel: 'email', priority: 'P1', recipient: 'ada@example.com', template: 'cycle_corrected', payload: { cycle_id: 'a' } },
  { id: 4, channel: 'email', priority: 'P1', recipient: 'ada@example.com', template: 'cycle_withdrawn', payload: { cycle_id: 'd' } },
  { id: 5, channel: 'email', priority: 'P3', recipient: 'ada@example.com', template: 'weekly_digest', payload: { week: '2027-W06', new: ['c'], closing: ['b', 'a'], sponsor: { name: 'Example Bootcamp', url: 'https://example.com', line: 'Free data analytics bootcamp for final-year students.' } } },
  { id: 6, channel: 'email', priority: 'P2', recipient: 'partner@example.org', template: 'sponsor_report', payload: { campaign_name: 'Example Bootcamp', period: '1–31 Jan 2027', report_url: origin + '/partners/r/xyz', rows: [['Listing views', '4,210'], ['Digest sends', '1,180'], ['Filtered clicks', '312'], ['Unique clickers', '268']] } },
  { id: 7, channel: 'email', priority: 'P3', recipient: 'ada@example.com', template: 'daily_digest', payload: { day: '2027-02-10', new: ['a', 'c'], closing: ['b'] } },
  { id: 8, channel: 'email', priority: 'P0', recipient: 'ada@example.com', template: 'subscribe_confirm', payload: { token, frequency: 'daily' } },
];
