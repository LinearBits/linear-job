/** Encoded length mail clients reliably accept in a `mailto:` link (Outlook is the tightest). */
export const MAILTO_MAX_LENGTH = 2000;

export interface MailtoLink {
  href: string;
  /** True when the body had to be shortened to fit the link. */
  truncated: boolean;
}

function buildMailto(to: string, subject: string | undefined, body: string): string {
  const params = new URLSearchParams();
  if (subject) params.set('subject', subject);
  params.set('body', body);
  return `mailto:${to}?${params.toString().replace(/\+/g, '%20')}`;
}

/** A `mailto:` link whose encoded length fits {@link MAILTO_MAX_LENGTH}. */
export function mailtoLink(input: {
  to?: string | undefined;
  subject?: string | undefined;
  body: string;
}): MailtoLink {
  const to = (input.to ?? '').replace(/[\s?&#]/g, '');
  const full = buildMailto(to, input.subject, input.body);
  if (full.length <= MAILTO_MAX_LENGTH) return { href: full, truncated: false };
  let low = 0;
  let high = input.body.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (
      buildMailto(to, input.subject, `${input.body.slice(0, mid)}…`).length <= MAILTO_MAX_LENGTH
    ) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return { href: buildMailto(to, input.subject, `${input.body.slice(0, low)}…`), truncated: true };
}
