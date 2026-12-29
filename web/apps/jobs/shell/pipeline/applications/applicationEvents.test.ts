// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';

vi.mock('@linearbits/shared/api/request', () => ({
  apiUrl: (path: string) => `https://api.test${path}`,
}));

import {
  REPLAY_WINDOW_MS,
  subscribeApplicationEvents,
  type ApplicationEventsMessage,
} from './applicationEvents';

const encoder = new TextEncoder();
const fetchMock = vi.fn();
const stops: Array<() => void> = [];
let visibility: DocumentVisibilityState = 'visible';

function body(chunks: string[], open: boolean) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      if (!open) controller.close();
    },
  });
}

/** A stream that delivers `chunks`; `open` keeps it from ending, as a live stream would. */
function streamed(chunks: string[], open = false) {
  return { ok: true, status: 200, body: body(chunks, open), headers: new Headers() };
}

function refused(status: number, headers: Record<string, string> = {}) {
  return { ok: false, status, body: null, headers: new Headers(headers) };
}

function changed(id: number, applicationId: string, source = 'extension') {
  return (
    `id: ${id}\nevent: application.changed\n` +
    `data: {"applicationId":"${applicationId}","status":"applied","updatedAt":"2026-12-15T10:00:00Z","source":"${source}"}\n\n`
  );
}

let runtime = createTestRuntime();
function listen() {
  const got: ApplicationEventsMessage[] = [];
  stops.push(subscribeApplicationEvents((message) => got.push(message), runtime));
  return got;
}

function setVisibility(next: DocumentVisibilityState) {
  visibility = next;
  document.dispatchEvent(new Event('visibilitychange'));
}

type Init = { headers: Record<string, string>; signal: AbortSignal; credentials: string };
const sent = (call: number) => fetchMock.mock.calls[call]?.[1] as Init;
const flush = () => vi.advanceTimersByTimeAsync(0);

