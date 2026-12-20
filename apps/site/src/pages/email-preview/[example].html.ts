import type { APIRoute, InferGetStaticPropsType } from 'astro';
import signInTemplate from '../../../../../emails/supabase-magic-link.html?raw';
import { rows, deps, origin } from '../../../../../scripts/email-samples.ts';
import { buildEmail } from '../../../../../packages/distribution/src/emails.ts';
import { escapeHtml } from '../../../../../packages/distribution/src/index.ts';

export function getStaticPaths() {
  if (process.env.SITE_ORIGIN !== 'https://grantbase-staging.pages.dev') return [];
  const choices = [
    ['daily','Daily digest',7],['weekly','Weekly digest',5],['reminder','Reminder',2],
    ['confirm','Daily opt-in',8],['confirm-weekly','Weekly opt-in',1],['correction','Correction',3],
    ['withdrawal','Withdrawal',4],['report','Sponsor report',6],['sign-in','Sign in',9]
  ] as const;
  return choices.map(([example,,id])=>({params:{example},props:{choices,id}}));
}

// Generate the email as its own static document. Only use fixed build-time fixtures here.
export const GET: APIRoute<InferGetStaticPropsType<typeof getStaticPaths>> = async ({ props, params }) => {
  const { choices, id } = props;
  const mail = id === 9 ? {
    subject: 'Sign in to Grantbase',
    html: signInTemplate.replaceAll('{{ .SiteURL }}', origin).replaceAll('{{ .Token }}', '483621').replaceAll('{{ .TokenHash }}','example'),
    text: 'Enter the sample code 483621 on Grantbase or use your sign-in link. Never share either one. If you did not request this email, ignore it.'
  } : await buildEmail(rows.find(r=>r.id===id)!,deps);
  const copy = id !== 9 ? '' : `<details class="setup"><summary>Get the Supabase template</summary>
    <p>Use this HTML for both Magic Link and Confirm signup. Set the subject to “Sign in to Grantbase”.</p>
    <textarea id="template" aria-label="Supabase email HTML" rows="5" readonly>${escapeHtml(signInTemplate)}</textarea>
    <button type="button" id="copy-template">Copy HTML</button> <span role="status"></span>
    <script defer src="/email/copy-template.js"></script></details>`;
  const header = `<nav aria-label="Example emails" class="controls">
    <div class="top"><strong>Grantbase <span>Mail previews</span></strong><a href="/email/grantbase.png" download="Grantbase.png">Save logo ↓</a></div>
    <div class="choices">${choices.map(([path,name])=>`<a ${path===params.example?'aria-current="page"':''} href="/email-preview/${path}">${name}</a>`).join('')}</div>
    <div class="subject"><b>Subject</b> ${escapeHtml(mail.subject)}</div>
    <details><summary>${id===9?"Plain text summary":"Plain text"}</summary><pre>${escapeHtml(mail.text.replace(/https?:\/\/[^\s]+/g,'[example link]'))}</pre></details>
    ${copy}
    <p id="sample">Sample content only. Email actions are disabled in this preview.</p></nav>`;
  const styles = `<meta name="robots" content="noindex,nofollow"><style>
  .controls{max-width:600px;margin:auto;padding:22px 16px 4px;color:#142c25;font:15px/1.45 Arial,sans-serif}
  .top,.choices{display:flex;align-items:center;gap:6px;flex-wrap:wrap}.top{justify-content:space-between;margin-bottom:14px}
  .top strong{font-size:21px;letter-spacing:-1px}.top span{margin-left:6px;font-weight:400;letter-spacing:-.35px}
  .controls a{color:inherit}.choices a{display:inline-flex;align-items:center;min-height:42px;padding:0 13px;border:1px solid #869b91;border-radius:32px;text-decoration:none}
  .choices a:hover,.choices [aria-current]{color:#142c25;background:#c9f36b;border-color:#142c25}
  .setup textarea{width:100%;box-sizing:border-box;display:block;white-space:pre;overflow:auto}
  .setup button{background:#c9f36b;color:#142c25;border:0;border-radius:24px;padding:14px 18px;margin:10px 0;cursor:pointer;font-weight:bold}
  .subject{margin-top:18px}.subject b{margin-right:7px}
  .controls p{font-size:14px;margin:0 0 10px}.controls pre{white-space:pre-wrap;overflow-wrap:anywhere}.controls summary{cursor:pointer;padding:10px 0}
  #sample:target{background:#e9b6a2;color:#142c25;padding:8px;border-radius:6px}
  @media(prefers-color-scheme:dark){body{background:#0b1916!important}.controls{color:#f5f3e9}}
  </style>`;
  // Keep authentication, billing, unsubscribe and example listing links inert.
  const html = mail.html.replaceAll('src="'+origin+'/email/', 'src="/email/')
    .replace(/href="[^"]*"/g,'href="#sample"')
    .replace('</head>',styles+'</head>')
    .replace(/<body[^>]*>/, tag=>tag+header);
  return new Response(html, {headers: {'Content-Type': 'text/html; charset=utf-8'}});
};
