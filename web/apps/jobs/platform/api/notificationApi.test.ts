import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { resetJobsAccountScopeForTests, setJobsAccountScope } from '@jobs/store/jobsAccountScope';
import { subscribeNotificationEvents } from './notificationApi';

describe('notification events stream', () => {
  const mockFetch = vi.fn();

  beforeEach(() => {
    mockFetch.mockReset();
    vi.stubGlobal('fetch', mockFetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('deduplicates within a stream without dropping another scope with the same id', () => {
    let listener: ((event: MessageEvent<string>) => void) | undefined;
    class FakeEventSource {
      static readonly CLOSED = 2;
      onopen: (() => void) | null = null;
      onerror: (() => void) | null = null;
      addEventListener(_type: string, next: (event: MessageEvent<string>) => void) {
        listener = next;
      }
      close() {}
    }
    vi.stubGlobal('EventSource', FakeEventSource);
    const onEvent = vi.fn();
    const unsubscribe = subscribeNotificationEvents({ onEvent });
    const candidate = {
      data: JSON.stringify({ id: 7, scope: 'candidate', kind: 'stage_change' }),
    } as MessageEvent<string>;
    const employer = {
      data: JSON.stringify({ id: 7, scope: 'employer', kind: 'new_application' }),
    } as MessageEvent<string>;

    listener?.(candidate);
    listener?.(candidate);
    listener?.(employer);

    expect(onEvent).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  it('resumes both notification streams from session cursors', () => {
    let sourceUrl = '';
    class FakeEventSource {
      static readonly CLOSED = 2;
      onopen: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(url: string) {
        sourceUrl = url;
      }
      addEventListener() {}
      close() {}
    }
    vi.stubGlobal('sessionStorage', {
      getItem: vi.fn(() => JSON.stringify({ candidate: 12, employer: 34 })),
      setItem: vi.fn(),
    });
    vi.stubGlobal('EventSource', FakeEventSource);

    const unsubscribe = subscribeNotificationEvents({
      organizationId: 'org-1',
      onEvent: vi.fn(),
    });

    expect(sourceUrl).toContain('organizationId=org-1');
    expect(sourceUrl).toContain('candidateAfter=12');
    expect(sourceUrl).toContain('employerAfter=34');
    unsubscribe();
  });

  it('keeps a resume cursor per account and drops the per-organization one', () => {
    const legacyKey = 'linear-job:notification-cursors:org-1';
    const stored = new Map([[legacyKey, JSON.stringify({ candidate: 99, employer: 99 })]]);
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
      removeItem: (key: string) => stored.delete(key),
    });
    const urls: string[] = [];
    let listener: ((event: MessageEvent<string>) => void) | undefined;
    class FakeEventSource {
      static readonly CLOSED = 2;
      onopen: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(url: string) {
        urls.push(url);
      }
      addEventListener(_type: string, next: (event: MessageEvent<string>) => void) {
        listener = next;
      }
      close() {}
    }
    vi.stubGlobal('EventSource', FakeEventSource);
    const runtime = createTestRuntime();
    const signIn = (userId: string) =>
      setJobsAccountScope(
        {
          configured: true,
          loading: false,
          userId,
          isAnonymous: false,
          impersonating: false,
        },
        runtime,
      );

    try {
      signIn('account-a');
      const stopA = subscribeNotificationEvents({
        organizationId: 'org-1',
        onEvent: vi.fn(),
        runtime,
      });
      expect(urls[0]).not.toContain('After=');
      expect(stored.has(legacyKey)).toBe(false);
      listener?.({ data: JSON.stringify({ id: 41, scope: 'employer' }) } as MessageEvent<string>);
      stopA();

      signIn('account-b');
      subscribeNotificationEvents({ organizationId: 'org-1', onEvent: vi.fn(), runtime })();
      expect(urls[1]).not.toContain('employerAfter');

      signIn('account-a');
      subscribeNotificationEvents({ organizationId: 'org-1', onEvent: vi.fn(), runtime })();
      expect(urls[2]).toContain('employerAfter=41');
    } finally {
      resetJobsAccountScopeForTests(runtime);
    }
  });

  it('shares one stream between subscribers and closes it with the last one', () => {
    const opened: { close: ReturnType<typeof vi.fn> }[] = [];
    let listener: ((event: MessageEvent<string>) => void) | undefined;
    class FakeEventSource {
      static readonly CLOSED = 2;
      onopen: (() => void) | null = null;
      onerror: (() => void) | null = null;
      close = vi.fn();
      constructor() {
        opened.push(this);
      }
      addEventListener(_type: string, next: (event: MessageEvent<string>) => void) {
        listener = next;
      }
    }
    vi.stubGlobal('EventSource', FakeEventSource);
    const runtime = createTestRuntime();
    const first = vi.fn();
    const second = vi.fn();
    const stopFirst = subscribeNotificationEvents({ onEvent: first, runtime });
    const stopSecond = subscribeNotificationEvents({ onEvent: second, runtime });

    listener?.({ data: JSON.stringify({ id: 1, scope: 'candidate' }) } as MessageEvent<string>);

    expect(opened).toHaveLength(1);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
    stopFirst();
    expect(opened[0]!.close).not.toHaveBeenCalled();
    stopSecond();
    expect(opened[0]!.close).toHaveBeenCalledTimes(1);
  });
  it('skips poll ticks while the page is hidden and catches up once when it is shown', () => {
    vi.useFakeTimers();
    const page = Object.assign(new EventTarget(), {
      visibilityState: 'visible' as DocumentVisibilityState,
    });
    vi.stubGlobal('document', page);
    const opened: { onerror: (() => void) | null }[] = [];
    class FakeEventSource {
      onopen: (() => void) | null = null;
      onerror: (() => void) | null = null;
      close = vi.fn();
      constructor() {
        opened.push(this);
      }
      addEventListener() {}
    }
    vi.stubGlobal('EventSource', FakeEventSource);
    const onEvent = vi.fn();
    const stop = subscribeNotificationEvents({ onEvent, pollingIntervalMs: 1_000 });
    try {
      // The stream failed: subscribers fall back to polling.
      opened[0]!.onerror?.();
      vi.advanceTimersByTime(1_000);
      expect(onEvent).toHaveBeenCalledTimes(1);

      page.visibilityState = 'hidden';
      vi.advanceTimersByTime(5_000);
      expect(onEvent).toHaveBeenCalledTimes(1);

      page.visibilityState = 'visible';
      page.dispatchEvent(new Event('visibilitychange'));
      expect(onEvent).toHaveBeenCalledTimes(2);
      page.dispatchEvent(new Event('visibilitychange'));
      expect(onEvent).toHaveBeenCalledTimes(2);
    } finally {
      stop();
      vi.useRealTimers();
    }
  });

  it('releases navigation streams and resumes current cursors when history restores the page', () => {
    vi.stubGlobal('window', new EventTarget());
    const opened: FakeEventSource[] = [];
    class FakeEventSource {
      onopen: (() => void) | null = null;
      onerror: (() => void) | null = null;
      close = vi.fn();
      listener: ((event: MessageEvent<string>) => void) | undefined;
      constructor(readonly url: string) {
        opened.push(this);
      }
      addEventListener(_type: string, listener: (event: MessageEvent<string>) => void) {
        this.listener = listener;
      }
    }
    vi.stubGlobal('EventSource', FakeEventSource);
    vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: vi.fn() });
    const stop = subscribeNotificationEvents({ onEvent: vi.fn() });
    try {
      opened[0]!.listener?.({
        data: JSON.stringify({ id: 42, scope: 'candidate' }),
      } as MessageEvent<string>);
      window.dispatchEvent(new Event('pagehide'));
      expect(opened[0]!.close).toHaveBeenCalledTimes(1);
      window.dispatchEvent(new Event('pageshow'));
      expect(opened).toHaveLength(2);
      expect(opened[1]!.url).toContain('candidateAfter=42');
      window.dispatchEvent(new Event('pageshow'));
      expect(opened).toHaveLength(2);
    } finally {
      stop();
    }
    expect(opened.at(-1)!.close).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('pagehide'));
    window.dispatchEvent(new Event('pageshow'));
    expect(opened).toHaveLength(2);
  });

  it('suspends EventSource when hidden and reopens with latest cursor when visible (F063)', () => {
    const page = Object.assign(new EventTarget(), {
      visibilityState: 'visible' as DocumentVisibilityState,
    });
    vi.stubGlobal('document', page);
    const opened: {
      url: string;
      close: ReturnType<typeof vi.fn>;
      listener?: (e: MessageEvent<string>) => void;
    }[] = [];
    class FakeEventSource {
      onopen: (() => void) | null = null;
      onerror: (() => void) | null = null;
      close = vi.fn();
      listener?: (e: MessageEvent<string>) => void;
      constructor(readonly url: string) {
        opened.push(this);
      }
      addEventListener(_type: string, listener: (e: MessageEvent<string>) => void) {
        this.listener = listener;
      }
    }
    vi.stubGlobal('EventSource', FakeEventSource);
    vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: vi.fn() });

    const stop = subscribeNotificationEvents({ onEvent: vi.fn() });
    try {
      expect(opened).toHaveLength(1);
      opened[0]!.listener?.({
        data: JSON.stringify({ id: 55, scope: 'candidate' }),
      } as MessageEvent<string>);

      page.visibilityState = 'hidden';
      page.dispatchEvent(new Event('visibilitychange'));
      expect(opened[0]!.close).toHaveBeenCalledTimes(1);

      page.visibilityState = 'visible';
      page.dispatchEvent(new Event('visibilitychange'));
      expect(opened).toHaveLength(2);
      expect(opened[1]!.url).toContain('candidateAfter=55');
    } finally {
      stop();
    }
  });
});

it('shares one stream between subscribers that name no runtime, under the account’s cursor', () => {
  const opened: string[] = [];
  const stored = new Map([
    ['linear-job:notification-cursors:guest:candidate', JSON.stringify({ candidate: 99 })],
  ]);
  class FakeEventSource {
    static readonly CLOSED = 2;
    onopen = null;
    onerror = null;
    constructor(url: string) {
      opened.push(url);
    }
    addEventListener() {}
    close() {}
  }
  vi.stubGlobal('EventSource', FakeEventSource);
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: vi.fn(),
    removeItem: vi.fn(),
  });
  setJobsAccountScope({
    configured: true,
    loading: false,
    userId: 'account-b',
    isAnonymous: false,
    impersonating: false,
  });
  const stopBadge = subscribeNotificationEvents({ onEvent: vi.fn() });
  const stopPanel = subscribeNotificationEvents({ onEvent: vi.fn() });
  try {
    expect(opened).toHaveLength(1);
    expect(opened[0]).not.toContain('candidateAfter=99');
  } finally {
    stopBadge();
    stopPanel();
    resetJobsAccountScopeForTests();
    vi.unstubAllGlobals();
  }
});
