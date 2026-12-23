import { useEffect, useRef, useState } from 'react';
import { BellIcon, CheckCheckIcon } from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { cn } from '@/lib/utils/cn';
import { JobsDialogHeader } from '@jobs/design/components/JobsDialogHeader';
import type { LiveNotificationEvent } from '@jobs/platform/api/notificationApi';
import { EmptyState, formatEmployerTimestamp } from './employerUi';
import type { EmployerWorkspaceRoute } from './types';

/** One key per live event, stable across replays of the same event. */
export function activityIdentity(event: LiveNotificationEvent): string {
  return String(
    event.id ??
      `${event.kind ?? 'event'}:${event.createdAt ?? ''}:${event.title ?? ''}:${event.body ?? ''}`,
  );
}

function eventRoute(event: LiveNotificationEvent): EmployerWorkspaceRoute {
  const kind = event.kind?.toLowerCase() ?? '';
  if (kind.includes('message') || kind.includes('reply')) return 'inbox';
  if (kind.includes('job') || kind.includes('posting')) return 'jobs';
  if (kind.includes('verification') || kind.includes('member')) return 'settings';
  if (kind.includes('applicant') || kind.includes('application') || kind.includes('interview')) {
    return 'candidates';
  }
  return 'dashboard';
}

export function EmployerActivityCenter({
  events,
  unreadKeys,
  onRead,
  onRouteChange,
}: {
  events: LiveNotificationEvent[];
  unreadKeys: ReadonlySet<string>;
  /** Marks one event read, or every event when no key is given. */
  onRead: (key?: string) => void;
  onRouteChange: (route: EmployerWorkspaceRoute) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const unread = unreadKeys.size;

  useEffect(() => {
    if (!open) return;
    panelRef.current?.focus({ preventScroll: true });
    const close = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', escape);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <Button
        ref={triggerRef}
        size="icon"
        variant="quiet"
        aria-label={unread ? `Activity, ${unread} unread` : 'Activity'}
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="relative">
          <BellIcon className="size-4" aria-hidden />
          {unread ? (
            <span className="absolute -right-1.5 -top-1.5 grid h-3.5 min-w-3.5 place-items-center rounded-full bg-bad px-0.5 text-[11px] font-semibold leading-none text-bad-foreground ring-2 ring-panel">
              {unread > 9 ? '9+' : unread}
            </span>
          ) : null}
        </span>
      </Button>
      {open ? (
        <section
          ref={panelRef}
          role="dialog"
          aria-labelledby="employer-activity-title"
          tabIndex={-1}
          className="jobs-dialog fixed inset-x-3 top-16 z-[65] overflow-hidden outline-none sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[22rem]"
        >
          <JobsDialogHeader
            titleId="employer-activity-title"
            title="Activity"
            description={unread ? `${unread} unread` : undefined}

            icon={BellIcon}
            onClose={() => {
              setOpen(false);
              triggerRef.current?.focus();
            }}
            closeLabel="Close activity"
            actions={
              unread ? (
                <Button
                  size="icon"
                  variant="quiet"
                  aria-label="Mark all activity read"
                  onClick={() => onRead()}
                >
                  <CheckCheckIcon className="size-4" aria-hidden />
                </Button>
              ) : null
            }
          />
          {events.length ? (
            <ol className="max-h-96 divide-y divide-edge overflow-y-auto">
              {events.map((event) => {
                const key = activityIdentity(event);
                const isUnread = unreadKeys.has(key);
                return (
                  <li key={key}>
                    <button
                      tabIndex={0}
                      type="button"
                      onClick={() => {
                        if (isUnread) onRead(key);
                        onRouteChange(eventRoute(event));
                        setOpen(false);
                      }}
                      className={cn(
                        'jobs-row flex w-full gap-2.5 px-4 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent',
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn(
                          'mt-1.5 size-2 shrink-0 rounded-full',
                          isUnread ? 'bg-accent' : 'ring-1 ring-inset ring-edge',
                        )}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-2">
                          <span
                            className={cn(
                              'truncate text-sm text-ink',
                              isUnread ? 'font-semibold' : 'font-medium',
                            )}
                          >
                            {isUnread ? <span className="sr-only">Unread: </span> : null}
                            {event.title || 'Hiring updated'}
                          </span>
                          <span className="shrink-0 text-[length:var(--fs-xs)] tabular-nums text-ink3">
                            {formatEmployerTimestamp(event.createdAt)}
                          </span>
                        </span>
                        {event.body ? (
                          <span className="mt-0.5 line-clamp-2 block text-xs leading-relaxed text-ink3">
                            {event.body}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          ) : (
            <EmptyState
              art="bell"
              inline
              title="No new activity"
              description="Applications, replies and interviews show up here live."
            />
          )}
        </section>
      ) : null}
    </div>
  );
}
