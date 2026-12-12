/**
 * Shared HTML helpers for transactional emails.
 */

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const LOGO_URL = 'https://app.pollean.com/logos/Pollean-Wordmark-White.png';
const SYMBOL_URL = 'https://app.pollean.com/logos/Pollean-Symbol-Gold.png';
const BRAND_GOLD = '#ffc15e';
const BRAND_GOLD_DEEP = '#e0a53a';
const CHARCOAL = '#2e2e2e';
const TEXT = '#2e2e2e';
const MUTED = '#6b6b6b';
const BORDER = '#eadfcb';
const BG = '#f3e6c8';
const CARD = '#fffdf8';
const CREAM = '#fff4dc';

export type EmailDetailRow = {
  label: string;
  value: string;
};

export type BrandedEmailContent = {
  preheader?: string;
  title: string;
  greeting?: string;
  paragraphs: string[];
  details?: EmailDetailRow[];
  highlight?: { label: string; value: string };
  ctaLabel?: string;
  ctaUrl?: string;
  footerNote?: string;
};

function renderHeader(): string {
  return `
          <tr>
            <td style="height:8px;background:${BRAND_GOLD};font-size:0;line-height:0;">&nbsp;</td>
          </tr>
          <tr>
            <td style="padding:22px 32px 20px;text-align:center;background:${CHARCOAL};">
              <table role="presentation" cellpadding="0" cellspacing="0" align="center" style="margin:0 auto;">
                <tr>
                  <td style="padding-right:10px;vertical-align:middle;">
                    <img src="${SYMBOL_URL}" alt="" width="30" height="30" style="display:block;width:30px;height:30px;border:0;">
                  </td>
                  <td style="vertical-align:middle;">
                    <img src="${LOGO_URL}" alt="Pollean" width="136" height="auto" style="display:block;max-width:136px;height:auto;border:0;">
                  </td>
                </tr>
              </table>
            </td>
          </tr>`;
}

function renderDetails(rows: EmailDetailRow[]): string {
  const body = rows
    .map(
      (row, index) => `
                <tr>
                  <td style="padding:11px 0;${index < rows.length - 1 ? `border-bottom:1px solid ${BORDER};` : ''}font-family:Arial,Helvetica,sans-serif;font-size:13px;color:${MUTED};width:42%;vertical-align:top;">
                    ${escapeHtml(row.label)}
                  </td>
                  <td style="padding:11px 0;${index < rows.length - 1 ? `border-bottom:1px solid ${BORDER};` : ''}font-family:Arial,Helvetica,sans-serif;font-size:14px;color:${CHARCOAL};font-weight:700;text-align:right;vertical-align:top;">
                    ${row.value}
                  </td>
                </tr>`
    )
    .join('');

  return `
              <p style="margin:0 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:${BRAND_GOLD_DEEP};font-weight:700;text-align:center;">
                Details
              </p>
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;background:${CREAM};border:1px solid ${BRAND_GOLD};border-left:6px solid ${BRAND_GOLD};border-radius:10px;">
                <tr>
                  <td style="padding:8px 16px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                      ${body}
                    </table>
                  </td>
                </tr>
              </table>`;
}

/**
 * Pollean-branded transactional email (table layout for client compatibility).
 * Pass already-escaped HTML in paragraphs, or plain text (escaped here for greeting only).
 */
