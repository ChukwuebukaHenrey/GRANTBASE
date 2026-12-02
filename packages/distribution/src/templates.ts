// Email templates: copy deck + structure. Visual values are SLOTS to be filled from the design references
// (docs/11-visual-handoff.md). Email clients ignore CSS variables, so tokens are inlined at render time.
// {{var}} is escaped; {{{var}}} is a pre-built fragment produced by emails.ts (already escaped).

export const EMAIL_TOKENS = {
  brand: '#1F4E79',        // SLOT color.brand.primary
  text: '#1A1A1A',         // SLOT color.text.primary
  muted: '#5C5C5C',        // SLOT color.text.secondary
  surface: '#FFFFFF',      // SLOT color.surface.default
  canvas: '#F4F5F7',       // SLOT color.surface.canvas
  warn: '#8A4B00',         // SLOT color.status.warning.text
  font: "-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif",  // SLOT font.family.body
  logoUrl: 'https://grantbase.ng/email/logo.png',                       // SLOT asset.logo.email (PNG, 2x, ≤ 20 KB)
};

const T = EMAIL_TOKENS;
const button = (href: string, label: string) =>
  `<a href="${href}" style="display:inline-block;background:${T.brand};color:#fff;text-decoration:none;padding:12px 20px;border-radius:6px;font-weight:600">${label}</a>`;

