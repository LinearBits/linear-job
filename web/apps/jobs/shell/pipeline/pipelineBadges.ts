import { useEffect, useSyncExternalStore } from 'react';
import { useAuth } from '@/platform/session/authContext';
import { useFeatureFlag } from '@/platform/config/useSiteConfigFeatures';
import { useJobsPrivateSurface } from '@jobs/hooks/useJobsPrivateSurface';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import {
  subscribeNotificationEvents,
  type LiveNotificationEvent,
} from '@jobs/platform/api/notificationApi';
import { fetchApplicationCounts } from '@jobs/shell/jobs/data/applicationReads';
import { onApplicationsChanged } from '@jobs/lib/events/applicationsChanged';
import { getCandidateInboxActivity } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { isActiveStatus } from '@jobs/shell/hub/applications/pipelineMeta';
import { listGuestApplicationsAsApi } from '@jobs/store/guestPersistence';

/**
 * The two Pipeline badges — active applications on the nav item, unread inbox
 * on the Inbox tab. Module state so the pages that change the numbers (a card
 * moved, a thread read) update the chrome at once, without a refetch.
 */
interface BadgeState {
  active: number | null;
  unread: number;
}

let state: BadgeState = { active: null, unread: 0 };
const listeners = new Set<() => void>();
let activeRefreshVersion = 0;
let inboxRefreshVersion = 0;

function publish(next: Partial<BadgeState>): void {
  const merged = { ...state, ...next };
  if (merged.active === state.active && merged.unread === state.unread) return;
  state = merged;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const read = (): BadgeState => state;

export function publishActiveApplications(count: number): void {
  activeRefreshVersion += 1;
  publish({ active: Math.max(0, count) });
}

export function publishInboxUnread(count: number): void {
  inboxRefreshVersion += 1;
  publish({ unread: Math.max(0, count) });
}

const RECOUNT_DELAY_MS = 400;
/** A guest's pipeline lives on this device, under no account. */
const GUEST = '';
let activeWatchers = 0;
let activeAccountKey: string | null = null;
let stopActiveWatch: (() => void) | null = null;

function recountActiveApplications(): void {
  const accountKey = activeAccountKey;
  if (accountKey === GUEST) {
    publishActiveApplications(
      listGuestApplicationsAsApi().filter((app) => isActiveStatus(app.status)).length,
    );
    return;
  }
  const version = ++activeRefreshVersion;
  void fetchApplicationCounts().then((counts) => {
    if (!counts || version !== activeRefreshVersion || accountKey !== activeAccountKey) return;
    const { tentative = 0, saved, applied, interviewing, offer } = counts;
    publishActiveApplications(tentative + saved + applied + interviewing + offer);
  });
}

/** One count and one listener however many badges are mounted. */
function watchActiveApplications(accountKey: string): () => void {
  activeWatchers += 1;
  if (activeAccountKey !== accountKey) {
    if (activeAccountKey !== null) publish({ active: null });
    activeAccountKey = accountKey;
    stopActiveWatch?.();
    stopActiveWatch = null;
  }
  if (!stopActiveWatch) {
    recountActiveApplications();
    // Saves from search, the match deck, or matches land outside Pipeline;
    // a burst of them (bulk save) costs one re-read.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = onApplicationsChanged(() => {
      clearTimeout(timer);
      timer = setTimeout(recountActiveApplications, RECOUNT_DELAY_MS);
    });
    stopActiveWatch = () => {
      clearTimeout(timer);
      stop();
    };
  }
  return () => {
    activeWatchers -= 1;
    if (activeWatchers > 0) return;
    activeRefreshVersion += 1;
    stopActiveWatch?.();
    stopActiveWatch = null;
  };
}

/** Active applications (saved through offer); null until known. */
export function useActiveApplicationsCount(): number | null {
  const signedIn = useSignedIn();
  const { loading, userId } = useAuth();
  const accountKey = signedIn ? userId : GUEST;
  useEffect(() => {
    if (loading || accountKey === null) return;
    return watchActiveApplications(accountKey);
  }, [loading, accountKey]);
  const active = useSyncExternalStore(subscribe, read, read).active;
  return loading ? null : active;
}

const EVENT_REFRESH_MS = 500;
const inboxWatchers = new Map<symbol, string>();
let inboxAccountKey: string | null = null;
let stopInboxWatch: (() => void) | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
/** Every notification up to this ID is already in the published count. */
let countedThroughId = 0;
/** Newest event waiting on the timer; Infinity for a tick that carries no ID. */
let pendingEventId = 0;

function refreshInboxUnread(): void {
  const accountKey = inboxAccountKey;
  if (!accountKey) return;
  const version = ++inboxRefreshVersion;
  void getCandidateInboxActivity()
    .then(({ unread, newestNotificationId }) => {
      if (
        version === inboxRefreshVersion &&
        inboxAccountKey === accountKey &&
        [...inboxWatchers.values()].includes(accountKey)
      ) {
        countedThroughId = newestNotificationId;
        publishInboxUnread(unread);
      }
    })
    .catch(() => undefined);
}

/**
 * A burst of live events costs one re-read. A new tab's stream replays the
 * whole backlog in batches seconds apart, so events already counted cost none.
 */
function scheduleInboxRefresh(event: LiveNotificationEvent): void {
  const eventId = event.scope === 'candidate' ? event.id : undefined;
  pendingEventId = Math.max(pendingEventId, eventId ?? Infinity);
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    const newest = pendingEventId;
    pendingEventId = 0;
    if (newest > countedThroughId) refreshInboxUnread();
  }, EVENT_REFRESH_MS);
}

/** One live subscription however many badges are mounted. */
function watchInbox(accountKey: string): () => void {
  const token = Symbol();
  inboxWatchers.set(token, accountKey);
  if (inboxAccountKey !== accountKey) {
    inboxAccountKey = accountKey;
    countedThroughId = 0;
    pendingEventId = 0;
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = null;
    stopInboxWatch?.();
    stopInboxWatch = null;
    publishInboxUnread(0);
  }
  if (!stopInboxWatch) {
    refreshInboxUnread();
    stopInboxWatch = subscribeNotificationEvents({ onEvent: scheduleInboxRefresh });
  }
  return () => {
    inboxWatchers.delete(token);
    if ([...inboxWatchers.values()].includes(inboxAccountKey ?? '')) return;
    inboxRefreshVersion += 1;
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = null;
    stopInboxWatch?.();
    stopInboxWatch = null;
  };
}

/**
 * Unread inbox items. Always 0 while an admin impersonates a member: the inbox
 * is private, and even its count is not shown.
 */
export function useInboxUnread(): number {
  const signedIn = useSignedIn();
  const { userId } = useAuth();
  const { hidden } = useJobsPrivateSurface();
  // A switched-off inbox has no unread count, and its API would only refuse.
  const inboxOn = useFeatureFlag('jobs_inbox');
  const accountKey = signedIn && !hidden && inboxOn ? userId : null;
  useEffect(() => {
    if (!accountKey) {
      publishInboxUnread(0);
      return;
    }
    return watchInbox(accountKey);
  }, [accountKey]);
  const unread = useSyncExternalStore(subscribe, read, read).unread;
  return accountKey ? unread : 0;
}
