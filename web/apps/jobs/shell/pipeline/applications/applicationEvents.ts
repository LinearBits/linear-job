import { apiUrl } from '@linearbits/shared/api/request';
import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';
import type { ApplicationEventItem } from '@jobs/shell/jobs/data/featuresApi';

/** One `application.changed` event from `GET /api/jobs/events`. */
export interface ApplicationChange {
  applicationId: string;
  status: string;
  updatedAt: string;
  /** Where the write came from: `extension`, `web` or `ai-apply`. */
  source: string;
}

export type ApplicationEventsMessage =
  | { kind: 'change'; change: ApplicationChange }
  /** Changes may have been missed (the tab was hidden too long, or the stream was down): read again. */
  | { kind: 'resync' };

type Listener = (message: ApplicationEventsMessage) => void;

export function affectsApplicationAlerts(event: ApplicationEventsMessage): boolean {
  // A deletion event carries the application ID and an empty status.
  return (
    event.kind === 'resync' || event.change.source === 'ai-apply' || event.change.status === ''
  );
}

const EVENTS_PATH = '/api/jobs/events';
/** The server replays the last 2 minutes of events to a stream that resumes with Last-Event-ID. */
export const REPLAY_WINDOW_MS = 2 * 60_000;
const DEFAULT_RETRY_MS = 3_000;
const MAX_RETRY_MS = 5 * 60_000;
/** A stream the server ended on schedule (every 70 s) is resumed at once. */
const RESUME_MS = 250;
const MIN_HEALTHY_STREAM_MS = 5_000;
const LOCAL_DELETE_TTL_MS = 15_000;

interface ApplicationEventsState {
  listeners: Set<Listener>;
  running: boolean;
  controller: AbortController | null;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  lastEventId: string;
  retryMs: number;
  failures: number;
  lostAt: number;
  healthy: boolean;
  siblingTabs: BroadcastChannel | null;
  recentlyDeletedLocally: Map<string, number>;
  onVisibility: (() => void) | null;
  onPageHide: (() => void) | null;
  onPageShow: (() => void) | null;
}

const APPLICATION_EVENTS_TOKEN =
  createRuntimeToken<ApplicationEventsState>('jobs/application-events');

function getState(runtime: AppRuntime): ApplicationEventsState {
  return runtime.get(APPLICATION_EVENTS_TOKEN, (rt) => {
    const state: ApplicationEventsState = {
      listeners: new Set(),
      running: false,
      controller: null,
      reconnectTimer: null,
      lastEventId: '',
      retryMs: DEFAULT_RETRY_MS,
      failures: 0,
      lostAt: 0,
      healthy: false,
      siblingTabs: null,
      recentlyDeletedLocally: new Map(),
      onVisibility: null,
      onPageHide: null,
      onPageShow: null,
    };
    rt.onAccountReset(() => {
      disconnect(state);
      state.lastEventId = '';
      state.recentlyDeletedLocally.clear();
      state.lostAt = 0;
      state.failures = 0;
      state.healthy = false;
      if (state.running && state.listeners.size > 0 && document.visibilityState !== 'hidden') {
        void connect(state);
      }
    });
    return state;
  });
}

/**
 * Browsers without server-sent events (and test DOMs) get no live stream; the
 * stream itself is read with fetch so it can resume with Last-Event-ID and
 * honour the server's status codes and Retry-After.
 */
export function applicationEventsSupported(): boolean {
  return (
    typeof document !== 'undefined' &&
    typeof EventSource !== 'undefined' &&
    typeof fetch === 'function' &&
    typeof ReadableStream !== 'undefined'
  );
}

function emit(state: ApplicationEventsState, message: ApplicationEventsMessage): void {
  for (const listener of [...state.listeners]) listener(message);
}

function parseChange(data: string): ApplicationChange | null {
  try {
    const raw = JSON.parse(data) as Record<string, unknown>;
    if (typeof raw.applicationId !== 'string' || !raw.applicationId) return null;
    return {
      applicationId: raw.applicationId.slice(0, 80),
      status: typeof raw.status === 'string' ? raw.status : '',
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
      source: typeof raw.source === 'string' ? raw.source : '',
    };
  } catch {
    return null;
  }
}

