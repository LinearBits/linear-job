/**
 * Posting lifecycle timeline. Events arrive unordered from the API, so they are
 * sorted here rather than at each call site — the drawer previously rendered
 * them in whatever order the server returned.
 */

import { useMemo } from 'react';
import { HistoryIcon } from 'lucide-react';
import type { JobEvent } from '@jobs/lib/types/jobTypes';
import { cn } from '@/lib/utils/cn';
import { fmtDate } from '@jobs/shell/hub/shared/hubUi';
import { SectionHeading } from './JobSectionList';

/** Each event's label and the status colour of its dot. */
const EVENT_META: Record<string, { text: string; dot: string }> = {
  first_seen: { text: 'New', dot: 'bg-good' },
  updated: { text: 'Updated', dot: 'bg-ink3' },
  reposted: { text: 'Reposted', dot: 'bg-warn' },
  disappeared: { text: 'Gone', dot: 'bg-bad' },
  resurrected: { text: 'Resurrected', dot: 'bg-accent' },
};

/** An event kind the client has no label for, readable: "salary_changed" → "Salary changed". */
function kindLabel(kind: string): string {
  const spaced = kind.replace(/[_-]+/g, ' ').trim();
  return spaced ? spaced.charAt(0).toUpperCase() + spaced.slice(1) : 'Event';
}

function eventTimestamp(event: JobEvent): number {
  const t = Date.parse(event.occurredAt);
  return Number.isNaN(t) ? 0 : t;
}

export function JobLifeTimeline({ events, className }: { events: JobEvent[]; className?: string }) {
  const ordered = useMemo(
    () => [...events].sort((a, b) => eventTimestamp(a) - eventTimestamp(b)),
    [events],
  );

  // A lone "New" event repeats the posted date in the facts rail.
  if (ordered.length < 2) return null;

  return (
    <section className={cn('jobs-card p-4', className)}>
      <SectionHeading icon={HistoryIcon}>Life timeline</SectionHeading>
      <ol className="relative ml-1 space-y-3 border-l border-[var(--jobs-hairline)] pl-5">
        {ordered.map((event) => {
          const meta = EVENT_META[event.kind];
          return (
            <li key={event.id} className="relative">
              <span
                aria-hidden
                className={cn(
                  'absolute -left-[1.4375rem] top-1.5 size-2 rounded-full ring-2 ring-[var(--surface)]',
                  meta?.dot ?? 'bg-ink3',
                )}
              />
              <p className="text-[length:var(--fs-sm)] font-medium text-ink">
                {meta?.text ?? kindLabel(event.kind)}
              </p>
              <p className="text-[length:var(--fs-xs)] text-ink3">
                <time dateTime={event.occurredAt}>{fmtDate(event.occurredAt)}</time>
              </p>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
