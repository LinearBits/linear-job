import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { useAuth } from '@/platform/session/authContext';
import { useFeatureFlag } from '@/platform/config/useSiteConfigFeatures';
import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { useJobsPrivateSurface } from '@jobs/hooks/useJobsPrivateSurface';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import {
  subscribeNotificationEvents,
  type LiveNotificationEvent,
} from '@jobs/platform/api/notificationApi';
import { fetchApplicationCounts } from '@jobs/shell/jobs/data/applicationReads';
import { onApplicationsChanged } from '@jobs/lib/events/applicationsChanged';
import { getCandidateInboxActivity } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { subscribeMailChanges } from '@jobs/shell/hub/shared/mailSignal';
import { activeApplicationCount } from '@jobs/shell/hub/applications/pipelineMeta';
import { listGuestApplicationsAsApi } from '@jobs/store/guestPersistence';
import {
  affectsApplicationAlerts,
  subscribeApplicationEvents,
} from './applications/applicationEvents';

/**
 * The two Pipeline badges — active applications on the nav item, unread inbox
 * on the Inbox tab. Broadcast via DOM events so pages that change the numbers
 * update the chrome at once; all mutable state lives on AppRuntime.
 */
interface BadgeState {
  active: number | null;
  unread: number;
}

const BADGE_EVENT = 'linear-jobs:pipeline-badges';
const RECOUNT_DELAY_MS = 400;
const EVENT_REFRESH_MS = 500;
/** A guest's pipeline lives on this device, under no account. */
const GUEST = '';

interface PipelineBadgesStore {
  state: BadgeState;
  listeners: Set<() => void>;
  activeRefreshVersion: number;
  inboxRefreshVersion: number;
  activeWatchers: number;
  activeAccountKey: string | null;
  stopActiveWatch: (() => void) | null;
  inboxWatchers: Map<symbol, string>;
  inboxAccountKey: string | null;
  stopInboxWatch: (() => void) | null;
  refreshTimer: ReturnType<typeof setTimeout> | null;
  countedThroughId: number;
  pendingEventId: number;
}

const PIPELINE_BADGES_TOKEN = createRuntimeToken<PipelineBadgesStore>('jobs/pipeline-badges');

function getStore(runtime: AppRuntime): PipelineBadgesStore {
  return runtime.get(PIPELINE_BADGES_TOKEN, (rt) => {
    const store: PipelineBadgesStore = {
      state: { active: null, unread: 0 },
      listeners: new Set(),
      activeRefreshVersion: 0,
      inboxRefreshVersion: 0,
      activeWatchers: 0,
      activeAccountKey: null,
      stopActiveWatch: null,
      inboxWatchers: new Map(),
      inboxAccountKey: null,
      stopInboxWatch: null,
      refreshTimer: null,
      countedThroughId: 0,
      pendingEventId: 0,
    };
    rt.onAccountReset(() => {
      store.activeRefreshVersion += 1;
      store.inboxRefreshVersion += 1;
      store.stopActiveWatch?.();
      store.stopActiveWatch = null;
      store.stopInboxWatch?.();
      store.stopInboxWatch = null;
      if (store.refreshTimer) clearTimeout(store.refreshTimer);
      store.refreshTimer = null;
      store.activeAccountKey = null;
      store.inboxAccountKey = null;
      store.countedThroughId = 0;
      store.pendingEventId = 0;
      publish(store, { active: null, unread: 0 });
    });
    return store;
  });
}

function publish(store: PipelineBadgesStore, next: Partial<BadgeState>): void {
  const merged = { ...store.state, ...next };
  if (merged.active === store.state.active && merged.unread === store.state.unread) return;
  store.state = merged;
  for (const listener of store.listeners) listener();
}

export function publishActiveApplications(
  count: number,
  runtime: AppRuntime = currentAppRuntime(),
): void {
  const clamped = Math.max(0, count);
  if (runtime) {
    const store = getStore(runtime);
    store.activeRefreshVersion += 1;
    publish(store, { active: clamped });
  }
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    window.dispatchEvent(
      new CustomEvent<Partial<BadgeState>>(BADGE_EVENT, { detail: { active: clamped } }),
    );
  }
}

