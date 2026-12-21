// Email clients can strip <style>. Inline the site's colours, type and spacing,
// then enhance the same single column with responsive and dark-mode styles.
// {{var}} is escaped by render(). Triple braces are for safe fragments only.
import { escapeHtml } from './index.ts';

export const EMAIL_TOKENS = {
  brand: '#142C25', accent: '#C9F36B', clay: '#E9B6A2', text: '#171B18', muted: '#53635A',
  surface: '#FFFFFF', canvas: '#F5F3E9', rule: '#DCD8C8', warn: '#8E1F0B', sponsored: '#FCF1EC',
  font: 'Helvetica Neue,Helvetica,Arial,sans-serif',
};
const T = EMAIL_TOKENS;
const table = 'role="presentation" border="0" cellpadding="0" cellspacing="0"';
const linkStyle = `display:inline-block;padding:10px 0;font-size:16px;line-height:24px;font-weight:bold;color:${T.brand};text-decoration:underline;text-underline-offset:4px`;
export const link = (href: string, label: string) => `<a href="${href}" class="link" style="${linkStyle}">${label}</a>`;
const button = (href: string, label: string) =>
  `<table ${table} style="margin:24px 0 6px"><tr><td class="cta" bgcolor="${T.brand}" style="border-radius:30px;mso-padding-alt:14px 24px">
  <a href="${href}" class="cta" style="display:inline-block;padding:14px 24px;background-color:${T.brand};color:#FFFFFF;font-size:16px;line-height:24px;font-weight:bold;text-decoration:none;border-radius:30px">${label} &nbsp;→</a>
  </td></tr></table>`;
const heading = (text: string) => `<h1 class="title" style="font-size:42px;line-height:46px;letter-spacing:-1.7px;margin:0 0 16px">${text}</h1>`;
const paragraph = (text: string) => `<p style="margin:12px 0 0">${text}</p>`;
const badge = (text: string, colour: string) =>
  `<span style="display:inline-block;padding:5px 12px;border-radius:20px;background-color:${colour};color:${T.brand};font-size:14px;line-height:20px;letter-spacing:0;font-weight:bold;vertical-align:middle">${text}</span>`;

