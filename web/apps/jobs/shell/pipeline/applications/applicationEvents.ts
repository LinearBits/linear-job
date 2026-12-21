import { apiUrl } from '@linearbits/shared/api/request';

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

const EVENTS_PATH = '/api/jobs/events';
/** The server replays the last 2 minutes of events to a stream that resumes with Last-Event-ID. */
export const REPLAY_WINDOW_MS = 2 * 60_000;
const DEFAULT_RETRY_MS = 3_000;
const MAX_RETRY_MS = 5 * 60_000;
/** A stream the server ended on schedule (every 70 s) is resumed at once. */
const RESUME_MS = 250;
const MIN_HEALTHY_STREAM_MS = 5_000;

const listeners = new Set<Listener>();
let running = false;
let controller: AbortController | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let lastEventId = '';
let retryMs = DEFAULT_RETRY_MS;
let failures = 0;
/** When the stream was last lost (hidden, failed or ended); 0 while it is open. */
let lostAt = 0;
/** The stream answered at least once since the tab became visible. */
let healthy = false;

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

function emit(message: ApplicationEventsMessage): void {
  for (const listener of [...listeners]) listener(message);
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
async function readStream(body: ReadableStream<Uint8Array>, signal: AbortSignal): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let event = '';
  let data: string[] = [];
  let id: string | null = null;
  let endedWithCR = false;
  const dispatch = () => {
    if (id !== null) lastEventId = id;
    if (event === 'application.resync') emit({ kind: 'resync' });
    if (event === 'application.changed' && data.length > 0) {
      const change = parseChange(data.join('\n'));
      if (change) emit({ kind: 'change', change });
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
          retryMs = Math.min(MAX_RETRY_MS, Math.max(1_000, Number(raw)));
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

function schedule(delayMs: number): void {
  if (!running || reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void connect();
  }, delayMs);
}

function backoff(): number {
  failures += 1;
  return Math.min(MAX_RETRY_MS, retryMs * 2 ** Math.min(failures - 1, 6));
}

async function connect(): Promise<void> {
  if (!running || controller || document.visibilityState === 'hidden') return;
  const current = new AbortController();
  controller = current;
  // The resume point rides in the query: a Last-Event-ID header would need a
  // CORS preflight the API's allowlist does not grant.
  const path = lastEventId
    ? `${EVENTS_PATH}?lastEventId=${encodeURIComponent(lastEventId)}`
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
    if (controller === current) controller = null;
    if (current.signal.aborted) return;
    if (!lostAt) lostAt = Date.now();
    schedule(backoff());
    return;
  }
  if (current.signal.aborted) return;
  if (!response.ok || !response.body) {
    controller = null;
    if (!lostAt) lostAt = Date.now();
    // Signed out or not a member: no stream until the tab is shown again.
    if (response.status === 401 || response.status === 403) return;
    schedule(Math.max(retryAfter(response.headers.get('Retry-After')), backoff()));
    return;
  }
  if (lostAt && (!lastEventId || Date.now() - lostAt > REPLAY_WINDOW_MS)) {
    emit({ kind: 'resync' });
  }
  lostAt = 0;
  failures = 0;
  healthy = true;
  const openedAt = Date.now();
  let ended = false;
  try {
    await readStream(response.body, current.signal);
    ended = true;
  } catch {
    // The stream broke; reconnect below.
  }
  if (controller !== current) return;
  controller = null;
  if (current.signal.aborted) return;
  lostAt = Date.now();
  schedule(ended && lostAt - openedAt >= MIN_HEALTHY_STREAM_MS ? RESUME_MS : retryMs);
}

function disconnect(): void {
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = null;
  controller?.abort();
  controller = null;
}

function onVisibility(): void {
  if (document.visibilityState === 'hidden') {
    if (!lostAt) lostAt = Date.now();
    disconnect();
    return;
  }
  // Within the replay window a stream resumed from the last event replays what
  // was missed; beyond it, with no event to resume from, or with no working
  // stream, read everything again.
  const gap = lostAt ? Date.now() - lostAt : 0;
  if (!healthy || !lastEventId || gap > REPLAY_WINDOW_MS) {
    lastEventId = '';
    emit({ kind: 'resync' });
    lostAt = 0;
  }
  healthy = false;
  failures = 0;
  void connect();
}

/**
 * Live `application.changed` events for the signed-in member, over one shared
 * stream that is open only while the tab is visible. The stream ends every
 * 70 s; it resumes from the last event id, so nothing in between is lost.
 */
function onPageShow(): void {
  if (!running || document.visibilityState === 'hidden') return;
  healthy = false;
  failures = 0;
  void connect();
}

const recentlyDeletedLocally = new Map<string, number>();
const LOCAL_DELETE_TTL_MS = 15_000;

/** Remembers a delete initiated in this tab so its echoed SSE event skips a 404 refetch. */
export function markApplicationDeletedLocally(id: string): void {
  const now = Date.now();
  recentlyDeletedLocally.set(id, now + LOCAL_DELETE_TTL_MS);
  if (recentlyDeletedLocally.size > 50) {
    for (const [key, expiresAt] of recentlyDeletedLocally) {
      if (expiresAt <= now) recentlyDeletedLocally.delete(key);
    }
  }
}

export function wasApplicationDeletedLocally(id: string): boolean {
  const expiresAt = recentlyDeletedLocally.get(id);
  if (expiresAt === undefined) return false;
  if (expiresAt <= Date.now()) {
    recentlyDeletedLocally.delete(id);
    return false;
  }
  return true;
}

export function forgetApplicationDeletedLocally(id: string): void {
  recentlyDeletedLocally.delete(id);
}

export function subscribeApplicationEvents(listener: Listener): () => void {
  listeners.add(listener);
  if (!running && applicationEventsSupported()) {
    running = true;
    healthy = false;
    lostAt = 0;
    failures = 0;
    retryMs = DEFAULT_RETRY_MS;
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', disconnect);
    window.addEventListener('pageshow', onPageShow);
    void connect();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0 || !running) return;
    running = false;
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pagehide', disconnect);
    window.removeEventListener('pageshow', onPageShow);
    disconnect();
    lastEventId = '';
  };
}
