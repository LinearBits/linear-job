import { useEffect, useRef, useState } from 'react';
import { CheckIcon, CopyIcon, MailIcon, PrinterIcon } from 'lucide-react';
import { copyText } from '@linearbits/shared/browser/clipboard';
import { safeEmailLink } from '../../resume-parser/lib/links';
import type { ResumeMapping } from '../data/resumesApi';

const button =
  'inline-flex min-h-9 items-center gap-1.5 rounded-theme border px-3 text-[length:var(--fs-sm)] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/45';
const quiet = `${button} border-edge bg-panel text-ink2 hover:border-accent/40 hover:text-ink`;
const primary = `${button} border-accent bg-accent text-accent-contrast hover:opacity-90`;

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
  const Icon = state === 'copied' ? CheckIcon : CopyIcon;
  return (
    <button tabIndex={0} type="button" className={quiet} onClick={() => void copy()}>
      <Icon className="size-4" aria-hidden />
      <span aria-live="polite">
        {state === 'copied' ? 'Link copied' : state === 'failed' ? 'Copy blocked' : 'Copy link'}
      </span>
    </button>
  );
}

/** Whose résumé this is and what a reader can do with it. The résumé holds the rest. */
export function PublicResumeHeader({
  name,
  contact,
}: {
  name: string;
  contact: Partial<ResumeMapping['contact']>;
}) {
  const about = [contact.headline?.trim() || contact.tagline?.trim(), contact.location?.trim()]
    .filter(Boolean)
    .join(' · ');
  const email = safeEmailLink(contact.email ?? '');
  return (
    <header className="mb-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 print:hidden">
      <div className="min-w-0 flex-1 basis-72">
        <h1 className="text-[length:var(--fs-xl)] leading-tight font-semibold text-balance text-ink">
          {name}
        </h1>
        {about ? <p className="mt-0.5 text-[length:var(--fs-sm)] text-ink2">{about}</p> : null}
        <p className="mt-1.5 text-[length:var(--fs-xs)] text-ink3">
          Underlined terms open a short explanation and questions to ask.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {email ? (
          <a className={primary} href={email}>
            <MailIcon className="size-4" aria-hidden />
            Email
          </a>
        ) : null}
        <CopyLinkButton />
        <button tabIndex={0} type="button" className={quiet} onClick={() => window.print()}>
          <PrinterIcon className="size-4" aria-hidden />
          Print or save PDF
        </button>
      </div>
    </header>
  );
}