export function renderBrandedEmail(content: BrandedEmailContent): { html: string; text: string } {
  const safeTitle = escapeHtml(content.title);
  const safeGreeting = content.greeting ? escapeHtml(content.greeting) : null;
  const safePreheader = escapeHtml(content.preheader || content.title);
  const safeFooter = escapeHtml(
    content.footerNote ||
      "If you didn't request this, you can ignore this email."
  );
  const hasCta = Boolean(content.ctaLabel && content.ctaUrl);
  const safeCta = content.ctaLabel ? escapeHtml(content.ctaLabel) : '';
  const safeUrl = content.ctaUrl ? escapeHtml(content.ctaUrl) : '';

  const paragraphHtml = content.paragraphs
    .map(
      (p) =>
        `<p style="margin:0 0 16px;font-size:15px;line-height:1.55;color:${TEXT};">${p}</p>`
    )
    .join('');

  const highlightHtml = content.highlight
    ? `
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 20px;">
                <tr>
                  <td style="background:${BRAND_GOLD};border:1px solid ${BRAND_GOLD_DEEP};border-radius:10px;padding:20px 16px;text-align:center;">
                    <p style="margin:0 0 6px;font-family:Arial,Helvetica,sans-serif;font-size:12px;letter-spacing:0.06em;text-transform:uppercase;color:${CHARCOAL};font-weight:700;">
                      ${escapeHtml(content.highlight.label)}
                    </p>
                    <p style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:30px;line-height:1.2;font-weight:800;color:${CHARCOAL};">
                      ${escapeHtml(content.highlight.value)}
                    </p>
                  </td>
                </tr>
              </table>`
    : '';

  const detailsHtml = content.details?.length ? renderDetails(content.details) : '';

  const ctaHtml = hasCta
    ? `
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 24px;">
                <tr>
                  <td align="center">
                    <table role="presentation" cellpadding="0" cellspacing="0" align="center" style="margin:0 auto;">
                      <tr>
                        <td style="border-radius:8px;background:${CHARCOAL};">
                          <a href="${safeUrl}" style="display:inline-block;padding:14px 28px;font-family:Arial,Helvetica,sans-serif;font-size:15px;font-weight:700;color:${BRAND_GOLD};text-decoration:none;">
                            ${safeCta}
                          </a>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.5;color:${MUTED};text-align:center;">
                Or copy and paste this link into your browser:
              </p>
              <p style="margin:0 0 20px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.5;word-break:break-all;color:${CHARCOAL};background:${CREAM};border:1px solid ${BORDER};border-radius:6px;padding:12px;text-align:center;">
                ${safeUrl}
              </p>`
    : '';

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="light">
  <title>${safeTitle}</title>
</head>
<body style="margin:0;padding:0;background:${BG};">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">
    ${safePreheader}
  </div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BG};padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:${CARD};border:1px solid ${BRAND_GOLD_DEEP};border-radius:12px;overflow:hidden;">
          ${renderHeader()}
          <tr>
            <td style="padding:28px 32px 8px;background:${CARD};">
              <p style="margin:0 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:${BRAND_GOLD_DEEP};font-weight:700;">
                Pollean
              </p>
              <h1 style="margin:0 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:24px;line-height:1.3;color:${CHARCOAL};font-weight:800;">
                ${safeTitle}
              </h1>
              <div style="width:56px;height:4px;background:${BRAND_GOLD};border-radius:4px;margin:0 0 20px;"></div>
              ${
                safeGreeting
                  ? `<p style="margin:0 0 16px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:${TEXT};">Hello ${safeGreeting},</p>`
                  : ''
              }
              <div style="font-family:Arial,Helvetica,sans-serif;">
                ${paragraphHtml}
              </div>
              ${highlightHtml}
              ${detailsHtml}
              ${ctaHtml}
              <p style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.5;color:${MUTED};text-align:center;">
                ${safeFooter}
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:20px 32px 24px;background:${CHARCOAL};">
              <p style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.5;color:${BRAND_GOLD};text-align:center;font-weight:700;">
                Pollean · <a href="https://app.pollean.com" style="color:${BRAND_GOLD};">app.pollean.com</a>
              </p>
              <p style="margin:8px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:1.4;color:#d7d0c4;text-align:center;">
                This is an automated message. Please do not reply to this email.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const textParts = [
    content.title,
    '',
    content.greeting ? `Hello ${content.greeting},` : null,
    '',
    ...content.paragraphs.map((p) => p.replace(/<[^>]*>/g, '')),
    content.highlight ? `${content.highlight.label}: ${content.highlight.value}` : null,
    ...(content.details || []).map((row) => `${row.label}: ${row.value.replace(/<[^>]*>/g, '')}`),
    '',
    hasCta ? `${content.ctaLabel}: ${content.ctaUrl}` : null,
    '',
    content.footerNote || "If you didn't request this, you can ignore this email.",
    '',
    'Pollean — https://app.pollean.com',
  ].filter((line) => line !== null) as string[];

  return { html, text: textParts.join('\n') };
}
