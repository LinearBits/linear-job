import { copyToClipboard } from '@jobs/shell/apply/ai-apply/aiApplyHelpers';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { CheckIcon, CopyIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type { EmailMessage } from '@jobs/shell/hub/auto-apply/autoApplyApi';

/**
 * Inbound bodyText is stripTags(html) whenever the sender omits a text/plain
 * part, which keeps <style>/<script> contents and leaves entities encoded.
 * bodyHtml holds the original, so re-extract from it. DOMParser builds an inert
 * document: no scripts run, no subresources load, and nothing is ever handed to
 * dangerouslySetInnerHTML. textContent keeps anchor text but not its href, so
 * every link target — the scheduling link an ATS mail exists to deliver — has to
 * be written back into the text before it is thrown away.
 */
export function readableBody(m: Pick<EmailMessage, 'bodyHtml' | 'bodyText'>): string {
  if (!m.bodyHtml) return m.bodyText;
  const doc = new DOMParser().parseFromString(m.bodyHtml, 'text/html');
  doc.querySelectorAll('script, style, noscript, title, link, meta').forEach((el) => el.remove());
  doc.querySelectorAll('a[href]').forEach((el) => {
    const href = (el.getAttribute('href') ?? '').trim();
    if (!/^(https?:|mailto:)/i.test(href)) return;
    const label = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    el.textContent = label && label !== href ? `${label} (${href})` : href;
  });
  doc.querySelectorAll('br').forEach((el) => el.replaceWith('\n'));
  doc
    .querySelectorAll('p, div, tr, li, h1, h2, h3, h4, h5, h6, blockquote')
    .forEach((el) => el.append('\n'));
  const text = (doc.body?.textContent ?? '')
    .replace(/[ \t\u00a0]+/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text || m.bodyText;
}

/**
 * Splits a body into what the sender wrote and the quoted history under it
 * ("On Tue, Priya wrote:" or a trailing block of "> " lines), so a long thread
 * reads as replies, not as the same mail pasted six times.
 */
export function splitQuoted(text: string): { main: string; quoted: string } {
  const lines = text.split('\n');
  const header = lines.findIndex(
    (line, index) =>
      index > 0 &&
      (/^On .{4,200}wrote:\s*$/i.test(line.trim()) ||
        /^-{2,}\s*(Original|Forwarded) Message\s*-{2,}$/i.test(line.trim()) ||
        (/^From: .+$/.test(line.trim()) && /^(Sent|Date): /.test(lines[index + 1]?.trim() ?? ''))),
  );
  if (header > 0) {
    const main = lines.slice(0, header).join('\n').trimEnd();
    if (main.trim()) return { main, quoted: lines.slice(header).join('\n').trim() };
  }
  let start = lines.length;
  while (start > 0 && (/^\s*>/.test(lines[start - 1] ?? '') || !(lines[start - 1] ?? '').trim())) {
    start -= 1;
  }
  const quotedBlock = lines.slice(start);
  if (start > 0 && quotedBlock.some((line) => /^\s*>/.test(line))) {
    return {
      main: lines.slice(0, start).join('\n').trimEnd(),
      quoted: quotedBlock.join('\n').trim(),
    };
  }
  return { main: text, quoted: '' };
}

const URL_RE = /\bhttps?:\/\/[^\s<>()"']+[^\s<>()"'.,;:!?]/gi;

/** Plain text with its http(s) links made clickable; everything else stays text. */
export function Linkified({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(URL_RE)) {
    const index = match.index ?? 0;
    if (index > last) parts.push(text.slice(last, index));
    const href = match[0];
    parts.push(
      <a key={`${index}:${href}`} href={href} target="_blank" rel="noopener noreferrer">
        {href}
      </a>,
    );
    last = index + href.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <Fragment>{parts}</Fragment>;
}

const OTP_AFTER_KEYWORD =
  /\b(?:verification\s+code|security\s+code|one[- ]time\s+(?:code|passcode|password)|passcode|otp|confirm(?:ation)?\s+code|pin\s+code|enter\s+(?:this|the)\s+code)\b[^\dA-Za-z]{0,24}(\d{4,8})\b/i;
const OTP_BEFORE_KEYWORD =
  /\b(\d{4,8})\b\s+(?:is\s+your\s+(?:verification|security|one[- ]time|login|sign[- ]in)\s+code)\b/i;

export function extractOtpCode(text: string | undefined): string | null {
  if (!text) return null;
  const after = OTP_AFTER_KEYWORD.exec(text);
  if (after?.[1]) return after[1];
  const before = OTP_BEFORE_KEYWORD.exec(text);
  return before?.[1] ?? null;
}

export function OtpCopyChip({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <button
      tabIndex={0}
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        void copyToClipboard(code).then((ok) => {
          setBlocked(!ok);
          if (!ok) return;
          setCopied(true);
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => setCopied(false), 1800);
        });
      }}
      aria-label={
        copied
          ? `Copied verification code ${code}`
          : blocked
            ? `Copy blocked. The verification code is ${code}`
            : `Copy verification code ${code}`
      }
      className={cn('mx-chip font-mono tabular-nums', copied && 'text-good')}
      data-hue="emerald"
    >
      {copied ? (
        <CheckIcon className="h-3 w-3" aria-hidden />
      ) : (
        <CopyIcon className="h-3 w-3" aria-hidden />
      )}
      {copied ? `Copied ${code}` : blocked ? `Copy blocked: ${code}` : `Copy ${code}`}
    </button>
  );
}

/** "Today, 7:31 PM", "Yesterday, 9:02 AM", else "Nov 15, 7:31 PM" (the year only when it is not this year). */
export function messageTime(iso: string, now = new Date()): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime();
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  const t = at.getTime();
  if (t >= yesterday && t < tomorrow) {
    const time = at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    return `${t >= today ? 'Today' : 'Yesterday'}, ${time}`;
  }
  const sameYear = at.getFullYear() === now.getFullYear();
  return at.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** "Tue 8:00 AM" within a week, else "Nov 22". */
export function shortWhen(iso: string, now = new Date()): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const days = (at.getTime() - now.getTime()) / 86_400_000;
  if (days >= 0 && days < 6.5) {
    return at.toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  }
  return at.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** "Priya Shah" when the mail named its sender, else the address. */
export function senderLabel(name: string | undefined, address: string | undefined): string {
  return name?.trim() || address || '';
}

/**
 * Why a send, reply, or forward did not go out, in words a reader can act on.
 * The API answers with operator text ("mail not configured", "apply inbox
 * provider health is unavailable"), and the client turns every 5xx into a
 * generic "something went wrong" — neither tells the reader that nothing was
 * sent, or whether trying again will help.
 */
export function mailSendErrorText(err: unknown): string {
  const status =
    typeof err === 'object' &&
    err !== null &&
    typeof (err as { status?: unknown }).status === 'number'
      ? (err as { status: number }).status
      : -1;
  const raw = err instanceof Error ? err.message.trim() : '';
  const lower = raw.toLowerCase();
  if (status === 501 || lower.includes('mail not configured')) {
    return 'Sending mail isn’t available right now, so nothing was sent.';
  }
  if (lower.includes('daily email limit')) {
    return 'You’ve reached today’s sending limit. Try again tomorrow.';
  }
  // Any other 429 is the per-minute request limiter, not the daily cap.
  if (status === 429) return 'Too many tries in a row. Wait a minute, then send again.';
  if (lower.includes('enable your apply inbox')) {
    return 'Set up your apply address first, then send again.';
  }
  if (lower.includes('no reply address')) {
    return 'This conversation has no address to reply to.';
  }
  if (lower.includes('invalid recipient')) return 'That recipient address doesn’t look right.';
  if (lower.includes('cannot send to an apply inbox')) {
    return 'That’s an apply address. Send to the employer’s own address instead.';
  }
  if (lower.includes('account email') || lower.includes('add an email address')) return raw;
  if (lower.includes('application not found')) {
    return 'That role is no longer in your pipeline. Pick another role or none.';
  }
  if (status === 404 && /^(?:thread |message )?not found$/.test(lower)) {
    return 'This conversation is no longer available.';
  }
  if (status === 0) return raw || 'You’re offline. Nothing was sent.';
  if (status >= 500) return 'Mail couldn’t be sent just now, so nothing went out. Try again soon.';
  // Anything else is the server's own short refusal: keep it, as a sentence.
  return raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : 'Could not send.';
}
