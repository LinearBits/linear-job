import type { ReactNode } from 'react';
import {
  BadgeCheckIcon,
  Building2Icon,
  CalendarClockIcon,
  HashIcon,
  MailIcon,
  PhoneIcon,
  SignpostIcon,
  SparklesIcon,
  UserRoundIcon,
  type LucideIcon,
} from 'lucide-react';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import type { NoteFactKey } from './applicationNotes';

/** How the stored apply method reads; `manual` and blank say nothing about the channel. */
export const APPLY_METHOD_LABEL: Partial<Record<NonNullable<Application['applyMethod']>, string>> =
  {
    assisted: 'Companion assist',
    external: 'Employer site',
    email: 'Email',
    internal: 'LinearBits',
    ai: 'AI Apply',
  };

/* The detail sheet's section frame (applicationDetail.css), for sections with their own header. */
export const DETAIL_SECTION = 'ad-section grid gap-2.5 border-t border-[var(--jobs-hairline)] pt-5';
export const DETAIL_LIST = 'divide-y divide-[var(--jobs-hairline)] text-[length:var(--fs-xs)]';
export const DETAIL_ROW = 'py-1.5 first:pt-0 last:pb-0';

/** Facts a note can carry that the application has no field for, in reading order. */
export const NOTE_ONLY_FACTS: readonly { key: NoteFactKey; icon: LucideIcon }[] = [
  { key: 'contact', icon: UserRoundIcon },
  { key: 'email', icon: MailIcon },
  { key: 'phone', icon: PhoneIcon },
  { key: 'reference', icon: HashIcon },
  { key: 'level', icon: SignpostIcon },
  { key: 'team', icon: Building2Icon },
  { key: 'deadline', icon: CalendarClockIcon },
  { key: 'source', icon: SparklesIcon },
  { key: 'verified', icon: BadgeCheckIcon },
];

export function Section({
  title,
  icon: Icon,
  actions,
  children,
}: {
  title: string;
  icon?: LucideIcon;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      data-application-section={title}
      tabIndex={-1}
      className="ad-section border-t border-[var(--jobs-hairline)] pt-5"
    >
      <div className="ad-section__head">
        <h3 className="ad-section__title">
          {Icon ? <Icon aria-hidden /> : null}
          {title}
        </h3>
        {actions ? <div className="flex flex-wrap items-center gap-1.5">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

/** Shorter tab names for sections whose heading is long. */
export const SECTION_TAB_LABELS: Record<string, string> = {
  'Employer portal': 'Portal',
  'Contacts & follow-ups': 'Contacts',
  'Interview prep': 'Prep',
};

/** The nearest ancestor that scrolls (the sheet body, or the split pane's detail column). */
export function scrollParent(node: HTMLElement | null): HTMLElement | null {
  let parent = node?.parentElement ?? null;
  while (parent && !/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) {
    parent = parent.parentElement;
  }
  return parent;
}

export function exactDate(iso: string | null | undefined): string | undefined {
  const date = new Date(iso ?? '');
  if (Number.isNaN(date.getTime())) return undefined;
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(
    date,
  );
}
