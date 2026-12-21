import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Globe, Mail, MapPin, Phone, Printer } from 'lucide-react';
import { copyText } from '@linearbits/shared/browser/clipboard';
import { safeEmailLink, safePhoneLink, safeWebLink } from '../../resume-parser/lib/links';
import type { ResumeMapping } from '../data/resumesApi';

const button =
  'inline-flex min-h-9 items-center gap-1.5 rounded-theme border px-3 text-[length:var(--fs-sm)] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/45';
const quiet = `${button} border-edge bg-panel text-ink2 hover:border-accent/40 hover:text-ink`;
const primary = `${button} border-accent bg-accent text-accent-contrast hover:opacity-90`;
const detail =
  'inline-flex min-w-0 items-center gap-1.5 rounded text-[length:var(--fs-sm)] text-ink2';
const detailLink = `${detail} underline-offset-2 hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/45`;

/** "https://www.linkedin.com/in/ada/" reads as "linkedin.com/in/ada". */
function linkLabel(href: string): string {
  return href.replace(/^https?:\/\/(?:www\.)?/i, '').replace(/\/$/, '');
}

function CopyLinkButton() {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async () => {
    const copied = await copyText(`${window.location.origin}${window.location.pathname}`);
    setState(copied ? 'copied' : 'failed');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState('idle'), 2500);
  };
  const Icon = state === 'copied' ? Check : Copy;
  return (
    <button type="button" className={quiet} onClick={() => void copy()}>
      <Icon className="size-4" aria-hidden />
      <span aria-live="polite">
        {state === 'copied' ? 'Link copied' : state === 'failed' ? 'Copy blocked' : 'Copy link'}
      </span>
    </button>
  );
}

/** Who this is and how to reach them, above the résumé itself. */
export function PublicResumeHeader({
  name,
  contact,
}: {
  name: string;
  contact: Partial<ResumeMapping['contact']>;
}) {
  const headline = contact.headline?.trim() || contact.tagline?.trim() || '';
  const location = contact.location?.trim() ?? '';
  const email = safeEmailLink(contact.email ?? '');
  const phone = safePhoneLink(contact.phone ?? '');
  const links = [...new Set((contact.links ?? []).map(safeWebLink))].filter(
    (href): href is string => href !== null,
  );
  return (
    <header className="mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-4 print:hidden">
      <div className="min-w-0 flex-1 basis-72">
        <h1 className="text-[1.75rem] leading-tight font-semibold text-balance text-ink">{name}</h1>
        {headline ? (
          <p className="mt-1 text-[length:var(--fs-base)] text-ink2">{headline}</p>
        ) : null}
        <address className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1.5 not-italic">
          {location ? (
            <span className={detail}>
              <MapPin className="size-4 shrink-0 text-ink3" aria-hidden />
              {location}
            </span>
          ) : null}
          {phone ? (
            <a className={detailLink} href={phone}>
              <Phone className="size-4 shrink-0 text-ink3" aria-hidden />
              {contact.phone?.trim()}
            </a>
          ) : null}
          {links.map((href) => (
            <a
              key={href}
              className={detailLink}
              href={href}
              target="_blank"
              rel="noopener noreferrer nofollow"
            >
              <Globe className="size-4 shrink-0 text-ink3" aria-hidden />
              <span className="truncate">{linkLabel(href)}</span>
            </a>
          ))}
        </address>
      </div>
      <div className="flex flex-wrap gap-2">
        {email ? (
          <a className={primary} href={email}>
            <Mail className="size-4" aria-hidden />
            Email
          </a>
        ) : null}
        <CopyLinkButton />
        <button type="button" className={quiet} onClick={() => window.print()}>
          <Printer className="size-4" aria-hidden />
          Print or save PDF
        </button>
      </div>
    </header>
  );
}
