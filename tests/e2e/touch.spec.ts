// Touch targets >= 44x44 px (docs/05-screens.md Global rules; --tap-min). Checked at 360 and 320.
// Exemption: links inside running prose in <main> (WCAG 2.5.8 "inline" exception). Everything else must be 44x44,
// measured on the label for checkboxes/radios. Offenders are written to tests/e2e/artifacts/touch/.
import { test, expect, PAGES, seedSession, isolate, known, ART } from './lib/base.ts';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

async function offenders(page: any) {
  return page.evaluate(() => {
    const out: string[] = [];
    const kind = (el: HTMLElement) => (el.closest('header,footer') ? 'nav' : el.matches('input,select,textarea,summary,button') ? 'control' : 'other');
    const sel = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [tabindex]:not([tabindex="-1"])';
    for (const el of document.querySelectorAll<HTMLElement>(sel)) {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || el.hidden || el.closest('[hidden]')) continue;
      if (el.matches('.visually-hidden')) continue; // skip link: only visible on focus
      let box = el.getBoundingClientRect();
      if (el.matches('input[type=checkbox],input[type=radio]')) { const l = (el as HTMLInputElement).labels?.[0]; if (l) box = l.getBoundingClientRect(); }
      if (box.width === 0 || box.height === 0) continue;
      // Card title links are stretched over the whole card by an absolutely positioned ::after (docs/05: "the whole card is the
      // click target"): the real tap target is that pseudo-element's box.
      if (el.matches('a') && el.closest('article.card, article.opp')) {
        const pc = getComputedStyle(el, '::after');
        const pw = parseFloat(pc.width), ph = parseFloat(pc.height);
        if (pc.position === 'absolute' && pc.content !== 'none' && pw > 0 && ph > 0) box = { width: pw, height: ph } as DOMRect;
      }
      if (el.matches('a') && el.closest('main')) {
        const block = el.closest('p,li,dd,dt,q,td');
        if (block && (block.textContent ?? '').trim().length > (el.textContent ?? '').trim().length + 3) continue;
      }
      if (box.width < 44 - 0.5 || box.height < 44 - 0.5) out.push(`${kind(el)}|${el.tagName.toLowerCase()}${el.getAttribute('name') ? `[${el.getAttribute('name')}]` : ''} "${(el.textContent || (el as HTMLInputElement).placeholder || '').trim().slice(0, 28)}" ${Math.round(box.width)}x${Math.round(box.height)}`);
    }
    return out;
  });
}
const record = (project: string, name: string, list: string[]) => { mkdirSync(path.join(ART, 'touch'), { recursive: true }); writeFileSync(path.join(ART, 'touch', `${project}-${name}.json`), JSON.stringify(list, null, 2)); };

/** group:page combinations still failing on the new site (filled in after a run; QA-17 / QA-18 / QA-22 in docs/audit/QA-H2.md). */
const STILL_OPEN = new Set<string>([]);
type Group = 'nav' | 'control' | 'other';
const KNOWN: Record<Group, [string, string]> = {
  nav: ['QA-17', 'header nav and footer links are ~24px (header) / ~17px (footer) tall; spec needs >= 44x44'],
  control: ['QA-18', 'form inputs (21px), selects (19px), checkbox labels (20-24px), <summary> (24px) and the Pagefind clear button (42px wide) are below 44x44'],
  other: ['', ''],
};
function check(name: string, group: Group, open: (page: any) => Promise<void>) {
  test(`touch targets (${group}): ${name}`, async ({ page }, info) => {
    test.skip(info.project.name === 'desktop-1280', 'touch rule applies to mobile widths');
    if (KNOWN[group][0] && STILL_OPEN.has(`${group}:${name}`)) known(...KNOWN[group]);
    await open(page);
    const all = await offenders(page);
    record(info.project.name, name, all);
    const list = all.filter((x: string) => x.startsWith(group + '|'));
    expect(list, `targets below 44x44:\n${list.join('\n')}`).toEqual([]);
  });
}
const VARIANTS: Array<[string, (page: any) => Promise<void>]> = [
  ...PAGES.map((P) => [P.name, async (page: any) => { await page.goto(P.path); await page.waitForLoadState('load'); await page.waitForTimeout(300); }] as [string, (page: any) => Promise<void>]),
  ['account-signed-in', async (page: any) => { await isolate(page, true); await seedSession(page); await page.goto('/account'); await page.locator('#who').waitFor(); }],
  ['discover-filters-open', async (page: any) => { await page.goto('/discover'); await page.locator('#filters-open').click(); }],
  ['menu-open', async (page: any) => { await page.goto('/'); await page.locator('header details summary').click(); }],
  ['detail-fit', async (page: any) => { await page.goto('/p/fixture-open-scholarship'); if ((await page.locator('#fit').getAttribute('open')) === null) await page.locator('#fit summary').click(); }],
];
for (const [name, open] of VARIANTS) for (const g of ['nav', 'control', 'other'] as Group[]) check(name, g, open);
void expect;
