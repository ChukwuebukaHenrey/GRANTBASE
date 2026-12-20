import { deadlineText, fundingText, levelsText, shortDate, statesText } from '../../../../packages/catalogue/src/display.ts';
import { listingBoundary, TYPE_LABEL } from '../../../../packages/catalogue/src/index.ts';
import type { DirectoryRow } from './directory';

// The editorial introduction usually leads with eligibility. Keep complete sentences
// and leave the application instructions on the detail page. Never cut a long sentence.
function brief(summary: string) {
  if (summary.length <= 220) return summary;
  const sentences = summary.split(/(?<=[.!?])\s+(?=[A-Z0-9])/);
  let result = sentences[0];
  for (const sentence of sentences.slice(1)) {
    if (result.length >= 100 && result.length + sentence.length > 220) break;
    result += ' ' + sentence;
  }
  return result;
}

// Both the built HTML and cards created after filtering use these exact facts.
export function cardFacts(d: DirectoryRow) {
  const end = listingBoundary(d);
  const mode = d.participation_mode === 'remote' ? 'Remote' : d.participation_mode === 'in_person' ? 'In person'
    : d.participation_mode === 'hybrid' ? 'Hybrid' : null;
  const levels = d.levels.length ? levelsText(d.levels).replace(
    '100 level, 200 level, 300 level, 400 level, 500 level, 600 level', '100–600 level') : null;
  return {
    type: TYPE_LABEL[d.type] ?? d.type,
    format: [mode, d.participation_location].filter(Boolean).join(' · '),
    funding: fundingText(d.funding_level),
    summary: brief(d.summary),
    context: [levels, statesText(d.eligible_states)].filter(Boolean).join(' · '),
    deadline: end ? 'Deadline ' + deadlineText(d) : d.open_when_checked ? 'Open when checked' : null,
    checked: d.last_checked_at ? 'Checked ' + shortDate(d.last_checked_at) + ' against the official page' : 'Not yet re-checked since publishing',
  };
}
