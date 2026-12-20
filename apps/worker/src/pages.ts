// Script-free pages for application checks and email links. No external requests.
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

const shell = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(title)} · Grantbase</title>
<style>
*{box-sizing:border-box}
body{font:1.08rem/1.5 system-ui,sans-serif;color:#142c25;background:#faf9f3;text-align:center;margin:0;padding:26px 16px}
a{color:inherit;text-underline-offset:4px}
.brand,button,.btn{display:inline-block;border-radius:60px;color:white;background:#142c25;font:inherit;font-weight:600;letter-spacing:-.025em;text-decoration:none;cursor:pointer;border:0;padding:14px 24px}
.brand{font-size:1.4rem;line-height:1.15;letter-spacing:-.06em;padding:12px 26px}
.brand span{color:#c9f36b}
main{max-width:40rem;margin:clamp(32px,8vh,90px) auto 24px;background:white;border-radius:36px;padding:8px clamp(20px,5vw,52px) 30px;overflow-wrap:anywhere}
svg{width:148px;display:block;margin:18px auto}
h1{font-size:clamp(2rem,5vw,3.1rem);letter-spacing:-.05em;line-height:1.07;margin:18px auto 24px;text-wrap:balance}
.url{background:#f3f5ed;border-radius:14px;padding:14px}
.note{font-size:.95rem;color:#445e53}
button,.btn{transition:background .18s,color .18s}
button:hover,.btn:hover{background:#c9f36b;color:#142c25}
:focus-visible{outline:3px solid #1955ac;outline-offset:4px}
@media(prefers-reduced-motion:no-preference){svg{animation:arrival .34s ease-out}@keyframes arrival{from{transform:translateY(-8px) rotate(-10deg)}}}
</style>
</head><body><a class="brand" href="/"><span aria-hidden="true">✳ </span>Grantbase</a>
<main>
<svg aria-hidden="true" viewBox="0 0 160 130" fill="none" stroke="#142c25" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
<g transform="rotate(-9 80 65)">
<rect x="30" y="22" width="100" height="87" rx="18" fill="#93cefa"/>
<path d="M30 49h100M48 36h1m11 0h1m11 0h1"/>
<path d="M71 91q11 10 22 0m-26-24v10m28-10v10" stroke-width="5"/>
</g><path d="m132 5 5 16 15 5-15 5-5 17-6-17-15-5 15-5Z" fill="#ffdf79"/><path d="m10 81 9 3m-4 16 6-7m7 16 1-10"/>
</svg>
${body}</main><p class="note">Grantbase never charges you to find or apply for opportunities.</p></body></html>`;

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
  subscriptionConfirm: (token: string, digest: string) => shell('Confirm your subscription',
    `<h1>Confirm your ${esc(digest)} subscription</h1><form method="post" action="/confirm"><input type="hidden" name="token" value="${esc(token)}"><button type="submit">Confirm subscription</button></form>`),
  unsubscribeConfirm: (action: string, digest: string) => shell('Unsubscribe',
    `<h1>Unsubscribe from the ${esc(digest)}?</h1><form method="post" action="${esc(action)}"><button type="submit">Yes, unsubscribe me</button></form>`),
};
