import { listingBoundary, reviewExpiry, TYPE_LABEL } from '../../../../packages/catalogue/src/index.ts';
import { deadlineText, levelsText, statesText, fundingText, shortDate } from '../../../../packages/catalogue/src/display.ts';
import type { DirectoryRow } from '../lib/directory';

// The template is an SSR OpportunityCard. Populate text nodes only: never parse catalogue fields as HTML.
export function resultCard(template: HTMLTemplateElement, doc: DirectoryRow, artwork?: HTMLTemplateElement) {
  const card = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
  const end = listingBoundary(doc);
  Object.assign(card.dataset, {
    cycle: doc.cycle_id, type: doc.type, funding: doc.funding_level ?? '', disciplines: doc.disciplines.join(' '),
    levels: doc.levels.join(' '), states: doc.eligible_states.join(' '), deadline: end ?? '',
    fee: String(doc.free !== true), version: doc.version_id, slug: doc.programme_slug,
  });
  card.removeAttribute('data-search');
  const text = (selector: string, content?: string | null) => {
    const node = card.querySelector(selector)!;
    if (content) node.textContent = content;
    else node.remove();
  };
  if (artwork) card.querySelector('.result-mark')!.replaceChildren(artwork.content.cloneNode(true));
  text('.type', TYPE_LABEL[doc.type] ?? doc.type);
  text('.danger', doc.free === false ? 'Application fee' : null);
  text('.cost', doc.free ? 'Free to apply' : null);
  text('.outline', fundingText(doc.funding_level));
  text('h3 a', doc.programme_name);
  card.querySelector('h3 a')!.setAttribute('href', '/p/' + encodeURIComponent(doc.programme_slug));
  text('.organisation', doc.org_name);
  text('.award', doc.benefit);
  text('.summary', doc.summary);
  text('.context', [doc.levels.length ? levelsText(doc.levels) : 'Level not stated', statesText(doc.eligible_states)].filter(Boolean).join(' · '));
  text('.deadline .meta', end ? 'Deadline ' + deadlineText(doc) : doc.open_when_checked ? 'Open when checked' : null);
  const badge = card.querySelector<HTMLElement>('[data-countdown]')!;
  badge.dataset.countdown = end ?? '';
  badge.dataset.rolling = String(doc.rolling);
  badge.dataset.reviewExpires = reviewExpiry(doc) ?? '';
  text('.opp-foot span', doc.last_checked_at ? 'Checked ' + shortDate(doc.last_checked_at) + ' against the official page' : 'Not yet re-checked since publishing');
  return card;
}