describe('subscribeApplicationEvents', () => {
  beforeEach(() => {
    runtime = createTestRuntime();
    vi.useFakeTimers();
    visibility = 'visible';
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    });
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    // A browser with server-sent events; the stream itself is read with fetch.
    vi.stubGlobal('EventSource', class {});
  });

  afterEach(() => {
    stops.splice(0).forEach((stop) => stop());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('reads changes split across chunks, skips heartbeats and other events, and resumes from the last id', async () => {
    fetchMock
      .mockResolvedValueOnce(
        streamed([
          'retry: 3000\n: heartbeat\n\n',
          changed(7, 'app-1'),
          'id: 8\nevent: something.else\ndata: {}\n\n',
          changed(9, 'app-2', 'ai-apply').slice(0, 30),
          changed(9, 'app-2', 'ai-apply').slice(30),
          'event: application.changed\ndata: not json\n\n',
        ]),
      )
      .mockResolvedValue(streamed([], true));
    const got = listen();
    await flush();

    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://api.test/api/jobs/events');
    expect(sent(0).credentials).toBe('include');
    // Only simple headers: a custom one would need a CORS preflight the API refuses.
    expect(sent(0).headers).toEqual({ Accept: 'text/event-stream' });
    expect(got).toEqual([
      {
        kind: 'change',
        change: {
          applicationId: 'app-1',
          status: 'applied',
          updatedAt: '2026-12-15T10:00:00Z',
          source: 'extension',
        },
      },
      {
        kind: 'change',
        change: {
          applicationId: 'app-2',
          status: 'applied',
          updatedAt: '2026-12-15T10:00:00Z',
          source: 'ai-apply',
        },
      },
    ]);

    await vi.advanceTimersByTimeAsync(3_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]?.[0]).toBe('https://api.test/api/jobs/events?lastEventId=9');
    expect(sent(1).headers).toEqual({ Accept: 'text/event-stream' });
  });

  it('does not dispatch a blank line when CRLF straddles two network reads', async () => {
    fetchMock.mockResolvedValue(streamed(changed(9, 'app-9').replaceAll('\n', '\r\n').split('')));
    const got = listen();
    await flush();
    expect(got).toEqual([
      expect.objectContaining({ change: expect.objectContaining({ applicationId: 'app-9' }) }),
    ]);
  });

  it('rejoins an idle stream from cursor zero without reloading the tracker', async () => {
    fetchMock
      .mockResolvedValueOnce(streamed(['id: 0\n\n']))
      .mockResolvedValue(streamed([changed(1, 'first-change')], true));
    const got = listen();
    await flush();
    await vi.advanceTimersByTimeAsync(3000);
    expect(fetchMock.mock.calls[1]?.[0]).toContain('lastEventId=0');
    expect(got.map((message) => message.kind)).toEqual(['change']);
  });

  it('reloads on a server replay gap, then resumes at the new cursor', async () => {
    fetchMock
      .mockResolvedValueOnce(streamed(['id: 90\nevent: application.resync\ndata: {}\n\n']))
      .mockResolvedValue(streamed([], true));
    const got = listen();
    await flush();
    expect(got).toEqual([{ kind: 'resync' }]);
    await vi.advanceTimersByTimeAsync(3000);
    expect(fetchMock.mock.calls[1]?.[0]).toContain('lastEventId=90');
    expect(got).toHaveLength(1);
  });

  it('resumes only from a numeric event id', async () => {
    fetchMock
      .mockResolvedValueOnce(
        streamed([changed(4, 'app-1'), 'id: 5&x=1\nevent: application.changed\ndata: {}\n\n']),
      )
      .mockResolvedValue(streamed([], true));
    listen();
    await flush();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(fetchMock.mock.calls[1]?.[0]).toBe('https://api.test/api/jobs/events?lastEventId=4');
  });

  it('resumes at once after the server ends a healthy stream on schedule', async () => {
    let end!: () => void;
    fetchMock
      .mockResolvedValueOnce({
        ...streamed([]),
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            end = () => controller.close();
          },
        }),
      })
      .mockResolvedValue(streamed([], true));
    listen();
    await flush();
    await vi.advanceTimersByTimeAsync(70_000);
    end();
    await vi.advanceTimersByTimeAsync(250);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('uses a sibling signal while the server limits streams and never relays application details', async () => {
    fetchMock.mockResolvedValueOnce(refused(429, { 'Retry-After': '30' }));
    const got = listen();
    await flush();
    const sibling = new BroadcastChannel('linear-jobs:application-changed');
    sibling.postMessage(null);
    await flush();
    expect(got).toEqual([{ kind: 'resync' }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    sibling.close();
  });

  it('waits as long as the server asks when it has too many streams open', async () => {
    fetchMock
      .mockResolvedValueOnce(refused(429, { 'Retry-After': '30' }))
      .mockResolvedValue(streamed([], true));
    listen();
    await flush();
    await vi.advanceTimersByTimeAsync(29_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('stops after a sign-out until the tab is shown again, then reads everything again', async () => {
    fetchMock.mockResolvedValueOnce(refused(401)).mockResolvedValue(streamed([], true));
    const got = listen();
    await flush();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    setVisibility('hidden');
    setVisibility('visible');
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(got).toEqual([{ kind: 'resync' }]);
  });

  it('closes while hidden, replays a short gap, and reads everything again after a long one', async () => {
    fetchMock.mockResolvedValueOnce(streamed([changed(5, 'app-1')], true));
    fetchMock.mockResolvedValue(streamed([], true));
    const got = listen();
    await flush();
    expect(got).toHaveLength(1);

    setVisibility('hidden');
    expect(sent(0).signal.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    setVisibility('visible');
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]?.[0]).toBe('https://api.test/api/jobs/events?lastEventId=5');
    expect(got.filter((message) => message.kind === 'resync')).toHaveLength(0);

    setVisibility('hidden');
    await vi.advanceTimersByTimeAsync(REPLAY_WINDOW_MS + 1_000);
    setVisibility('visible');
    await flush();
    expect(got.at(-1)).toEqual({ kind: 'resync' });
  });

  it('opens one stream for every subscriber and closes it with the last one', async () => {
    fetchMock.mockResolvedValue(streamed([], true));
    listen();
    listen();
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    stops.pop()?.();
    expect(sent(0).signal.aborted).toBe(false);
    stops.pop()?.();
    expect(sent(0).signal.aborted).toBe(true);
  });

  it('opens nothing in a browser without server-sent events', async () => {
    vi.stubGlobal('EventSource', undefined);
    listen();
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
