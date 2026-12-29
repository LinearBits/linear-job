import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  CalendarDaysIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
} from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { cn } from '@/lib/utils/cn';
import type { InterviewEvent } from '@jobs/lib/types/jobTypes';
import { safeExternalUrl } from '@jobs/lib/utils/url';
import { useInterviewEvents } from './interviewEventsStore';

const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'] as const;
/** Nov 1, 2026 is a Sunday: the grid's first column. */
const WEEKDAY_NAMES = WEEKDAYS.map((_, i) =>
  new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(new Date(2026, 10, 1 + i)),
);

const TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone.replace(/_/g, ' ');

function dayKey(d: Date): string {
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function monthStart(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

/** Six weeks of days covering the month, starting on Sunday. */
export function monthGrid(month: Date): Date[] {
  const first = monthStart(month);
  const start = new Date(first);
  start.setDate(first.getDate() - first.getDay());
  return Array.from({ length: 42 }, (_, i) => {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    return d;
  });
}

const NAV_BUTTON =
  'grid size-7 place-items-center rounded-lg text-ink2 transition hover:bg-panel2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow,var(--accent))]';

/**
 * A month of interviews with a confirmed time, sized for the page's side
 * rail (the rail owns the card). Days carry a dot per interview; picking a day lists them. Reads the
 * page's shared interview list, so a request dismissed or marked done updates
 * here at once.
 */
export function InterviewCalendar({ now = new Date() }: { now?: Date }) {
  const { events, error, loading, reload } = useInterviewEvents();
  const [month, setMonth] = useState(() => monthStart(now));
  const [selected, setSelected] = useState<string | null>(null);

  const byDay = useMemo(() => {
    const map = new Map<string, InterviewEvent[]>();
    for (const e of events ?? []) {
      if (!e.startsAt || e.status === 'dismissed') continue;
      const key = dayKey(new Date(e.startsAt));
      map.set(key, [...(map.get(key) ?? []), e]);
    }
    for (const list of map.values())
      list.sort((a, b) => Date.parse(a.startsAt!) - Date.parse(b.startsAt!));
    return map;
  }, [events]);

  const days = useMemo(() => monthGrid(month), [month]);
  const todayKey = dayKey(now);
  const monthLabel = month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const selectedEvents = selected ? (byDay.get(selected) ?? []) : [];
  const scheduledThisMonth = days.filter(
    (d) => d.getMonth() === month.getMonth() && byDay.has(dayKey(d)),
  ).length;

  const shift = (delta: number) => {
    setMonth((m) => new Date(m.getFullYear(), m.getMonth() + delta, 1));
    setSelected(null);
    setFocusDate(null);
  };

  // One tab stop: the focused day (picked, else today, else the 1st); arrow
  // keys move it, crossing into the next or previous month as needed.
  const [focusDate, setFocusDate] = useState<Date | null>(null);
  const cellRefs = useRef(new Map<string, HTMLButtonElement>());
  const pendingFocus = useRef(false);
  const fallbackFocus =
    month.getMonth() === now.getMonth() && month.getFullYear() === now.getFullYear() ? now : month;
  const focusKey = dayKey(focusDate ?? fallbackFocus);

  useEffect(() => {
    if (!pendingFocus.current) return;
    pendingFocus.current = false;
    cellRefs.current.get(focusKey)?.focus();
  }, [focusKey]);

  const onGridKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const steps: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
    };
    const base = focusDate ?? fallbackFocus;
    let next: Date | null = null;
    if (e.key in steps) {
      next = new Date(base.getFullYear(), base.getMonth(), base.getDate() + steps[e.key]!);
    } else if (e.key === 'Home') {
      next = new Date(base.getFullYear(), base.getMonth(), base.getDate() - base.getDay());
    } else if (e.key === 'End') {
      next = new Date(base.getFullYear(), base.getMonth(), base.getDate() + (6 - base.getDay()));
    }
    if (!next) return;
    e.preventDefault();
    if (next.getMonth() !== month.getMonth() || next.getFullYear() !== month.getFullYear()) {
      setMonth(new Date(next.getFullYear(), next.getMonth(), 1));
    }
    pendingFocus.current = true;
    setFocusDate(next);
  };

  return (
    <section aria-labelledby="interview-calendar-title" className="grid min-w-0 gap-2">
      <div className="flex items-center gap-0.5">
        <CalendarDaysIcon className="mr-1 size-3.5 shrink-0 text-ink3" aria-hidden />
        <h2
          id="interview-calendar-title"
          aria-live="polite"
          className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink"
        >
          {monthLabel}
        </h2>
        <button
          tabIndex={0}
          type="button"
          className={NAV_BUTTON}
          aria-label="Previous month"
          onClick={() => shift(-1)}
        >
          <ChevronLeftIcon className="size-4" aria-hidden />
        </button>
        <button
          tabIndex={0}
          type="button"
          className={NAV_BUTTON}
          aria-label="Next month"
          onClick={() => shift(1)}
        >
          <ChevronRightIcon className="size-4" aria-hidden />
        </button>
        <Button
          size="xs"
          variant="quiet"
          onClick={() => {
            setMonth(monthStart(now));
            setSelected(todayKey);
            setFocusDate(now);
          }}
        >
          Today
        </Button>
      </div>
      <div
        role="grid"
        aria-label={`Interviews in ${monthLabel}`}
        className="grid grid-cols-7 gap-0.5"
        onKeyDown={onGridKey}
      >
        <div role="row" className="contents">
          {WEEKDAYS.map((d, i) => (
            <span
              key={`${d}-${i}`}
              role="columnheader"
              aria-label={WEEKDAY_NAMES[i]}
              title={WEEKDAY_NAMES[i]}
              className="pb-0.5 text-center text-[12px] font-semibold uppercase tracking-wider text-ink3"
            >
              <span aria-hidden>{d}</span>
            </span>
          ))}
        </div>
        {Array.from({ length: 6 }, (_, week) => (
          <div key={week} role="row" className="contents">
            {days.slice(week * 7, week * 7 + 7).map((d) => {
              const key = dayKey(d);
              const count = byDay.get(key)?.length ?? 0;
              const inMonth = d.getMonth() === month.getMonth();
              const label = `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}${
                count ? `, ${count} interview${count === 1 ? '' : 's'}` : ''
              }`;
              return (
                <button
                  key={key}
                  ref={(el) => {
                    if (el) cellRefs.current.set(key, el);
                    else cellRefs.current.delete(key);
                  }}
                  type="button"
                  role="gridcell"
                  aria-label={label}
                  aria-selected={selected === key}
                  aria-current={key === todayKey ? 'date' : undefined}
                  tabIndex={key === focusKey ? 0 : -1}
                  onClick={() => {
                    setSelected(key);
                    setFocusDate(d);
                  }}
                  className={cn(
                    'flex h-9 min-w-0 flex-col items-center justify-center gap-0.5 rounded-lg text-[length:var(--fs-xs)] tabular-nums transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow,var(--accent))]',
                    inMonth ? 'text-ink' : 'text-ink3',
                    selected === key ? 'bg-ink text-panel' : 'hover:bg-panel2',
                    key === todayKey &&
                      selected !== key &&
                      'font-semibold ring-1 ring-[var(--jh-line,var(--border))]',
                  )}
                >
                  {d.getDate()}
                  <span aria-hidden className="flex h-1.5 gap-0.5">
                    {Array.from({ length: Math.min(count, 3) }, (_, i) => (
                      <span
                        key={i}
                        className={cn(
                          'size-1.5 rounded-full',
                          selected === key ? 'bg-panel' : 'bg-[var(--jh,var(--accent))]',
                        )}
                      />
                    ))}
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </div>

      {error && (events ?? []).length === 0 ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 text-[length:var(--fs-xs)] text-ink2"
        >
          <span>Couldn’t load your interviews.</span>
          <Button variant="quiet" size="xs" loading={loading} onClick={() => void reload()}>
            Retry
          </Button>
        </div>
      ) : events === null ? null : selected ? (
        selectedEvents.length === 0 ? (
          <p className="text-[length:var(--fs-xs)] text-ink3">No interviews that day.</p>
        ) : (
          <>
            <ul
              aria-label="Interviews that day"
              className="flex flex-col divide-y divide-edge rounded-xl border border-edge"
            >
              {selectedEvents.map((e) => {
                const href = safeExternalUrl(e.actionUrl);
                return (
                  <li
                    key={e.id}
                    className="flex items-center gap-2 px-2.5 py-2 text-[length:var(--fs-xs)]"
                  >
                    <span className="w-16 shrink-0 font-semibold tabular-nums text-ink">
                      {new Date(e.startsAt!).toLocaleTimeString(undefined, {
                        hour: 'numeric',
                        minute: '2-digit',
                      })}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-ink">{e.title}</span>
                      <span className="block truncate text-ink3">
                        {e.status === 'completed' ? 'Done' : e.location || e.counterpart}
                      </span>
                    </span>
                    {href && e.status !== 'completed' ? (
                      <a
                        href={href}
                        target="_blank"
                        rel="noreferrer noopener"
                        aria-label={`Open ${e.title} (new tab)`}
                        className={NAV_BUTTON}
                      >
                        <ExternalLinkIcon className="size-3.5" aria-hidden />
                      </a>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            <p className="text-[12px] text-ink3">Times in {TIME_ZONE}.</p>
          </>
        )
      ) : (
        <p className="text-[length:var(--fs-xs)] text-ink3">
          {scheduledThisMonth > 0
            ? 'Pick a day to see its interviews.'
            : 'Interviews with a confirmed time show up here.'}
        </p>
      )}
    </section>
  );
}
