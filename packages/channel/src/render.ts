import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import type { Card, CardItem } from './types.ts';
import { citron, clay, forest, illustration, ivory } from './artwork.ts';

function asset(path: string) {
  return readFileSync(new URL('../../../apps/site/public/' + path, import.meta.url));
}

// Stack Sans Headline, SIL OFL 1.1. See apps/site/public/fonts/OFL-stack-sans-headline.txt.
const fonts = [400, 600].map(weight => `
  @font-face {font-family: Stack; font-weight:${weight};
    src:url(data:font/woff2;base64,${asset('fonts/stack-sans-headline-latin-' + weight + '-normal.woff2').toString('base64')}) format("woff2")}`
).join('');

// Both lockups use the site's symbol and the self-hosted family.
const symbol = asset('brand/grantbase-symbol-dark.svg');
const lightSymbol = Buffer.from(symbol.toString().replace('#F5F3E9', forest).replace('#C9F36B', '#7baa25'));
function mark(lightPaper = false) {
  const data = (lightPaper ? lightSymbol : symbol).toString('base64');
  return `<img alt="" src="data:image/svg+xml;base64,${data}">`;
}
function lockup(lightPaper = false) {
  return `<div class="lockup">${mark(lightPaper)}Grantbase</div>`;
}
const watermark = lockup();
const logo = lockup(true);

