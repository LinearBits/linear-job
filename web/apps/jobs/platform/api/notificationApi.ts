import { apiServerHttpBase } from '@linearbits/shared/api/config';
import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';

export interface LiveNotificationEvent {
  id?: number;
  scope?: 'candidate' | 'employer' | string;
  organizationId?: string;
  kind?: string;
  title?: string;
  body?: string;
  createdAt?: string;
  polling?: boolean;
}

interface NotificationChannel {
  listeners: Set<(event: LiveNotificationEvent) => void>;
  close: () => void;
}

interface NotificationServiceState {
  resolveAccountScope: () => string;
  channels: Map<string, NotificationChannel>;
}

const NOTIFICATION_SERVICE_TOKEN = createRuntimeToken<NotificationServiceState>(
  'jobs/notification-streams',
);

function getService(runtime: AppRuntime): NotificationServiceState {
  return runtime.get(NOTIFICATION_SERVICE_TOKEN, (rt) => {
    const service: NotificationServiceState = {
      resolveAccountScope: () => 'guest',
      channels: new Map(),
    };
    rt.onAccountReset(() => {
      for (const ch of service.channels.values()) ch.close();
      service.channels.clear();
    });
    return service;
  });
}

/** Registers the account scope resolver from the store layer on the given runtime. */
export function setNotificationAccountScopeResolver(
  resolver: () => string,
  runtime?: AppRuntime,
): void {
  if (runtime) getService(runtime).resolveAccountScope = resolver;
}

const CURSOR_PREFIX = 'linear-job:notification-cursors:';

export function subscribeNotificationEvents({
  organizationId,
  onEvent,
  pollingIntervalMs = 30_000,
  runtime,
}: {
  organizationId?: string;
  onEvent: (event: LiveNotificationEvent) => void;
  pollingIntervalMs?: number;
  runtime?: AppRuntime;
}): () => void {
  if (!runtime) {
    const key = `guest:${organizationId ?? 'candidate'}`;
    return openNotificationStream(organizationId, key, pollingIntervalMs, onEvent);
  }
  const service = getService(runtime);
  const key = `${service.resolveAccountScope()}:${organizationId ?? 'candidate'}`;
  let channel = service.channels.get(key);
  if (!channel) {
    const listeners = new Set<(event: LiveNotificationEvent) => void>();
    const close = openNotificationStream(organizationId, key, pollingIntervalMs, (event) => {
      for (const listener of [...listeners]) listener(event);
    });
    channel = { listeners, close };
    service.channels.set(key, channel);
  }
  const current = channel;
  current.listeners.add(onEvent);
  return () => {
    current.listeners.delete(onEvent);
    if (current.listeners.size > 0 || service.channels.get(key) !== current) return;
    service.channels.delete(key);
    current.close();
  };
}

function openNotificationStream(
  organizationId: string | undefined,
  channelKey: string,
  pollingIntervalMs: number,
  onEvent: (event: LiveNotificationEvent) => void,
): () => void {
  let source: EventSource | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let closed = false;
  let suspended = false;
  const seenEventIds = new Set<string>();
  const cursorStorageKey = `${CURSOR_PREFIX}${channelKey}`;
  let candidateAfter = 0;
  let employerAfter = 0;
  try {
    const stored = JSON.parse(sessionStorage.getItem(cursorStorageKey) ?? '{}') as {
      candidate?: number;
      employer?: number;
    };
    candidateAfter = Number.isSafeInteger(stored.candidate) ? Math.max(0, stored.candidate!) : 0;
    employerAfter = Number.isSafeInteger(stored.employer) ? Math.max(0, stored.employer!) : 0;
    // The cursor used to be kept per organization only, shared by every account.
    sessionStorage.removeItem(`${CURSOR_PREFIX}${organizationId ?? 'candidate'}`);
  } catch {
    // Cursor persistence is best effort in browsers that restrict session storage.
  }

  const emit = (event: LiveNotificationEvent) => {
    if (event.id != null) {
      const eventScope = event.scope ?? 'unknown';
      const eventIdentity = `${eventScope}:${event.organizationId ?? ''}:${event.id}`;
      if (seenEventIds.has(eventIdentity)) return;
      seenEventIds.add(eventIdentity);
      if (seenEventIds.size > 1_000) {
        const oldest = seenEventIds.values().next().value;
        if (oldest != null) seenEventIds.delete(oldest);
      }
      if (event.scope === 'candidate') candidateAfter = Math.max(candidateAfter, event.id);
      if (event.scope === 'employer') employerAfter = Math.max(employerAfter, event.id);
      try {
        sessionStorage.setItem(
          cursorStorageKey,
          JSON.stringify({ candidate: candidateAfter, employer: employerAfter }),
        );
      } catch {
        // Cursor persistence is best effort in browsers that restrict session storage.
      }
    }
    onEvent(event);
  };

  // Every subscriber refetches on a poll tick: a hidden tab skips them and
  // catches up with one tick when it is shown again.
  let missedPoll = false;
  const pageHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';
  const startPolling = () => {
    if (pollTimer || closed || suspended) return;
    pollTimer = setInterval(() => {
      if (pageHidden()) missedPoll = true;
      else emit({ polling: true });
    }, pollingIntervalMs);
  };
  const catchUp = () => {
    if (!missedPoll || pageHidden()) return;
    missedPoll = false;
    if (pollTimer) emit({ polling: true });
  };
  const stopPolling = () => {
    if (!pollTimer) return;
    clearInterval(pollTimer);
    pollTimer = null;
  };

  const connect = () => {
    if (closed || suspended || source) return;
    if (pageHidden()) {
      suspended = true;
      return;
    }
    if (typeof EventSource === 'undefined') {
      startPolling();
    } else {
      const query = new URLSearchParams();
      if (organizationId) query.set('organizationId', organizationId);
      if (candidateAfter > 0) query.set('candidateAfter', String(candidateAfter));
      if (employerAfter > 0) query.set('employerAfter', String(employerAfter));
      const suffix = query.toString() ? `?${query}` : '';
      try {
        source = new EventSource(`${apiServerHttpBase()}/api/jobs/notifications/stream${suffix}`, {
          withCredentials: true,
        });
        source.onopen = stopPolling;
        source.onerror = startPolling;
        source.addEventListener('notification', (message) => {
          try {
            emit(JSON.parse((message as MessageEvent<string>).data) as LiveNotificationEvent);
          } catch {
            emit({});
          }
        });
      } catch {
        startPolling();
      }
    }
  };
  const suspend = () => {
    suspended = true;
    stopPolling();
    source?.close();
    source = null;
  };
  const resume = () => {
    if (!suspended || closed || pageHidden()) return;
    suspended = false;
    connect();
  };
  const onVisibilityChange = () => {
    if (pageHidden()) {
      suspend();
      return;
    }
    if (suspended) {
      resume();
      return;
    }
    catchUp();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', suspend);
    window.addEventListener('pageshow', resume);
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }
  connect();

  return () => {
    closed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', suspend);
      window.removeEventListener('pageshow', resume);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
    suspend();
  };
}