type Illustration = 'digest' | 'reminder' | 'confirm' | 'update' | 'report';
interface Layout { edition: string; preview: string; illustration: Illustration; body: string; footer: string }
const layout = ({ edition, preview, illustration, body, footer }: Layout) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">
<meta name="x-apple-disable-message-reformatting"><title>Grantbase · ${edition}</title>
<style>
:root{color-scheme:light dark;supported-color-schemes:light dark}
table,td{mso-table-lspace:0pt;mso-table-rspace:0pt}
a:focus{outline:3px solid currentColor;outline-offset:3px}
a.cta:focus{outline-color:${T.brand}}
a.link:hover,a.link:focus{color:#316943!important;text-decoration-thickness:2px!important}
a.cta:hover,a.cta:focus{color:${T.brand}!important;background-color:${T.accent}!important}
@media only screen and (max-width:600px){
  .outer{padding:0!important}.sheet,.mast,.foot{border-radius:0!important}
  .gutter{padding-left:20px!important;padding-right:20px!important}
  .content{padding-top:26px!important;padding-bottom:26px!important}
  .title{font-size:33px!important;line-height:36px!important;letter-spacing:-1px!important}
  .brand{font-size:20px!important}.mark{width:38px!important;height:38px!important}
}
@media (prefers-color-scheme:dark){
  .canvas{background-color:#0b1916!important}
  .sheet{background-color:#172e28!important;color:#f4f7ee!important}
  .foot,.panel{background-color:#223e36!important}
  .muted,.foot{color:#bfd2c5!important}
  .link{color:${T.accent}!important}.fee{color:#ffc0ac!important}
  .rule{border-color:#39594d!important}.sponsor{background-color:#382e28!important}
  .cta{background-color:${T.accent}!important;color:${T.brand}!important}
  a.cta:focus{outline-color:${T.accent}}
  a.link:hover,a.link:focus{color:#fff!important}
  a.cta:hover,a.cta:focus{background-color:#fff!important}
}
</style></head>
<body class="canvas" style="margin:0;padding:0;background-color:${T.canvas};-webkit-text-size-adjust:100%">
<div aria-hidden="true" style="display:none;max-height:0;opacity:0;overflow:hidden;mso-hide:all">${preview}</div>
<table ${table} width="100%" class="canvas" bgcolor="${T.canvas}"><tr>
<td align="center" class="outer" style="padding:28px 12px">
<!--[if mso]><table ${table} width="600"><tr><td><![endif]-->
<table ${table} width="100%" bgcolor="${T.surface}" class="sheet" style="table-layout:fixed;max-width:600px;border-radius:24px;color:${T.text};font-family:${T.font};overflow-wrap:anywhere;word-wrap:break-word">
<tr><td class="mast gutter" bgcolor="${T.brand}" style="padding:14px 36px;border-radius:24px 24px 0 0">
<table ${table} width="100%"><tr>
<td style="white-space:nowrap"><a href="{{site_origin}}/" class="brand" style="display:inline-block;color:#FFFFFF;font-weight:bold;font-size:23px;letter-spacing:-1px;line-height:44px;text-decoration:none"><img src="{{site_origin}}/email/grantbase.png" alt="" class="mark" width="44" height="44" style="border:0;vertical-align:middle;margin-right:3px">Grantbase</a></td>
<td align="right" style="padding-left:12px;color:${T.accent};font-size:14px;line-height:18px;font-weight:bold">${edition}</td>
</tr></table></td></tr>
<tr><td bgcolor="${T.canvas}"><img src="{{site_origin}}/email/${illustration}.jpg" width="600" alt="" style="display:block;width:100%;max-width:600px;height:auto;border:0"></td></tr>
<tr><td class="gutter content" style="padding:34px 36px;font-size:17px;line-height:26px">${body}</td></tr>
<tr><td class="gutter foot rule" bgcolor="#F5F8F1" style="padding:24px 36px;border-top:1px solid ${T.rule};border-radius:0 0 24px 24px;font-size:14px;line-height:21px;color:${T.muted}">
${footer}
<p style="margin:12px 0 0"><strong>Grantbase never charges you</strong> to find or apply for an opportunity. Check any fees directly with the organiser.</p>
<p style="margin:12px 0 0">Grantbase · Owerri, Imo State, Nigeria</p>
</td></tr></table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;

const textFooter = '\n\n—\nGrantbase never charges you to find or apply for an opportunity. Check any fees directly with the organiser.\nGrantbase · Owerri, Imo State, Nigeria';
const serviceFooter = `<p style="margin:0">{{service_reason}}</p>${link('{{manage_url}}', 'Manage reminders')}`;
const serviceText = `\n\n{{service_reason}}\nManage reminders: {{manage_url}}${textFooter}`;
const savedLink = link('{{site_origin}}/saved', 'Saved opportunities');
const savedText = 'Saved opportunities: {{site_origin}}/saved';
const gap = '<span aria-hidden="true">&nbsp; &nbsp; </span>';

export function feeHtml(text: string, required: boolean): string {
  if (!text) return '';
  return `<p class="${required ? 'fee' : 'muted'}" style="margin:6px 0;color:${required ? T.warn : T.muted};font-size:15px;line-height:22px;font-weight:${required ? 'bold' : 'normal'}">${escapeHtml(text)}</p>`;
}

interface Item { title: string; label: string; deadline: string; fee: string; required: boolean; page?: string; official?: string }
export function digestItem({ title, label, deadline, fee, required, page, official }: Item): string {
  const action = (url: string, text: string) =>
    `<a href="${escapeHtml(url)}" class="link" aria-label="${text} for ${escapeHtml(title)}" style="${linkStyle}">${text}</a>`;
  return `<div class="rule" style="padding:20px 0 10px;border-bottom:1px solid ${T.rule}">
    <h3 style="margin:0;font-size:22px;line-height:27px;letter-spacing:-.5px">${escapeHtml(title)}</h3>
    <p class="muted" style="margin:4px 0 8px;color:${T.muted};font-size:16px;line-height:23px">${escapeHtml(label)}</p>
    <p style="margin:0;font-size:16px;line-height:23px">${escapeHtml(deadline).replace(/\d{2}:\d{2} WAT/, '<span style="white-space:nowrap">$&</span>')}</p>
    ${feeHtml(fee, required)}
    ${page ? action(page, 'View details') : ''}${page && official ? gap : ''}${official ? action(official, 'Official page →') : ''}
  </div>`;
}

export function digestSection(title: string, items: string[], urgent: boolean): string {
  return items.length ? `<h2 style="margin:30px 0 0;font-size:27px;line-height:34px;letter-spacing:-.8px">${escapeHtml(title)} &nbsp;${badge(String(items.length), urgent ? T.clay : T.accent)}</h2>${items.join('')}` : '';
}

export function sponsorHtml(name: string, line: string, url: string): string {
  return `<table ${table} width="100%" style="margin-top:24px"><tr><td class="sponsor" bgcolor="${T.sponsored}" style="padding:18px 22px;border-radius:16px">
  <p style="margin:0;font-size:14px;font-weight:bold">Sponsored</p>
  ${link(escapeHtml(url), escapeHtml(name) + ' →')}
  <p style="margin:0;font-size:16px;line-height:24px">${escapeHtml(line)}</p></td></tr></table>`;
}

export function metricsHtml(rows: [string, string][]): string {
  return `<table aria-label="Campaign metrics" width="100%" cellpadding="0" cellspacing="0" style="margin:22px 0;border-collapse:collapse;font-size:16px;line-height:24px">
  ${rows.map(([name, value]) => `<tr><th class="rule" scope="row" align="left" style="padding:14px 10px 14px 0;border-bottom:1px solid ${T.rule};font-weight:normal">${escapeHtml(name)}</th>
  <td class="rule" align="right" style="padding:14px 0;border-bottom:1px solid ${T.rule};font-size:22px;font-weight:bold">${escapeHtml(value)}</td></tr>`).join('')}</table>`;
}

const facts = `<table ${table} width="100%" style="margin:20px 0"><tr><td class="panel" bgcolor="${T.canvas}" style="padding:18px 20px;border-radius:16px;font-size:16px;line-height:24px">
  <p style="margin:0"><strong>Deadline</strong><br>{{deadline}}</p>{{{fee_html}}}</td></tr></table>`;
const previewNotice = 'You requested this one-time staging preview. Your subscription preferences have not changed.';
const digest = (frequency: 'daily' | 'weekly', preview = false) => ({
  priority: 'P3',
  subject: (preview ? '[TEST PREVIEW] ' : '') + '{{summary}}',
  html: layout({
    edition: '{{edition}}', preview: '{{first_item}}', illustration: 'digest',
    body: heading(preview ? 'TEST PREVIEW · Daily digest' : `Your ${frequency} digest`) +
      paragraph('Open a listing to check eligibility or save it for later.') +
      '{{{closing_html}}}{{{new_html}}}' +
      button('{{site_origin}}/discover', 'Browse opportunities') +
      savedLink + gap + link('{{site_origin}}/calendar', 'Calendar') + '{{{sponsor_html}}}',
    footer: preview ? paragraph(previewNotice) : `<p style="margin:0">You subscribed to the Grantbase ${frequency} digest.</p>${link('{{unsubscribe_url}}', 'Unsubscribe from the digest')}`,
  }),
  text: `${preview ? 'TEST PREVIEW · ' : ''}Your Grantbase ${frequency} digest · {{edition}}\n{{summary}}\n{{closing_text}}{{new_text}}
Browse opportunities: {{site_origin}}/discover
${savedText}
Calendar: {{site_origin}}/calendar
{{sponsor_text}}
${preview ? previewNotice : `You subscribed to the Grantbase ${frequency} digest.\nUnsubscribe: {{unsubscribe_url}}`}${textFooter}`,
});

export const DAILY_PREVIEW = digest('daily', true);

export const TEMPLATES: Record<string, { priority: string; subject: string; html: string; text: string }> = {
  daily_digest: digest('daily'),
  weekly_digest: digest('weekly'),
  subscribe_confirm: {
    priority: 'P0',
    subject: 'Confirm your Grantbase {{frequency}} digest',
    html: layout({
      edition: 'Subscription', illustration: 'confirm',
      preview: 'One step left. Open the link within 7 days to confirm your email address.',
      body: heading('Confirm your {{frequency}} digest') +
        paragraph('Get new opportunities and upcoming deadlines in your inbox. Open the link below, then confirm your choice on Grantbase.') +
        button('{{confirm_url}}', 'Confirm subscription') +
        paragraph('The link works for 7 days. If you didn’t request this digest, you can ignore this email.'),
      footer: '<p style="margin:0">Someone entered this email address on Grantbase to request the {{frequency}} digest.</p>',
    }),
    text: `Confirm your Grantbase {{frequency}} digest

Get new opportunities and upcoming deadlines in your inbox.
Open this link and confirm your choice on Grantbase: {{confirm_url}}

The link works for 7 days. If you didn’t request this digest, you can ignore this email.${textFooter}`,
  },
  deadline_reminder: {
    priority: 'P1',
    subject: '{{days_phrase}}: {{title}} ({{label}})',
    html: layout({
      edition: 'Deadline reminder', preview: 'Deadline · {{deadline}}. Check the requirements before you apply.', illustration: 'reminder',
      body: `<p style="margin:0 0 14px">${badge('{{days_phrase}}', T.clay)}</p>` + heading('{{title}}') +
        paragraph('{{label}}') + facts + paragraph('Check the latest requirements on the organiser’s website before you apply.') +
        button('{{go_url}}', '{{action}}') + '{{{listing_html}}}' + savedLink,
      footer: serviceFooter,
    }),
    text: `{{days_phrase}}: {{title}} ({{label}})
Deadline: {{deadline}}{{fee_text}}

Check the latest requirements on the organiser’s website before you apply.
{{action}}: {{go_url}}
{{listing_text}}${savedText}${serviceText}`,
  },
  cycle_corrected: {
    priority: 'P1',
    subject: 'Updated: {{title}}',
    html: layout({
      edition: 'Listing update', preview: 'Check the deadline and official link again before applying.', illustration: 'update',
      body: heading('A saved listing changed') + paragraph('<strong>{{title}}</strong> · {{label}}') + facts +
        paragraph('We updated this listing. Check the deadline and the organiser’s link again before applying.') +
        button('{{page_url}}', 'Review the listing') + savedLink,
      footer: serviceFooter,
    }),
    text: `We updated an opportunity you saved.

{{title}} ({{label}})
Deadline now: {{deadline}}{{fee_text}}

Check the deadline and the organiser’s link again before applying.
Review the listing: {{page_url}}
${savedText}${serviceText}`,
  },
  cycle_withdrawn: {
    priority: 'P1',
    subject: 'Removed: {{title}}',
    html: layout({
      edition: 'Safety notice', preview: 'Do not pay anyone who contacts you about this listing.', illustration: 'update',
      body: heading('We removed a saved listing') + paragraph('<strong>{{title}}</strong> ({{label}}) is no longer listed on Grantbase.') +
        paragraph('<strong>Do not pay anyone</strong> who contacts you about this opportunity. If you already applied, visit the organiser’s website directly. Avoid links sent to you.') +
        button('{{site_origin}}/about/verification', 'How we check listings') + savedLink,
      footer: serviceFooter,
    }),
    text: `We removed an opportunity you saved.

{{title}} ({{label}}) is no longer listed on Grantbase.

Do not pay anyone who contacts you about this opportunity. If you already applied, visit the organiser’s website directly. Avoid links sent to you.

How we check listings: {{site_origin}}/about/verification
${savedText}${serviceText}`,
  },
  sponsor_report: {
    priority: 'P2',
    subject: 'Campaign report: {{campaign_name}}',
    html: layout({
      edition: 'Campaign report', preview: 'Your results for {{period}}, with definitions for each metric.', illustration: 'report',
      body: heading('{{campaign_name}}') + paragraph('{{period}}') + '{{{metrics_html}}}' +
        paragraph('Impressions count page and email renders. We filter out link scanners, previews, bots and repeat taps within 10 seconds. We can’t see applications or conversions.') +
        button('{{report_url}}', 'Full report and definitions'),
      footer: '<p style="margin:0">Sent to the billing contact for this campaign.</p>',
    }),
    text: `Your Grantbase campaign report
{{campaign_name}}, {{period}}

{{metrics_text}}

Impressions count page and email renders. Clicks exclude link scanners, previews, bots and repeat taps within 10 seconds. We can’t see applications or conversions.
Full report and definitions: {{report_url}}

Sent to the billing contact for this campaign.${textFooter}`,
  },
};
