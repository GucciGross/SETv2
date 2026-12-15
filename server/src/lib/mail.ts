import { config } from '../config.js';

/**
 * Outbound mail. Primary transport is the ForwardEmail REST API
 * (https://forwardemail.net — POST /v1/emails, Basic auth with the API key as
 * username); plain SMTP via nodemailer is the fallback, and with neither
 * configured callers get { sent: false } and typically log the link instead.
 */

export interface MailInput {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface MailResult {
  sent: boolean;
  provider?: 'forwardemail' | 'smtp';
  error?: string;
}

export async function sendMail(input: MailInput): Promise<MailResult> {
  if (config.forwardEmail.apiKey) {
    try {
      // API key as Basic-auth username with empty password, per ForwardEmail docs
      const auth = Buffer.from(`${config.forwardEmail.apiKey}:`).toString('base64');
      const res = await fetch('https://api.forwardemail.net/v1/emails', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Basic ${auth}` },
        body: JSON.stringify({
          from: config.forwardEmail.from,
          to: input.to,
          subject: input.subject,
          text: input.text,
          ...(input.html ? { html: input.html } : {}),
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (res.ok) return { sent: true, provider: 'forwardemail' };
      // Truncate hard and strip any body echo: provider error bodies have been
      // observed to reflect the submitted email (including reset/setup links),
      // and a log must never carry a live credential link.
      const detail = (await res.text().catch(() => '')).slice(0, 120).replace(/token=[0-9a-zA-Z._-]+/g, 'token=[redacted]');
      console.error(`[mail] forwardemail error ${res.status}: ${detail}`);
    } catch (e: any) {
      console.error(`[mail] forwardemail request failed: ${e.message}`);
    }
  }
  if (config.smtp.host) {
    try {
      const nodemailer = await import('nodemailer');
      const transport = nodemailer.createTransport({
        host: config.smtp.host,
        port: config.smtp.port,
        auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
      });
      await transport.sendMail({ from: config.smtp.from, to: input.to, subject: input.subject, text: input.text, html: input.html });
      return { sent: true, provider: 'smtp' };
    } catch (e: any) {
      console.error(`[mail] smtp failed: ${e.message}`);
    }
  }
  return { sent: false };
}

/** Shared email sheet. All copy is plain text; blank lines separate paragraphs. */
export function htmlEmail(title: string, bodyText: string, cta?: { label: string; url: string }): string {
  const escape = (text: string) => text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
  // Keep valid destinations byte-for-byte (including self-hosted HTTP), never normalize tokens.
  const url = cta && /^https?:\/\//i.test(cta.url) && !/[\s\\\u0000-\u001f\u007f]/.test(cta.url) && URL.canParse(cta.url)
    ? escape(cta.url) : undefined;
  const heading = escape(title);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${heading}</title></head>
<body style="margin:0;padding:0;background:#f5f5f2;color:#202120;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">
  <div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;mso-hide:all;">${heading}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f5f5f2"><tr><td align="center" style="padding:24px 12px;">
    <!--[if mso]><table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="max-width:560px;table-layout:fixed;background:#ffffff;color:#202120;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;border:1px solid #deded8;word-wrap:break-word;overflow-wrap:anywhere;word-break:break-word;">
      <tr><td style="padding:20px 24px;border-bottom:1px solid #deded8;font-size:13px;font-weight:700;letter-spacing:1px;">SET</td></tr>
      <tr><td style="padding:28px 24px 0;"><h1 style="margin:0;font-size:26px;line-height:1.25;font-weight:600;">${heading}</h1></td></tr>
      <tr><td style="padding:20px 24px 8px;font-size:16px;line-height:1.6;">${bodyText.split(/\r?\n\r?\n/).map((paragraph) => `<p style="margin:0 0 16px;">${escape(paragraph).replace(/\r?\n/g, '<br>')}</p>`).join('')}</td></tr>
      ${url && cta
        ? `<tr><td style="padding:0 24px 24px;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="#202120" style="background:#202120;border-radius:4px;mso-padding-alt:12px 20px;"><a href="${url}" style="display:inline-block;padding:12px 20px;border:1px solid #202120;border-radius:4px;background:#202120;color:#ffffff;font-size:16px;line-height:1.4;font-weight:600;text-decoration:none;">${escape(cta.label)}</a></td></tr></table>
          <p style="margin:16px 0 0;font-size:14px;line-height:1.6;color:#595b56;word-break:break-all;overflow-wrap:anywhere;">Or paste this link: ${url}</p>
        </td></tr>` : ''}
      <tr><td style="padding:20px 24px;border-top:1px solid #deded8;font-size:12px;line-height:1.6;color:#595b56;">Sent by SET — Strategic Enablement Toolkit</td></tr>
    </table>
    <!--[if mso]></td></tr></table><![endif]-->
  </td></tr></table>
</body></html>`;
}
