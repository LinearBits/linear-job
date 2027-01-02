import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation } from 'react-router-dom';
import { BellIcon, CheckCheckIcon, Loader2Icon, LockKeyholeIcon, SettingsIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { useAuthOptional } from '@/platform/session/authContext';
import { useAppHeaderExtraNotificationHost } from '@/shell/jobsHostSeam';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import {
  getCandidateInboxUnread,
  listInbox,
  markAllInboxRead,
  markInboxRead,
} from '@jobs/shell/hub/auto-apply/autoApplyApi';
import type { JobsNotification } from '@jobs/lib/types/jobTypes';
// The barrel's hook, so screens that stub the pipeline module stub the bell's count too.
import { useInboxUnread } from '@jobs/shell/pipeline';
import { usePrivateReminders } from '@jobs/shell/privateWorkspace/PrivateReminders';
import { publishInboxUnread } from './pipelineBadges';
import { aiApplyNotificationHref, displayNotificationBody } from './notificationLinks';
import { subscribeNotificationEvents } from '@jobs/platform/api/notificationApi';
import {
  affectsApplicationAlerts,
  subscribeApplicationEvents,
} from './applications/applicationEvents';

/** One bell row: every notification of a kind, newest first. */
export interface NotificationGroup {
  kind: string;
  title: string;
  latest: JobsNotification;
  count: number;
  unread: number;
  to: string;
}

const GROUPS: Record<string, { title: (n: number) => string; to: string }> = {
  autopilot: {
    title: (n) => (n === 1 ? 'New matches to review' : `${n} rounds of new matches`),
    to: JOBS_PATHS.applyAI,
  },
  interview_request: {
    title: (n) => (n === 1 ? 'Interview request' : `${n} interview requests`),
    to: JOBS_PATHS.interviews,
  },
  email_reply: { title: (n) => (n === 1 ? 'New email' : `${n} new emails`), to: JOBS_PATHS.inbox },
};

/** Groups notifications by kind, the group with the newest item first. */
export function groupNotifications(items: JobsNotification[]): NotificationGroup[] {
  const groups = new Map<string, JobsNotification[]>();
  const out: NotificationGroup[] = [];
  for (const n of items) {
    if (n.kind === 'ai_apply') {
      out.push({
        kind: n.kind,
        title: n.title,
        latest: n,
        count: 1,
        unread: n.readAt ? 0 : 1,
        to: aiApplyNotificationHref(n),
      });
    } else {
      groups.set(n.kind, [...(groups.get(n.kind) ?? []), n]);
    }
  }
  for (const [kind, list] of groups) {
    list.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    const latest = list[0]!;
    const known = GROUPS[kind];
    out.push({
      kind,
      title: known ? known.title(list.length) : latest.title,
      latest,
      count: list.length,
      unread: list.filter((n) => !n.readAt).length,
      to: known?.to ?? JOBS_PATHS.inbox,
    });
  }
  return out.sort((a, b) => {
    const priority = (g: NotificationGroup) =>
      g.kind === 'ai_apply' && g.unread && !g.title.startsWith('Applied:') ? 1 : 0;
    return (
      priority(b) - priority(a) || Date.parse(b.latest.createdAt) - Date.parse(a.latest.createdAt)
    );
  });
}

function ago(iso: string, now: number): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return '';
  const minutes = Math.max(0, Math.round((now - at) / 60000));
  if (minutes < 60) return `${minutes || 1}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}

function useJobsAlerts(active: boolean) {
  const auth = useAuthOptional();
  const accountKey = `${auth?.identityEpoch ?? 0}:${auth?.userId ?? 'guest'}`;
  const unread = useInboxUnread();
  const { reminders, status: reminderStatus, retry } = usePrivateReminders();
  const due = reminders?.due ?? 0;
  const count = unread + due;
  const [groups, setGroups] = useState<NotificationGroup[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [marking, setMarking] = useState(false);
  const [status, setStatus] = useState('');
  const requestVersion = useRef(0);

  const load = useCallback(() => {
    const version = ++requestVersion.current;
    setError(null);
    setStatus('');
    listInbox({ source: 'updates', limit: 40 })
      .then((res) => {
        if (version === requestVersion.current) setGroups(groupNotifications(res.notifications));
      })
      .catch((err: unknown) => {
        if (version !== requestVersion.current) return;
        setGroups([]);
        setError(err instanceof Error ? err.message : 'Could not load notifications');
      });
  }, []);

  useEffect(() => {
    requestVersion.current++;
    setGroups(null);
    setError(null);
    setStatus('');
  }, [accountKey]);

  useEffect(() => {
    if (!active) return;
    load();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const scheduleLoad = () => {
      clearTimeout(timer);
      timer = setTimeout(load, 250);
    };
    const stopNotifications = subscribeNotificationEvents({
      onEvent: (event) => {
        if (!event.kind || event.kind === 'ai_apply') scheduleLoad();
      },
    });
    const stopApplications = subscribeApplicationEvents((event) => {
      if (affectsApplicationAlerts(event)) scheduleLoad();
    });
    return () => {
      stopNotifications();
      stopApplications();
      clearTimeout(timer);
      requestVersion.current++;
    };
  }, [active, load]);

  const markRead = (group: NotificationGroup) => {
    if (group.kind !== 'ai_apply' || !group.unread) return;
    void markInboxRead(group.latest.id)
      .then(getCandidateInboxUnread)
      .then(publishInboxUnread)
      .catch(() => {
        // A failed read stays unread. The next open fetches the server state.
      });
  };

  const markAll = async (focusHeading?: () => void) => {
    setMarking(true);
    requestVersion.current++;
    const mailUnread = Math.max(0, unread - (groups ?? []).reduce((sum, g) => sum + g.unread, 0));
    try {
      await markAllInboxRead();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not mark them read');
      setMarking(false);
      return;
    }
    setGroups((prev) => prev?.map((g) => ({ ...g, unread: 0 })) ?? prev);
    setStatus('All notifications marked read.');
    focusHeading?.();
    const recount = await getCandidateInboxUnread().catch(() => mailUnread);
    publishInboxUnread(recount);
    setMarking(false);
  };

  return {
    unread,
    reminders,
    reminderStatus,
    retry,
    due,
    count,
    groups,
    error,
    marking,
    status,
    load,
    markRead,
    markAll,
  };
}

function JobsAlertsContent({
  alerts,
  onClose,
  headingRef,
  compact = false,
}: {
  alerts: ReturnType<typeof useJobsAlerts>;
  onClose: () => void;
  headingRef?: React.RefObject<HTMLParagraphElement | null>;
  compact?: boolean;
}) {
  const now = Date.now();
  const { unread, reminders, reminderStatus, retry, due, groups, error, marking, status } = alerts;
  const anyUnread = groups?.some((g) => g.unread > 0) ?? false;
  const elsewhere = groups ? Math.max(0, unread - groups.reduce((sum, g) => sum + g.unread, 0)) : 0;

  return (
    <div className={cn('jobs-app flex flex-col', compact && 'border-b border-edge')}>
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--jobs-hairline)] px-3 py-2">
        <p
          ref={headingRef}
          tabIndex={-1}
          className={cn(
            'font-semibold text-ink focus:outline-none',
            compact ? 'text-[12px]' : 'text-[14px]',
          )}
        >
          Jobs notifications
        </p>
        <span className="flex items-center gap-1">
          <button
            tabIndex={!anyUnread || marking ? -1 : 0}
            type="button"
            className="jobs-btn-soft"
            disabled={!anyUnread || marking}
            onClick={() => void alerts.markAll(() => headingRef?.current?.focus())}
          >
            {marking ? (
              <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <CheckCheckIcon className="h-3.5 w-3.5" aria-hidden />
            )}
            Mark all read
          </button>
          <Link
            to={`${JOBS_PATHS.settings}#notifications`}
            className="jobs-btn-soft"
            aria-label="Notification settings"
            onClick={onClose}
          >
            <SettingsIcon className="h-3.5 w-3.5" aria-hidden />
          </Link>
        </span>
      </div>
      {error && groups && groups.length > 0 ? (
        <p
          role="alert"
          className="border-b border-[var(--jobs-hairline)] px-3 py-2 text-[length:var(--fs-xs)] text-bad"
        >
          {error}
        </p>
      ) : null}
      <p role="status" className="sr-only">
        {status}
      </p>
      <div
        className={cn(
          'min-h-0 overflow-y-auto overscroll-contain',
          compact ? 'max-h-56' : 'max-h-96',
        )}
      >
        {reminders && (
          <Link
            to={`${JOBS_PATHS.pipeline}?followups=1`}
            onClick={onClose}
            className="flex items-start gap-2 border-b border-[var(--jobs-hairline)] px-3 py-3 text-[length:var(--fs-xs)] text-ink hover:bg-[var(--jobs-muted-fill)]"
          >
            <LockKeyholeIcon aria-hidden className="size-4 shrink-0 text-ink2" />
            <span className="flex flex-col gap-1">
              <strong className="font-medium">Private follow-ups</strong>
              <span className="tabular-nums text-ink2">
                {due
                  ? `${reminders.overdue} overdue · ${due - reminders.overdue} due today`
                  : 'None due today'}
                {' · Open queue'}
              </span>
            </span>
          </Link>
        )}
        {reminderStatus === 'error' && (
          <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-[length:var(--fs-xs)]">
            <span role="alert">Couldn’t check private reminders.</span>
            <button tabIndex={0} type="button" className="jobs-btn-soft" onClick={retry}>
              Retry
            </button>
          </div>
        )}
        {groups === null ? (
          <p
            role="status"
            className="flex items-center gap-2 px-3 py-4 text-[length:var(--fs-xs)] text-ink3"
          >
            <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
            Loading…
          </p>
        ) : groups.length === 0 ? (
          <div className="grid justify-items-center gap-2 px-3 py-6 text-center text-[length:var(--fs-xs)] text-ink3">
            <p role={error ? 'alert' : undefined}>
              {error ??
                (reminderStatus === 'hidden'
                  ? 'You are all caught up.'
                  : 'No other notifications.')}
            </p>
            {error ? (
              <button tabIndex={0} type="button" className="jobs-btn-soft" onClick={alerts.load}>
                Try again
              </button>
            ) : null}
          </div>
        ) : (
          <ul className="flex flex-col">
            {groups.map((g) => (
              <li key={g.latest.id} className="border-b border-edge last:border-0">
                <Link
                  to={g.to}
                  onClick={() => {
                    onClose();
                    alerts.markRead(g);
                  }}
                  className="flex items-start gap-2.5 px-3 py-2 transition hover:bg-[var(--jobs-muted-fill)]"
                >
                  <span
                    aria-hidden
                    className={cn(
                      'mt-1.5 size-2 shrink-0 rounded-full',
                      g.unread > 0 ? 'bg-[var(--jh)]' : 'bg-transparent',
                    )}
                  />
                  <span className="min-w-0 flex-1">
                    {g.unread > 0 ? <span className="sr-only">Unread: </span> : null}
                    <span className="flex items-baseline justify-between gap-2">
                      <span
                        className={cn(
                          'text-[13px] text-ink',
                          g.kind === 'ai_apply' ? 'break-words' : 'truncate',
                          g.unread > 0 && 'font-semibold',
                        )}
                      >
                        {g.title}
                      </span>
                      <time
                        dateTime={g.latest.createdAt}
                        title={
                          ago(g.latest.createdAt, now)
                            ? new Date(g.latest.createdAt).toLocaleString()
                            : undefined
                        }
                        className="shrink-0 text-[12px] tabular-nums text-ink3"
                      >
                        {ago(g.latest.createdAt, now)}
                      </time>
                    </span>
                    {g.count > 1 || g.latest.title.trim() !== g.title.trim() ? (
                      <span className="block truncate text-[length:var(--fs-xs)] text-ink3">
                        {g.count > 1 ? 'Most recent: ' : ''}
                        {g.latest.title}
                      </span>
                    ) : null}
                    {displayNotificationBody(g.latest.body) ? (
                      <span
                        className={cn(
                          'mt-1 block text-[12px] leading-5 text-ink2',
                          g.kind === 'ai_apply' ? 'break-words' : 'truncate',
                        )}
                      >
                        {displayNotificationBody(g.latest.body)}
                      </span>
                    ) : null}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
      <Link
        to={JOBS_PATHS.inbox}
        onClick={onClose}
        className="border-t border-[var(--jobs-hairline)] px-3 py-2 text-center text-[length:var(--fs-xs)] font-medium text-[var(--jh-ink)] hover:underline"
      >
        View all in Inbox{elsewhere > 0 ? ` · ${elsewhere} more unread` : ''}
      </Link>
    </div>
  );
}

/**
 * Feeds Jobs alerts and private follow-up counts into the host's single
 * NotificationCenter bell instead of rendering a second bell in the header.
 */
export function JobsHeaderAlertsPortal() {
  const { host, setCount, closePanel } = useAppHeaderExtraNotificationHost();
  const alerts = useJobsAlerts(host != null);

  useEffect(() => {
    if (!setCount) return undefined;
    setCount(alerts.count);
    return () => setCount(0);
  }, [setCount, alerts.count]);

  if (!host) return null;
  return createPortal(
    <JobsAlertsContent alerts={alerts} onClose={() => closePanel?.()} compact />,
    host,
  );
}

/**
 * The standalone Jobs bell (used when Jobs renders without the host header).
 */
export function NotificationBell() {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const alerts = useJobsAlerts(open);
  const { unread, due, count } = alerts;
  const label = [
    'Jobs notifications',
    unread > 0 && `${unread} unread`,
    due > 0 && `${due} private follow-up${due === 1 ? '' : 's'} due`,
  ]
    .filter(Boolean)
    .join(', ');
  const panelId = useId();
  const headingRef = useRef<HTMLParagraphElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      panelRef.current?.querySelector<HTMLElement>('button:not(:disabled), a[href]')?.focus();
    }
  }, [open]);

  useEffect(() => setOpen(false), [pathname]);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!open || !panel) return;
    const margin = 8;
    const positionPanel = () => {
      const anchor = triggerRef.current?.getBoundingClientRect();
      if (!anchor) return;
      const viewport = document.documentElement.clientWidth || window.innerWidth;
      const width = panel.offsetWidth;
      const rightAligned = anchor.right - width;
      const left = Math.max(margin, Math.min(rightAligned, viewport - width - margin));
      panel.style.transform = `translateX(${Math.round(left - rightAligned)}px)`;
      panel.style.maxHeight = `${Math.max(0, window.innerHeight - panel.getBoundingClientRect().top - margin)}px`;
    };
    positionPanel();
    const tools = panel.closest('.jobs-topbar-tools');
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(positionPanel);
    if (tools) observer?.observe(tools);
    window.addEventListener('resize', positionPanel);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', positionPanel);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      if (panelRef.current?.contains(document.activeElement)) {
        triggerRef.current?.focus({ preventScroll: true });
      }
      setOpen(false);
    };
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [open]);

  return (
    <div
      ref={rootRef}
      className="relative inline-flex shrink-0 ph-no-capture"
      data-analytics-sensitive="true"
      data-route-replay="blocked"
    >
      <button
        tabIndex={0}
        ref={triggerRef}
        type="button"
        className="jobs-topbar-btn jobs-topbar-btn--icon"
        title="Jobs notifications"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
      >
        <BellIcon className="jobs-nav-icon" aria-hidden />
        {count > 0 ? (
          <span
            aria-hidden
            className="absolute -end-0.5 -top-0.5 grid min-w-4 place-items-center rounded-full bg-bad px-1 text-[12px] font-bold leading-4 text-[var(--bad-contrast)] tabular-nums"
          >
            {count > 99 ? '99+' : count}
          </span>
        ) : null}
      </button>
      {open ? (
        <div
          ref={panelRef}
          id={panelId}
          role="dialog"
          aria-label="Jobs notifications"
          className="absolute end-0 top-full z-[var(--z-popover,400)] mt-2 flex w-[min(24rem,calc(100vw-1rem))] flex-col rounded-xl border border-[var(--jobs-hairline)] bg-panel shadow-theme-md"
        >
          <JobsAlertsContent
            alerts={alerts}
            onClose={() => setOpen(false)}
            headingRef={headingRef}
          />
        </div>
      ) : null}
    </div>
  );
}