export function publishInboxUnread(count: number, runtime: AppRuntime = currentAppRuntime()): void {
  const clamped = Math.max(0, count);
  if (runtime) {
    const store = getStore(runtime);
    store.inboxRefreshVersion += 1;
    publish(store, { unread: clamped });
  }
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    window.dispatchEvent(
      new CustomEvent<Partial<BadgeState>>(BADGE_EVENT, { detail: { unread: clamped } }),
    );
  }
}

function recountActiveApplications(store: PipelineBadgesStore): void {
  const accountKey = store.activeAccountKey;
  if (accountKey === GUEST) {
    store.activeRefreshVersion += 1;
    publish(store, {
      active: activeApplicationCount(listGuestApplicationsAsApi()),
    });
    return;
  }
  const version = ++store.activeRefreshVersion;
  void fetchApplicationCounts().then((counts) => {
    if (!counts || version !== store.activeRefreshVersion || accountKey !== store.activeAccountKey)
      return;
    store.activeRefreshVersion += 1;
    publish(store, { active: activeApplicationCount([], counts) });
  });
}

/** One count and one listener however many badges are mounted. */
function watchActiveApplications(store: PipelineBadgesStore, accountKey: string): () => void {
  store.activeWatchers += 1;
  if (store.activeAccountKey !== accountKey) {
    if (store.activeAccountKey !== null) publish(store, { active: null });
    store.activeAccountKey = accountKey;
    store.stopActiveWatch?.();
    store.stopActiveWatch = null;
  }
  if (!store.stopActiveWatch) {
    recountActiveApplications(store);
    // Saves from search, the match deck, or matches land outside Pipeline;
    // a burst of them (bulk save) costs one re-read.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = onApplicationsChanged(() => {
      clearTimeout(timer);
      timer = setTimeout(() => recountActiveApplications(store), RECOUNT_DELAY_MS);
    });
    store.stopActiveWatch = () => {
      clearTimeout(timer);
      stop();
    };
  }
  return () => {
    store.activeWatchers -= 1;
    if (store.activeWatchers > 0) return;
    store.activeRefreshVersion += 1;
    store.stopActiveWatch?.();
    store.stopActiveWatch = null;
  };
}

function useBadgeStore(store: PipelineBadgesStore): BadgeState {
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<Partial<BadgeState>>).detail;
      if (!detail) return;
      if (detail.active !== undefined) store.activeRefreshVersion += 1;
      if (detail.unread !== undefined) store.inboxRefreshVersion += 1;
      publish(store, detail);
    };
    window.addEventListener(BADGE_EVENT, handler);
    return () => window.removeEventListener(BADGE_EVENT, handler);
  }, [store]);

  const subscribe = useCallback(
    (listener: () => void) => {
      store.listeners.add(listener);
      return () => {
        store.listeners.delete(listener);
      };
    },
    [store],
  );
  const read = useCallback(() => store.state, [store]);
  return useSyncExternalStore(subscribe, read, read);
}

/** Active applications (saved through offer); null until known. */
export function useActiveApplicationsCount(): number | null {
  const runtime = useAppRuntime();
  const store = getStore(runtime);
  const signedIn = useSignedIn();
  const { loading, userId } = useAuth();
  const accountKey = signedIn ? userId : GUEST;
  useEffect(() => {
    if (loading || accountKey === null) return;
    return watchActiveApplications(store, accountKey);
  }, [store, loading, accountKey]);
  const active = useBadgeStore(store).active;
  return loading ? null : active;
}