// Dynamic fields are only ever HTML text nodes. No scripts, remote fonts or network images.
function escape(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

const styles = `
  ${fonts}
  * {box-sizing:border-box; margin:0; flex-shrink:0}
  body {font:400 40px/1.16 Stack, sans-serif; color:${forest}; letter-spacing:-.02em; overflow-wrap:anywhere}
  img {display:block}
  main {--paper:${ivory}; --color:${forest}; --accent:${citron}; height:100vh; display:flex; flex-direction:column; background:var(--paper)}
  .deadline {--color:${clay}; --accent:${forest}}
  header,.lede {background:var(--color); color:var(--paper)}
  .deadline header,.deadline .lede {color:${forest}}
  header {height:300px; padding:48px 68px; display:flex; flex-direction:column; justify-content:space-between; position:relative}
  header svg {position:absolute; right:30px; top:0; width:500px}
  .name {display:flex; align-items:center; gap:38px}
  .lockup {display:flex; align-items:center; font-weight:600; font-size:49px; letter-spacing:-.04em; line-height:1; margin-left:-.12em}
  .lockup img {width:1.4em; transform:translateY(-.04em)}
  .deadline header svg {top:16px; width:460px}
  .sample {font-size:31px; font-weight:600; letter-spacing:.07em; color:${forest}; background:${ivory}; padding:7px 13px 6px; border:2px solid currentColor}
  .label {font-weight:600; text-transform:uppercase; font-size:32px; letter-spacing:.06em}
  header .label {color:var(--accent); display:flex; flex-direction:column; gap:18px}
  header .label::before {content:""; width:86px; height:7px; background:currentColor}
  .lede {display:flex; flex-direction:column; justify-content:center; flex-grow:1; padding:0 68px 48px}
  .headline {font-size:calc(50px + 76px * var(--fit)); font-weight:600; letter-spacing:-.035em; line-height:1.05; text-wrap:balance}
  .benefit {margin-top:24px; font-size:calc(40px + 24px * var(--fit)); text-wrap:pretty}
  .drop .benefit {color:${citron}}
  .detail {padding:36px 68px; display:flex; flex-direction:column; justify-content:center; flex-grow:1}
  .detail .label {margin-bottom:18px}
  ul {list-style:none; padding:0; font-size:calc(39px + 12px * var(--fit))}
  li {display:flex; gap:22px}
  li + li {margin-top:8px}
  li::before {content:""; width:.32em; height:.32em; margin-top:.43em; background:${forest}; border-radius:50%; flex:none}
  .cutoff {background:${citron}; padding:30px 68px; display:flex; align-items:center; gap:32px}
  .date {text-wrap:balance; font-size:calc(45px + 20px * var(--fit)); font-weight:600; letter-spacing:-.035em; flex-shrink:1}
  .deadline .date {font-size:calc(64px + 46px * var(--fit)); line-height:1; letter-spacing:-.04em}
  .deadline .story {padding:40px 68px; flex-grow:1; display:flex; flex-direction:column; justify-content:center}
  .deadline .headline {font-size:calc(48px + 42px * var(--fit))}
  .deadline .benefit {margin-top:18px; font-size:calc(40px + 15px * var(--fit))}
  .deadline .detail {margin:0 68px; padding:32px 0; border-top:3px solid ${forest}}
  footer {display:flex; flex-wrap:wrap; gap:8px 32px; justify-content:space-between; align-items:center;
    background:${forest}; color:${ivory}; padding:32px 68px 38px; font-size:37px}
  footer div {max-width:100%}
  footer b {margin-right:7px; color:${citron}; font-weight:600}
  .roundup header {height:292px; padding:32px 68px}
  .roundup header svg {width:446px; top:12px}
  .roundup h1 {color:${citron}; font-size:78px; letter-spacing:-.035em; line-height:1; font-weight:600}
  .entry {margin:0 64px; padding:25px 0; display:grid; grid-template-columns:100px 1fr; align-items:center; flex-grow:1}
  .entry:last-child {padding-bottom:42px}
  .entry + .entry {border-top:3px solid ${forest}}
  .number {align-self:start; margin-top:2px; font-size:42px; font-weight:600; width:74px; line-height:74px; border-radius:50%; background:${citron}; text-align:center}
  .entry h2 {font-size:calc(44px + 32px * var(--fit)); line-height:1.04; font-weight:600; letter-spacing:-.03em; text-wrap:pretty}
  .entry p {margin-top:9px; font-size:calc(38px + 12px * var(--fit))}
  .entry .criteria {text-wrap:pretty; font-size:calc(35px + 8px * var(--fit))}
  .compact .criteria span {display:none}
  .entry .by {font-size:calc(36px + 9px * var(--fit)); font-weight:600; margin-top:17px}
  .entry .source {font-size:calc(36px + 4px * var(--fit)); color:#45584d}
  .avatar,.banner {background:${forest}; display:flex; align-items:center; height:100vh}
  .avatar {justify-content:center}
  .avatar img {width:76%; transform:translate(10.417%, -3.125%)}
  .watermark .lockup {font-size:123px; color:${ivory}; margin:auto}
  .watermark {display:flex; height:100vh}
  .banner {padding:0 86px; position:relative}
  .banner .lockup {color:${ivory}; font-size:66px; margin-bottom:48px}
  .banner h1 {color:${ivory}; font-size:92px; line-height:1.03; letter-spacing:-.035em; font-weight:600}
  .banner span {color:${citron}}
  .banner svg {position:absolute; width:720px; right:24px}
`;

// Wrap between the complete date and the time or date-only qualifier.
function deadline(value: string) {
  const groups = /(?:[A-Z][a-z]{2} )?\d{1,2} [A-Z][a-z]{2,3} \d{4},?|\d{1,2}:\d{2} WAT|\(time not stated\)/g;
  return escape(value).replace(groups, group => group.replaceAll(' ', '&nbsp;'));
}

function single(item: CardItem, reminder: boolean) {
  const story = `<h1 class="headline">${escape(item.title)}</h1><p class="benefit">${escape(item.benefit)}</p>`;
  const date = `<p class="date">${deadline(item.deadline)}</p>`;
  return `<section class="lede">${reminder ? date : story}</section>
    ${reminder ? '<section class="story">' + story + '</section>' : ''}
    <section class="detail"><p class="label">Who can apply</p>
      <ul>${item.eligibility.map(value => '<li>' + escape(value) + '</li>').join('')}</ul>
    </section>
    ${reminder ? '' : '<section class="cutoff"><p class="label">Deadline</p>' + date + '</section>'}
    <footer><div><b>Source</b> ${escape(item.source)}</div><div>Checked ${escape(item.checked)}</div></footer>`;
}

function entry(item: CardItem, index: number) {
  return `<section class="entry"><div class="number">0${index + 1}</div>
    <div><h2>${escape(item.title)}</h2><p>${escape(item.benefit)}</p>
      <p class="criteria">${escape(item.eligibility[0])}<span>${item.eligibility.slice(1).map(s => ' · ' + escape(s)).join('')}</span></p>
      <p class="by">Deadline &nbsp;${deadline(item.deadline)}</p>
      <p class="source">Source &nbsp;${escape(item.source)}</p>
    </div></section>`;
}

async function prepare(page: Page, width: number, height: number, content: string) {
  await page.setViewportSize({width, height});
  await page.setContent(`<!doctype html><html lang="en"><head>
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'">
    <style>${styles}</style></head><body>${content}</body></html>`);
  await page.evaluate(async () => {
    await Promise.all([document.fonts.load('600 40px Stack'), document.fonts.load('400 40px Stack'),
      ...Array.from(document.images, image => image.decode())]);
    await document.fonts.ready;
  });
}

async function png(page: Page, omitBackground = false) {
  const result = await page.screenshot({type:'png', scale:'css', omitBackground});
  if (result.length >= 500_000) throw new Error('PNG exceeds the channel size limit');
  return result;
}

export async function renderCard(page: Page, card: Card): Promise<Buffer> {
  const {kind, items, demo} = card;
  if (kind === 'roundup' ? ![2, 3].includes(items.length) :
      !['drop', 'deadline'].includes(kind) || items.length !== 1) throw new Error('Invalid card kind or item count');
  const label = kind === 'roundup' ? '<h1>Weekly<br>roundup</h1>' :
    '<p class="label">' + (kind === 'deadline' ? 'Deadline reminder' : 'Opportunity drop') + '</p>';
  await prepare(page, 1080, 1350, `<main class="${kind}"><header>
    <div class="name">${kind === 'deadline' ? logo : watermark}${demo ? '<span class="sample">SAMPLE</span>' : ''}</div>
    ${label}${illustration(kind)}</header>
    ${kind === 'roundup' ? items.map(entry).join('') : single(items[0], kind === 'deadline')}
  </main>`);

  // With no clipping or shrinking containers, the scroll extent includes all
  // lines. Seek the largest type that fits, bounded by phone-readable minima.
  const fits = await page.evaluate(() => {
    const sheet = document.querySelector('main')!;
    const test = (fit: number) => {
      sheet.style.setProperty('--fit', String(fit));
      return sheet.scrollHeight <= sheet.clientHeight && sheet.scrollWidth <= sheet.clientWidth;
    };
    if (!test(0)) {
      if (!sheet.classList.contains('roundup')) return false;
      sheet.classList.add('compact'); // Retain the audience here and the entry requirement in the caption.
      if (!test(0)) return false;
    }
    if (!test(1)) {
      let low = 0, high = 1;
      for (let n = 0; n < 10; n++) {
        const mid = (low + high) / 2;
        if (test(mid)) low = mid;
        else high = mid;
      }
      return test(low);
    }
    return true;
  });
  if (!fits) throw new Error('Card content does not fit at readable size');
  return png(page);
}

export async function renderBrand(page: Page, kind: 'avatar' | 'banner' | 'watermark'): Promise<Buffer> {
  if (kind === 'avatar') {
    await prepare(page, 1080, 1080, `<div class="avatar">${mark()}</div>`);
  } else if (kind === 'banner') {
    await prepare(page, 1500, 600, `<div class="banner"><div>${watermark}
      <h1>Scholarships,<br><span>checked at<br>the source.</span></h1></div>${illustration('drop')}</div>`);
  } else {
    await prepare(page, 848, 192, `<div class="watermark">${watermark}</div>`);
  }
  return png(page, kind === 'watermark');
}