/** Shared layout. `footer` differs for transactional (service) and marketing mail. */
export const layout = (body: string, footer: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Grantbase</title></head>
<body style="margin:0;background:${T.canvas};font-family:${T.font};color:${T.text}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:${T.surface};border-radius:8px">
<tr><td style="padding:24px 24px 0"><img src="${T.logoUrl}" alt="Grantbase" height="28" style="display:block;border:0"></td></tr>
<tr><td style="padding:16px 24px 24px;font-size:16px;line-height:1.5">${body}</td></tr>
<tr><td style="padding:16px 24px 24px;border-top:1px solid #e5e5e5;font-size:13px;line-height:1.5;color:${T.muted}">${footer}
<p style="margin:8px 0 0"><strong>Grantbase never charges you</strong> to find or apply for an opportunity. If anyone asks you to pay to apply, report it to us.</p>
<p style="margin:8px 0 0">Grantbase · Owerri, Imo State, Nigeria</p></td></tr>
</table></td></tr></table></body></html>`;

const serviceFooter = `<p style="margin:0">You are getting this because you saved this opportunity on Grantbase and turned on reminders.
<a href="{{manage_url}}" style="color:${T.muted}">Manage reminders</a>.</p>`;
const marketingFooter = `<p style="margin:0">You subscribed to the Grantbase weekly digest. <a href="{{unsubscribe_url}}" style="color:${T.muted}">Unsubscribe</a> in one click.</p>`;
const textFooter = '\n\n—\nGrantbase never charges you to find or apply for an opportunity. If anyone asks you to pay to apply, report it to us.\nGrantbase · Owerri, Imo State, Nigeria';

export const TEMPLATES: Record<string, { priority: string; subject: string; html: string; text: string }> = {
  subscribe_confirm: {
    priority: 'P0',
    subject: 'Confirm your Grantbase weekly digest',
    html: layout(`<h1 style="font-size:20px;margin:0 0 12px">Confirm your subscription</h1>
<p>Tap the button to start getting the Grantbase weekly digest: new scholarships, internships, fellowships and competitions, plus what closes soon.</p>
<p style="margin:24px 0">${button('{{confirm_url}}', 'Confirm subscription')}</p>
<p style="color:${T.muted};font-size:14px">If you didn't ask for this, ignore this email. Nothing happens unless you confirm. The link works for 7 days.</p>`,
      `<p style="margin:0">You are getting this one email because someone entered this address on grantbase.ng.</p>`),
    text: `Confirm your Grantbase weekly digest\n\nOpen this link to confirm: {{confirm_url}}\n\nIf you didn't ask for this, ignore this email. Nothing happens unless you confirm. The link works for 7 days.${textFooter}`,
  },
  deadline_reminder: {
    priority: 'P1',
    subject: '{{days_phrase}}: {{title}} ({{label}})',
    html: layout(`<p style="font-size:14px;color:${T.warn};margin:0 0 4px;font-weight:600">{{days_phrase}}</p>
<h1 style="font-size:20px;margin:0 0 12px">{{title}}</h1>
<p style="margin:0 0 4px">{{label}}</p>
<p style="margin:0 0 16px"><strong>Deadline:</strong> {{deadline}}</p>
<p>Check the official page before you apply. Requirements can change, and the organiser's page is the final word.</p>
<p style="margin:24px 0">${button('{{go_url}}', 'Open the official page')}</p>
<p><a href="{{page_url}}" style="color:${T.brand}">See the Grantbase listing</a></p>`, serviceFooter),
    text: `{{days_phrase}}: {{title}} ({{label}})\nDeadline: {{deadline}}\n\nCheck the official page before you apply: {{go_url}}\nGrantbase listing: {{page_url}}\n\nManage reminders: {{manage_url}}${textFooter}`,
  },
  cycle_corrected: {
    priority: 'P1',
    subject: 'Updated: {{title}} — please re-check the details',
    html: layout(`<h1 style="font-size:20px;margin:0 0 12px">We updated an opportunity you saved</h1>
<p><strong>{{title}}</strong> ({{label}}) has changed since you saved it. The deadline or the official link may be different.</p>
<p><strong>Deadline now:</strong> {{deadline}}</p>
<p style="margin:24px 0">${button('{{page_url}}', 'See what changed')}</p>`, serviceFooter),
    text: `We updated an opportunity you saved.\n\n{{title}} ({{label}}) has changed. The deadline or the official link may be different.\nDeadline now: {{deadline}}\n\nSee what changed: {{page_url}}\n\nManage reminders: {{manage_url}}${textFooter}`,
  },
  cycle_withdrawn: {
    priority: 'P1',
    subject: 'Removed: {{title}} is no longer listed',
    html: layout(`<h1 style="font-size:20px;margin:0 0 12px">We removed an opportunity you saved</h1>
<p><strong>{{title}}</strong> ({{label}}) is no longer on Grantbase. We remove listings when we can't confirm them with the organiser, or when they may not be genuine.</p>
<p><strong>Do not pay anyone</strong> who contacts you about this opportunity. If you have already applied, check the organiser's official website or email directly, not links sent to you.</p>
<p><a href="{{site_origin}}/about/verification" style="color:${T.brand}">How we check listings</a></p>`, serviceFooter),
    text: `We removed an opportunity you saved.\n\n{{title}} ({{label}}) is no longer on Grantbase. We remove listings when we can't confirm them with the organiser, or when they may not be genuine.\n\nDo not pay anyone who contacts you about it. If you already applied, check the organiser's official website directly.\n\nHow we check listings: {{site_origin}}/about/verification${textFooter}`,
  },
  weekly_digest: {
    priority: 'P3',
    subject: '{{new_count}} new opportunities, {{closing_count}} closing this week',
    html: layout(`<h1 style="font-size:20px;margin:0 0 4px">This week on Grantbase</h1>
<p style="color:${T.muted};margin:0 0 16px">{{week_label}}</p>
<h2 style="font-size:16px;margin:16px 0 8px">Closing in the next 7 days</h2>{{{closing_html}}}
<h2 style="font-size:16px;margin:24px 0 8px">New this week</h2>{{{new_html}}}
<p style="margin:24px 0">${button('{{site_origin}}/browse', 'Browse all opportunities')}</p>
{{{sponsor_html}}}`, marketingFooter),
    text: `This week on Grantbase ({{week_label}})\n\nCLOSING IN THE NEXT 7 DAYS\n{{{closing_text}}}\n\nNEW THIS WEEK\n{{{new_text}}}\n\nBrowse all: {{site_origin}}/browse\n{{{sponsor_text}}}\nUnsubscribe: {{unsubscribe_url}}${textFooter}`,
  },
  sponsor_report: {
    priority: 'P2',
    subject: 'Campaign report: {{campaign_name}} ({{period}})',
    html: layout(`<h1 style="font-size:20px;margin:0 0 12px">Your Grantbase campaign report</h1>
<p><strong>{{campaign_name}}</strong>, {{period}}</p>{{{metrics_html}}}
<p style="font-size:14px;color:${T.muted}">How we count: impressions are page and email renders; clicks are filtered to remove link scanners, previews, bots and repeat taps within 10 seconds. We do not report applications or conversions, because we can't see them.</p>
<p><a href="{{report_url}}" style="color:${T.brand}">Full report and definitions</a></p>`,
      `<p style="margin:0">Sent to the billing contact for this campaign. Questions: reply to this email.</p>`),
    text: `Your Grantbase campaign report\n{{campaign_name}}, {{period}}\n\n{{{metrics_text}}}\n\nClicks exclude link scanners, previews, bots and repeat taps within 10 seconds. We do not report applications or conversions.\nFull report: {{report_url}}${textFooter}`,
  },
};
