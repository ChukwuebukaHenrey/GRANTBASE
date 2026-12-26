import { cyclePath } from '../../../../packages/catalogue/src/routes.ts';
import { listingBoundary, reviewExpiry } from '../../../../packages/catalogue/src/index.ts';
import type { DirectoryRow } from '../lib/directory';
import { cardFacts } from '../lib/card-facts';

// The template is an SSR OpportunityCard. Populate text nodes only: never parse catalogue fields as HTML.
export function resultCard(template: HTMLTemplateElement, doc: DirectoryRow, artwork?: HTMLTemplateElement) {
  const card = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
  const facts = cardFacts(doc);
  Object.assign(card.dataset, {
    cycle: doc.cycle_id, type: doc.type, version: doc.version_id, slug: doc.programme_slug,
  });
  const text = (selector: string, content?: string | null, child?: string) => {
    const node = card.querySelector(selector)!;
    if (content) (child ? node.querySelector(child)! : node).textContent = content;
    else node.remove();
  };
  if (artwork) card.querySelector('.result-mark')!.replaceChildren(artwork.content.cloneNode(true));
  else card.querySelector('.result-mark')!.remove();
  text('.type-name', facts.type);
  text('.mode', facts.format);
  text('.danger', doc.free === false ? 'Application fee' : null);
  text('.cost', doc.free ? 'Free to apply' : null);
  text('.outline', facts.funding);
  text('h3 a', doc.programme_name);
  card.querySelector('h3 a')!.setAttribute('href', cyclePath(doc));
  text('.organisation', doc.org_name);
  text('.summary', facts.summary);
  text('.context', facts.context);
  text('.award', doc.benefit, 'span');
  text('.fee-note', doc.fee_note, 'span');
  text('.deadline .meta', facts.deadline);
  const badge = card.querySelector<HTMLElement>('[data-countdown]')!;
  badge.dataset.countdown = listingBoundary(doc) ?? '';
  badge.dataset.rolling = String(doc.rolling);
  badge.dataset.reviewExpires = reviewExpiry(doc) ?? '';
  text('.opp-foot span', facts.checked);
  return card;
}