/** Reads one server-sent event stream until it ends, dispatching each complete event. */
async function readStream(
  state: ApplicationEventsState,
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let event = '';
  let data: string[] = [];
  let id: string | null = null;
  let endedWithCR = false;
  const dispatch = () => {
    if (id !== null) state.lastEventId = id;
    if (event === 'application.resync') {
      emit(state, { kind: 'resync' });
      state.siblingTabs?.postMessage(null);
    }
    if (event === 'application.changed' && data.length > 0) {
      const change = parseChange(data.join('\n'));
      if (change) {
        emit(state, { kind: 'change', change });
        state.siblingTabs?.postMessage(null);
      }
    }
    event = '';
    data = [];
    id = null;
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done || signal.aborted) return;
      let chunk = decoder.decode(value, { stream: true });
      if (!chunk) continue;
      // A CRLF split across reads is one newline, never an event boundary.
      if (endedWithCR && chunk.startsWith('\n')) chunk = chunk.slice(1);
      endedWithCR = chunk.endsWith('\r');
      buffer += chunk;
      let newline = buffer.search(/\r\n|\r|\n/);
      while (newline !== -1) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + (buffer.startsWith('\r\n', newline) ? 2 : 1));
        newline = buffer.search(/\r\n|\r|\n/);
        if (line === '') {
          dispatch();
          continue;
        }
        if (line.startsWith(':')) continue;
        const colon = line.indexOf(':');
        const field = colon === -1 ? line : line.slice(0, colon);
        const raw = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '');
        if (field === 'event') event = raw;
        else if (field === 'data') data.push(raw);
        else if (field === 'id' && /^\d+$/.test(raw)) id = raw;
        else if (field === 'retry' && /^\d+$/.test(raw)) {
          state.retryMs = Math.min(MAX_RETRY_MS, Math.max(1_000, Number(raw)));
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

function retryAfter(header: string | null): number {
  const seconds = Number(header);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1_000 : 0;
}

function schedule(state: ApplicationEventsState, delayMs: number): void {
  if (!state.running || state.reconnectTimer) return;
  state.reconnectTimer = setTimeout(() => {
    state.reconnectTimer = null;
    void connect(state);
  }, delayMs);
}

function backoff(state: ApplicationEventsState): number {
  state.failures += 1;
  return Math.min(MAX_RETRY_MS, state.retryMs * 2 ** Math.min(state.failures - 1, 6));
}

async function connect(state: ApplicationEventsState): Promise<void> {
  if (!state.running || state.controller || document.visibilityState === 'hidden') return;
  const current = new AbortController();
  state.controller = current;
  // The resume point rides in the query: a Last-Event-ID header would need a
  // CORS preflight the API's allowlist does not grant.
  const path = state.lastEventId
    ? `${EVENTS_PATH}?lastEventId=${encodeURIComponent(state.lastEventId)}`
    : EVENTS_PATH;
  let response: Response;
  try {
    response = await fetch(apiUrl(path), {
      credentials: 'include',
      cache: 'no-store',
      headers: { Accept: 'text/event-stream' },
      signal: current.signal,
    });
  } catch {
    if (state.controller === current) state.controller = null;
    if (current.signal.aborted) return;
    if (!state.lostAt) state.lostAt = Date.now();
    schedule(state, backoff(state));
    return;
  }
  if (current.signal.aborted) return;
  if (!response.ok || !response.body) {
    state.controller = null;
    if (!state.lostAt) state.lostAt = Date.now();
    // Signed out or not a member: no stream until the tab is shown again.
    if (response.status === 401 || response.status === 403) return;
    schedule(state, Math.max(retryAfter(response.headers.get('Retry-After')), backoff(state)));
    return;
  }
  if (state.lostAt && (!state.lastEventId || Date.now() - state.lostAt > REPLAY_WINDOW_MS)) {
    emit(state, { kind: 'resync' });
  }
  state.lostAt = 0;
  state.failures = 0;
  state.healthy = true;
  const openedAt = Date.now();
  let ended = false;
  try {
    await readStream(state, response.body, current.signal);
    ended = true;
  } catch {
    // The stream broke; reconnect below.
  }
  if (state.controller !== current) return;
  state.controller = null;
  if (current.signal.aborted) return;
  state.lostAt = Date.now();
  schedule(
    state,
    ended && state.lostAt - openedAt >= MIN_HEALTHY_STREAM_MS ? RESUME_MS : state.retryMs,
  );
}

function disconnect(state: ApplicationEventsState): void {
  if (state.reconnectTimer) clearTimeout(state.reconnectTimer);
  state.reconnectTimer = null;
  state.controller?.abort();
  state.controller = null;
}

/** Remembers a delete initiated in this tab so its echoed SSE event skips a 404 refetch. */
export function markApplicationDeletedLocally(
  id: string,
  runtime: AppRuntime = currentAppRuntime(),
): void {
  const { recentlyDeletedLocally } = getState(runtime);
  const now = Date.now();
  recentlyDeletedLocally.set(id, now + LOCAL_DELETE_TTL_MS);
  if (recentlyDeletedLocally.size > 50) {
    for (const [key, expiresAt] of recentlyDeletedLocally) {
      if (expiresAt <= now) recentlyDeletedLocally.delete(key);
    }
  }
}

export function wasApplicationDeletedLocally(
  id: string,
  runtime: AppRuntime = currentAppRuntime(),
): boolean {
  const { recentlyDeletedLocally } = getState(runtime);
  const expiresAt = recentlyDeletedLocally.get(id);
  if (expiresAt === undefined) return false;
  if (expiresAt <= Date.now()) {
    recentlyDeletedLocally.delete(id);
    return false;
  }
  return true;
}

export function forgetApplicationDeletedLocally(
  id: string,
  runtime: AppRuntime = currentAppRuntime(),
): void {
  getState(runtime).recentlyDeletedLocally.delete(id);
}

export function subscribeApplicationEvents(
  listener: Listener,
  runtime: AppRuntime = currentAppRuntime(),
): () => void {
  const state = getState(runtime);
  state.listeners.add(listener);
  if (!state.running && applicationEventsSupported()) {
    state.running = true;
    state.healthy = false;
    state.lostAt = 0;
    state.failures = 0;
    state.retryMs = DEFAULT_RETRY_MS;
    // Tabs waiting for a stream slot can re-read their own account when a sibling receives an
    // event. Never relay application data or a replay cursor across account boundaries.
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        state.siblingTabs = new BroadcastChannel('linear-jobs:application-changed');
        state.siblingTabs.onmessage = () => {
          if (
            state.running &&
            document.visibilityState !== 'hidden' &&
            (!state.healthy || state.lostAt)
          ) {
            emit(state, { kind: 'resync' });
          }
        };
      } catch {
        // The existing reconnect and replay still cover browsers that block this channel.
      }
    }
    state.onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        if (!state.lostAt) state.lostAt = Date.now();
        disconnect(state);
        return;
      }
      const gap = state.lostAt ? Date.now() - state.lostAt : 0;
      if (!state.healthy || !state.lastEventId || gap > REPLAY_WINDOW_MS) {
        state.lastEventId = '';
        emit(state, { kind: 'resync' });
        state.lostAt = 0;
      }
      state.healthy = false;
      state.failures = 0;
      void connect(state);
    };
    state.onPageHide = () => disconnect(state);
    state.onPageShow = () => {
      if (!state.running || document.visibilityState === 'hidden') return;
      state.healthy = false;
      state.failures = 0;
      void connect(state);
    };
    document.addEventListener('visibilitychange', state.onVisibility);
    window.addEventListener('pagehide', state.onPageHide);
    window.addEventListener('pageshow', state.onPageShow);
    void connect(state);
  }
  return () => {
    state.listeners.delete(listener);
    if (state.listeners.size > 0 || !state.running) return;
    state.running = false;
    if (state.onVisibility) document.removeEventListener('visibilitychange', state.onVisibility);
    if (state.onPageHide) window.removeEventListener('pagehide', state.onPageHide);
    if (state.onPageShow) window.removeEventListener('pageshow', state.onPageShow);
    state.onVisibility = null;
    state.onPageHide = null;
    state.onPageShow = null;
    state.siblingTabs?.close();
    state.siblingTabs = null;
    disconnect(state);
    state.lastEventId = '';
  };
}

export function shortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
  });
}

/** A reminder due before today (local) that is still open. */
export function isOverdue(reminder: ApplicationEventItem, now = new Date()): boolean {
  if (reminder.completedAt || !reminder.dueAt) return false;
  const due = new Date(reminder.dueAt);
  if (Number.isNaN(due.getTime())) return false;
  return due < new Date(now.getFullYear(), now.getMonth(), now.getDate());
}