function refreshInboxUnread(store: PipelineBadgesStore): void {
  const accountKey = store.inboxAccountKey;
  if (!accountKey) return;
  const version = ++store.inboxRefreshVersion;
  void getCandidateInboxActivity()
    .then(({ unread, newestNotificationId }) => {
      if (
        version === store.inboxRefreshVersion &&
        store.inboxAccountKey === accountKey &&
        [...store.inboxWatchers.values()].includes(accountKey)
      ) {
        store.countedThroughId = newestNotificationId;
        store.inboxRefreshVersion += 1;
        publish(store, { unread: Math.max(0, unread) });
      }
    })
    .catch(() => undefined);
}

/**
 * A burst of live events costs one re-read. A new tab's stream replays the
 * whole backlog in batches seconds apart, so events already counted cost none.
 */
function scheduleInboxRefresh(store: PipelineBadgesStore, event: LiveNotificationEvent): void {
  const eventId = event.scope === 'candidate' ? event.id : undefined;
  store.pendingEventId = Math.max(store.pendingEventId, eventId ?? Infinity);
  if (store.refreshTimer) clearTimeout(store.refreshTimer);
  store.refreshTimer = setTimeout(() => {
    store.refreshTimer = null;
    const newest = store.pendingEventId;
    store.pendingEventId = 0;
    if (newest > store.countedThroughId) refreshInboxUnread(store);
  }, EVENT_REFRESH_MS);
}

/** One live subscription however many badges are mounted. */
function watchInbox(
  store: PipelineBadgesStore,
  accountKey: string,
  runtime: AppRuntime,
): () => void {
  const token = Symbol();
  store.inboxWatchers.set(token, accountKey);
  if (store.inboxAccountKey !== accountKey) {
    store.inboxAccountKey = accountKey;
    store.countedThroughId = 0;
    store.pendingEventId = 0;
    if (store.refreshTimer) clearTimeout(store.refreshTimer);
    store.refreshTimer = null;
    store.stopInboxWatch?.();
    store.stopInboxWatch = null;
    store.inboxRefreshVersion += 1;
    publish(store, { unread: 0 });
  }
  if (!store.stopInboxWatch) {
    refreshInboxUnread(store);
    const stopNotifications = subscribeNotificationEvents({
      runtime,
      onEvent: (event) => scheduleInboxRefresh(store, event),
    });
    // A retry or recovered queue can remove an alert without a new notification ID.
    const stopApplications = subscribeApplicationEvents((event) => {
      if (
        store.activeAccountKey === accountKey &&
        (event.kind === 'resync' || event.change.source === 'mail')
      ) {
        recountActiveApplications(store);
      }
      if (affectsApplicationAlerts(event)) {
        scheduleInboxRefresh(store, {});
      }
    }, runtime);
    const stopMail = subscribeMailChanges(() => scheduleInboxRefresh(store, {}));
    store.stopInboxWatch = () => {
      stopMail();
      stopNotifications();
      stopApplications();
    };
  }
  return () => {
    store.inboxWatchers.delete(token);
    if ([...store.inboxWatchers.values()].includes(store.inboxAccountKey ?? '')) return;
    store.inboxRefreshVersion += 1;
    if (store.refreshTimer) clearTimeout(store.refreshTimer);
    store.refreshTimer = null;
    store.stopInboxWatch?.();
    store.stopInboxWatch = null;
  };
}

/**
 * Unread inbox items. Always 0 while an admin impersonates a member: the inbox
 * is private, and even its count is not shown.
 */
export function useInboxUnread(): number {
  const runtime = useAppRuntime();
  const store = getStore(runtime);
  const signedIn = useSignedIn();
  const { userId } = useAuth();
  const { hidden } = useJobsPrivateSurface();
  // A switched-off inbox has no unread count, and its API would only refuse.
  const inboxOn = useFeatureFlag('jobs_inbox');
  const accountKey = signedIn && !hidden && inboxOn ? userId : null;
  useEffect(() => {
    if (!accountKey) {
      store.inboxRefreshVersion += 1;
      publish(store, { unread: 0 });
      return;
    }
    return watchInbox(store, accountKey, runtime);
  }, [store, accountKey, runtime]);
  const unread = useBadgeStore(store).unread;
  return accountKey ? unread : 0;
}
