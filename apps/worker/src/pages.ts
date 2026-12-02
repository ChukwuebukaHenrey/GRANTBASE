// Minimal server-rendered pages for /go outcomes and email links. Structure and wording only:
// visual styling is applied later from the design references (docs/11-visual-handoff.md).
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

const shell = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(title)} · Grantbase</title>
<style>body{font-family:system-ui,sans-serif;max-width:36rem;margin:2rem auto;padding:0 1rem;line-height:1.5}
.url{word-break:break-all;background:#f3f3f3;padding:.5rem}.note{color:#555;font-size:.9rem}button,.btn{padding:.6rem 1rem}</style>
</head><body>${body}<p class="note">Grantbase never charges you to find or apply for opportunities.</p></body></html>`;

export const pages = {
  interstitial: (url: string | null, reason: string, detailUrl: string) => shell('Check before you continue',
    `<h1>Check before you continue</h1><p>We couldn't confirm this opportunity's status right now (${esc(reason)}).</p>` +
    (url ? `<p>The official link is:</p><p class="url">${esc(url)}</p><p><a class="btn" href="${esc(url)}" rel="noopener noreferrer nofollow">Continue to the official site</a></p>` : '') +
    `<p><a href="${esc(detailUrl)}">Back to the listing</a></p>`),
  blocked: (reason: string) => shell('This link is no longer available',
    `<h1>This link is no longer available</h1><p>We stopped sending people to this opportunity (${esc(reason)}). ` +
    `If you have already applied or paid anyone, check the organiser's official channels.</p><p><a href="/about/verification">How we check listings</a></p>`),
  closed: (detailUrl: string) => shell('Applications have closed',
    `<h1>Applications have closed</h1><p>The deadline for this opportunity has passed.</p><p><a href="${esc(detailUrl)}">See the listing and past dates</a></p>`),
  notFound: () => shell('Not found', `<h1>Not found</h1><p>We couldn't find that page.</p><p><a href="/">Browse opportunities</a></p>`),
  message: (title: string, text: string) => shell(title, `<h1>${esc(title)}</h1><p>${esc(text)}</p><p><a href="/">Grantbase home</a></p>`),
  unsubscribeConfirm: (action: string) => shell('Unsubscribe',
    `<h1>Unsubscribe from the weekly digest?</h1><form method="post" action="${esc(action)}"><button type="submit">Yes, unsubscribe me</button></form>`),
};
