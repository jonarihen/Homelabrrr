// One self-contained template for notice previews, queued notifications,
// confirmation codes and test mail. No network requests or external fonts.
import { renderNotice } from './noticeMarkdown.ts';
import { portalLink } from './portalLink.ts';

export interface Message { title: string; body?: string; notice?: boolean; facts?: [string, string][]; url?: string; reason: string; settings?: boolean }

// The backend image contains only backend/. Keep these inline values in sync
// with aaris-tokens.css via mailTemplate.test.ts.
const bg = '#0e1014';
const panel = '#12151a';
const ink = '#e9ecef';
const muted = '#8b939e';
const line = '#232830';
const accent = '#ff5a1f';
const sans = "'Archivo',system-ui,-apple-system,'Segoe UI',sans-serif";
const mono = "'IBM Plex Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";
const label = `font-family:${mono};font-size:11px;letter-spacing:1px;text-transform:uppercase`;
const link = `color:${accent};text-decoration:underline`;
const list = 'margin:0 0 14px;padding-left:22px';
const noticeStyles = {
  link_open: link,
  paragraph_open: 'margin:0 0 14px',
  heading_open: `margin:0 0 10px;color:${ink};font-size:17px;font-weight:700;line-height:1.35`,
  bullet_list_open: list,
  ordered_list_open: list,
};

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function factsTable(facts: [string, string][]) {
  if (!facts.length) return '';
  const rows = facts.map(([key, value]) => `<tr>
<th scope="row" align="left" valign="top" style="${label};font-weight:400;color:${muted};width:32%;padding:8px 12px;border-top:1px solid ${line}">${escapeHtml(key)}</th>
<td style="font-family:${mono};font-size:13px;color:${ink};padding:8px 12px;border-top:1px solid ${line}">${escapeHtml(value)}</td>
</tr>`).join('');
  return `<table width="100%" cellpadding="0" cellspacing="0" bgcolor="${bg}" style="table-layout:fixed;border-collapse:collapse;border:1px solid ${line};margin-bottom:16px">${rows}</table>`;
}

function portalButton(url?: string) {
  if (!url) return '';
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:4px 0 0">
<tr><td bgcolor="${accent}" style="background-color:${accent}">
<a href="${escapeHtml(url)}" style="${label};display:inline-block;padding:11px 16px;font-weight:700;text-decoration:none;color:${bg}">Open in the portal</a>
</td></tr></table>`;
}

// `settings: false` leaves out the link to the notification settings, for mail
// that is not a notification.
export function render({ title, body = '', notice = false, facts = [], url, reason, settings = true }: Message) {
  const cleanTitle = title.replace(/\s+/g, ' ').trim().slice(0, 200);
  const manage = settings ? portalLink('/account/notifications') : undefined;
  const footer = `${reason}${manage ? ' Change what you get in your' : ''}`;
  const formatted = notice ? renderNotice(body, noticeStyles) : null;
  const text = [
    cleanTitle, formatted?.text ?? body, facts.map(([label, value]) => `${label}: ${value}`).join('\n'), url ? `Open in the portal: ${url}` : '',
    `--\n${footer}${manage ? ` notification settings: ${manage}` : ''}`,
  ].filter(Boolean).join('\n\n');
  const bodyHtml = formatted?.html ?? (body ? `<p style="margin:0 0 14px">${escapeHtml(body).replace(/\n/g, '<br>')}</p>` : '');
  const kind = notice ? 'Notice' : settings ? 'Notification' : '';
  const html = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
</head>
<body bgcolor="${bg}" style="margin:0;padding:0;background-color:${bg};color:${ink}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${bg}" style="table-layout:fixed">
<tr><td align="center" style="padding:20px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${panel}" style="max-width:560px;table-layout:fixed;background-color:${panel};border:1px solid ${line};color:${ink};font-family:${sans};word-wrap:break-word;overflow-wrap:anywhere">
<tr><td style="padding:14px 20px;border-bottom:1px solid ${line}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
<tr><td width="28" height="28" align="center" aria-hidden="true" style="border:1px solid ${accent};font-size:0;line-height:0">
<span style="display:block;width:14px;height:9px;border:1px solid ${accent}"></span>
<span style="display:block;width:2px;height:3px;background-color:${accent}"></span>
<span style="display:block;width:8px;height:1px;background-color:${accent}"></span>
</td>
<td style="padding-left:10px;font-family:${sans};color:${ink};font-size:14px;font-weight:900;letter-spacing:.5px;text-transform:uppercase">Homelabrrr</td>
<td align="right" style="${label};color:${muted}">${kind}</td></tr>
</table>
</td></tr>
<tr><td style="padding:20px;font-family:${sans};color:${ink};font-size:15px;line-height:1.55">
<h1 style="margin:0 0 16px;font-size:21px;font-weight:800;line-height:1.25;color:${ink}">${escapeHtml(cleanTitle)}</h1>
${bodyHtml}${factsTable(facts)}${portalButton(url)}
</td></tr>
<tr><td style="padding:14px 20px;border-top:1px solid ${line};font-family:${sans};font-size:12px;line-height:1.6;color:${muted}">
${escapeHtml(footer)}${manage ? ` <a href="${escapeHtml(manage)}" style="${link}">notification settings</a>.` : ''}
</td></tr>
</table>
</td></tr>
</table>
</body></html>`;
  return { subject: `[Homelabrrr] ${cleanTitle}`, text, html };
}
