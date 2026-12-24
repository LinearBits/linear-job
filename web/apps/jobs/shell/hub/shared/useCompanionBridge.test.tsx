/**
 * @vitest-environment happy-dom
 */
import { act, renderHook } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';
import {
  COMMAND_TIMEOUT_MS,
  COMPANION_BRIDGE_CLOSED,
  COMPANION_CHANNEL,
  COMPANION_NO_REPLY,
  QUICK_COMMAND_TIMEOUT_MS,
  useCompanionBridge,
} from './useCompanionBridge';
import { companionCan, companionCanOpenJob, openJobWithCompanion } from './companionCapabilities';

afterEach(() => {
  delete document.documentElement.dataset.linearJobCompanion;
  document.documentElement.classList.remove('dark');
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** Delivers a message from the extension's content script. */
function fromExtension(body: Record<string, unknown>) {
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: window.location.origin,
        data: { source: 'linearbits-extension', channel: COMPANION_CHANNEL, ...body },
      }),
    );
  });
}

type PostedCommand = { type: string; requestId: string; payload: Record<string, unknown> };

function lastCommand(post: { mock: { calls: unknown[][] } }, type: string): PostedCommand {
  const calls = post.mock.calls.map((call) => call[0] as PostedCommand);
  const match = calls.filter((call) => call.type === type).at(-1);
  if (!match) throw new Error(`no ${type} command was posted`);
  return match;
}

describe('useCompanionBridge', () => {
  it('keeps a successful pairing when an older ping later times out', async () => {
    vi.useFakeTimers();
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    const { result, unmount } = renderHook(() => useCompanionBridge());
    const pairing = result.current.pairBrowser({ token: 'test-pair-token' });
    const request = post.mock.calls.at(-1)?.[0] as { requestId: string };
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: window.location.origin,
          data: {
            source: 'linearbits-extension',
            channel: COMPANION_CHANNEL,
            requestId: request.requestId,
            ok: true,
            data: { installed: true, connected: true },
          },
        }),
      );
    });
    await act(async () => pairing);
    await act(async () => vi.advanceTimersByTimeAsync(3500));
    expect(result.current.state.connected).toBe(true);
    unmount();
  });

  it('keeps a slow pairing that answers after 10 s instead of reporting it failed (X6)', async () => {
    vi.useFakeTimers();
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    const { result, unmount } = renderHook(() => useCompanionBridge());
    const pairing = result.current.pairBrowser({ token: 'test-pair-token' });
    const request = lastCommand(post, 'pair');
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    fromExtension({ requestId: request.requestId, ok: true, data: { connected: true } });
    await expect(pairing).resolves.toEqual({ connected: true });
    expect(result.current.state.connected).toBe(true);
    unmount();
  });

  it('rejects a command with a clear error after 20 s without an answer', async () => {
    vi.useFakeTimers();
    vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    const { result, unmount } = renderHook(() => useCompanionBridge());
    let settled: unknown = 'pending';
    const pairing = result.current.pairBrowser({ token: 'test-pair-token' }).then(
      () => (settled = 'resolved'),
      (error: Error) => (settled = error.message),
    );
    await act(async () => vi.advanceTimersByTimeAsync(COMMAND_TIMEOUT_MS - 1));
    expect(settled).toBe('pending');
    await act(async () => vi.advanceTimersByTimeAsync(1));
    await pairing;
    expect(settled).toBe(COMPANION_NO_REPLY);
    expect(COMPANION_NO_REPLY).toMatch(/did not answer in time/);
    unmount();
  });

  it('gives up on focusing a tab, opening the panel or running now after 3.5 s, while the click still counts', async () => {
    vi.useFakeTimers();
    vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    const { result, unmount } = renderHook(() => useCompanionBridge());
    fromExtension({ data: { connected: true, appBase: window.location.origin } });
    let focused: boolean | 'pending' = 'pending';
    void result.current.focusRunTab('run-1').then((value) => (focused = value));
    const running = result.current.runAiApplyNow().catch((error: Error) => error.message);
    const panel = result.current.openSidePanel().catch((error: Error) => error.message);

    await act(async () => vi.advanceTimersByTimeAsync(QUICK_COMMAND_TIMEOUT_MS - 1));
    expect(focused).toBe('pending');
    await act(async () => vi.advanceTimersByTimeAsync(1));

    expect(focused).toBe(false);
    await expect(running).resolves.toBe(COMPANION_NO_REPLY);
    await expect(panel).resolves.toBe(COMPANION_NO_REPLY);
    expect(QUICK_COMMAND_TIMEOUT_MS).toBeLessThan(5_000);
    unmount();
  });

  it('does not fall back to a second tab when the page stops listening before openJob is answered', async () => {
    vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    const { result, unmount } = renderHook(() => useCompanionBridge());
    const opening = result.current.openJob('https://jobs.example.com/7');
    unmount();
    await expect(opening).resolves.toBe(true);
  });

  it('reads the capture mode and hands a change to the Companion', async () => {
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    const { result, unmount } = renderHook(() => useCompanionBridge());
    const base = { connected: true, appBase: window.location.origin };
    fromExtension({ data: { ...base, capabilities: ['captureMode'], captureMode: 'manual' } });
    expect(result.current.state.captureMode).toBe('manual');
    expect(companionCan(result.current.state, 'captureMode')).toBe(true);

    const change = result.current.setCaptureMode('automatic');
    const { requestId, payload } = lastCommand(post, 'setCaptureMode');
    expect(payload).toMatchObject({ mode: 'automatic' });
    fromExtension({
      requestId,
      ok: true,
      data: { ...base, captureMode: 'manual', opened: true },
    });
    await expect(change).resolves.toEqual({ finishInChrome: true });
    expect(result.current.state.captureMode).toBe('manual');

    fromExtension({ data: { ...base, captureMode: 'automatic' } });
    expect(result.current.state.captureMode).toBe('automatic');
    fromExtension({ data: { ...base, captureMode: 'sometimes' } });
    expect(result.current.state.captureMode).not.toBe('sometimes');
    unmount();
  });

  it('opens the panel on Home with the search, and sends nothing extra otherwise', async () => {
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    const { result, unmount } = renderHook(() => useCompanionBridge());
    const handoff = { tab: 'home', search: { role: 'Nurse', place: 'Leeds' } } as const;
    const opening = result.current.openSidePanel(handoff);
    const { requestId, payload } = lastCommand(post, 'openSidePanel');
    expect(payload).toEqual({ handoff });
    fromExtension({ requestId, ok: true, data: {} });
    await opening;

    const plain = result.current.openSidePanel().catch(() => undefined);
    expect(lastCommand(post, 'openSidePanel').payload).not.toHaveProperty('handoff');
    unmount();
    await plain;
  });

  it('settles a waiting command when the last consumer unmounts', async () => {
    vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    const { result, unmount } = renderHook(() => useCompanionBridge());
    const opening = result.current.openSidePanel();
    unmount();
    await expect(opening).rejects.toThrow(COMPANION_BRIDGE_CLOSED);
  });

  it('clears stale runner state after a missed ping and recovers on the next heartbeat', async () => {
    vi.useFakeTimers();
    document.documentElement.dataset.linearJobCompanion = '1.2.3';
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    const { result, unmount } = renderHook(() => useCompanionBridge());

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: window.location.origin,
          data: {
            source: 'linearbits-extension',
            channel: COMPANION_CHANNEL,
            data: {
              connected: true,
              aiApplyEnabled: true,
              aiApplyBusy: true,
              activeRunTitle: 'Platform Engineer',
            },
          },
        }),
      );
    });
    expect(result.current.state.connected).toBe(true);

    await act(async () => vi.advanceTimersByTimeAsync(3500));
    expect(result.current.state).toMatchObject({
      installed: true,
      connected: false,
      aiApplyEnabled: false,
      aiApplyBusy: false,
      activeRunTitle: null,
    });

    await act(async () => vi.advanceTimersByTimeAsync(11500));
    expect(post).toHaveBeenCalledTimes(2);
    const ping = post.mock.calls.at(-1)?.[0] as { requestId: string };
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: window.location.origin,
          data: {
            source: 'linearbits-extension',
            channel: COMPANION_CHANNEL,
            requestId: ping.requestId,
            ok: true,
            data: { connected: true, aiApplyEnabled: true, aiApplyBusy: false },
          },
        }),
      );
    });
    await act(async () => Promise.resolve());
    expect(result.current.state.connected).toBe(true);
    expect(result.current.state.aiApplyEnabled).toBe(true);
    unmount();
  });

  it('sends the resolved app theme with every ping and pings again when it flips', async () => {
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    const { unmount } = renderHook(() => useCompanionBridge());
    expect(lastCommand(post, 'ping').payload).toEqual({ theme: 'light' });

    document.documentElement.classList.add('dark');
    await act(async () => Promise.resolve());
    expect(post).toHaveBeenCalledTimes(2);
    expect(lastCommand(post, 'ping').payload).toEqual({ theme: 'dark' });

    // An unrelated class change is not a theme change.
    document.documentElement.classList.add('cb');
    await act(async () => Promise.resolve());
    expect(post).toHaveBeenCalledTimes(2);
    document.documentElement.classList.remove('cb');
    unmount();
  });

  it('parses capabilities and the companion week defensively and keeps them when absent', () => {
    vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    const { result, unmount } = renderHook(() => useCompanionBridge());

    fromExtension({
      data: {
        connected: true,
        capabilities: ['openJob', 'companionStats', 7, '', 'openJob', 'themeSync'],
        companion: {
          weekApplied: 4.7,
          weeklyGoal: 10,
          appliedToday: -2,
          streak: 3,
          followUpsDue: '2',
          snippets: 5,
          outbox: Number.POSITIVE_INFINITY,
        },
      },
    });
    expect(result.current.state.capabilities).toEqual(['openJob', 'companionStats', 'themeSync']);
    expect(result.current.state.companion).toEqual({
      weekApplied: 4,
      weeklyGoal: 10,
      appliedToday: 0,
      streak: 3,
      followUpsDue: 0,
      snippets: 5,
      outbox: 0,
    });
    expect(companionCan(result.current.state, 'companionStats')).toBe(true);

    // A push without either field keeps both; a partial week keeps the rest.
    const capabilities = result.current.state.capabilities;
    fromExtension({ data: { connected: true, companion: { streak: 4, followUpsDue: 2 } } });
    expect(result.current.state.capabilities).toBe(capabilities);
    expect(result.current.state.companion).toMatchObject({
      weekApplied: 4,
      weeklyGoal: 10,
      streak: 4,
      followUpsDue: 2,
    });

    fromExtension({ data: { companion: null } });
    expect(result.current.state.companion).toBeNull();
    unmount();
  });

  it("reads AI Apply's pause reason, keeps it when absent and clears it when emptied", () => {
    vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    const { result, unmount } = renderHook(() => useCompanionBridge());

    expect(result.current.state.aiApplyPauseReason).toBeNull();
    fromExtension({ data: { connected: true, aiApply: { enabled: false, pauseReason: 'scope' } } });
    expect(result.current.state.aiApplyPauseReason).toBe('scope');
    fromExtension({ data: { connected: true, aiApply: { enabled: false } } });
    expect(result.current.state.aiApplyPauseReason).toBe('scope');
    fromExtension({ data: { connected: true, aiApply: { enabled: true, pauseReason: '' } } });
    expect(result.current.state.aiApplyPauseReason).toBeNull();
    unmount();
  });

  it('reports no capabilities for an older extension', () => {
    vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    const { result, unmount } = renderHook(() => useCompanionBridge());

    fromExtension({ data: { connected: true, version: '0.6.0' } });
    expect(result.current.state).toMatchObject({
      connected: true,
      capabilities: [],
      companion: null,
    });
    expect(companionCan(result.current.state, 'openJob')).toBe(false);
    expect(companionCanOpenJob(result.current.state, 'https://jobs.example.com/1')).toBe(false);
    unmount();
  });

  it('only offers openJob to a connected Companion that announced it, for an http(s) URL', () => {
    vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    const { result, unmount } = renderHook(() => useCompanionBridge());

    fromExtension({ data: { connected: false, capabilities: ['openJob'] } });
    expect(companionCanOpenJob(result.current.state, 'https://jobs.example.com/1')).toBe(false);
    fromExtension({ data: { connected: true } });
    expect(companionCanOpenJob(result.current.state, 'https://jobs.example.com/1')).toBe(true);
    expect(companionCanOpenJob(result.current.state, 'javascript:alert(1)')).toBe(false);
    expect(companionCanOpenJob(result.current.state, null)).toBe(false);
    unmount();
  });

  it('sends openJob with the posting URL and resolves true once the Companion opened it', async () => {
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    const { result, unmount } = renderHook(() => useCompanionBridge());

    const opening = result.current.openJob('https://jobs.example.com/42');
    const request = lastCommand(post, 'openJob');
    expect(request.payload).toEqual({ url: 'https://jobs.example.com/42' });
    fromExtension({
      requestId: request.requestId,
      ok: true,
      data: { ok: true, opened: true, sidePanel: true },
    });
    await expect(opening).resolves.toBe(true);
    unmount();
  });

  it('resolves openJob false on a refusal or an unsafe URL, and true on a slow reply (no second tab)', async () => {
    vi.useFakeTimers();
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    const { result, unmount } = renderHook(() => useCompanionBridge());

    const refused = result.current.openJob('https://jobs.example.com/1');
    fromExtension({
      requestId: lastCommand(post, 'openJob').requestId,
      ok: false,
      error: 'Unknown command',
    });
    await expect(refused).resolves.toBe(false);

    // A slow Companion may still open the posting; falling back would open it twice.
    const silent = result.current.openJob('https://jobs.example.com/2');
    await act(async () => vi.advanceTimersByTimeAsync(COMMAND_TIMEOUT_MS));
    await expect(silent).resolves.toBe(true);

    const sent = post.mock.calls.length;
    await expect(result.current.openJob('javascript:alert(1)')).resolves.toBe(false);
    expect(post).toHaveBeenCalledTimes(sent);
    unmount();
  });

  it('falls back to a plain new tab only when the Companion did not open the posting', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    await expect(
      openJobWithCompanion(async () => true, 'https://jobs.example.com/1'),
    ).resolves.toBe(true);
    expect(open).not.toHaveBeenCalled();

    await expect(
      openJobWithCompanion(async () => false, 'https://jobs.example.com/1'),
    ).resolves.toBe(false);
    expect(open).toHaveBeenCalledWith('https://jobs.example.com/1', '_blank', 'noopener');

    open.mockClear();
    await openJobWithCompanion(async () => false, 'javascript:alert(1)');
    expect(open).not.toHaveBeenCalled();
  });
});

it('does not expose or control a runner paired with another workspace', async () => {
  vi.useFakeTimers();
  const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
  const { result, unmount } = renderHook(() => useCompanionBridge());
  fromExtension({
    data: {
      connected: true,
      appBase: 'https://another-workspace.example/jobs',
      aiApplyEnabled: true,
      aiApplyBusy: true,
      activeRunTitle: 'Private role',
      applyInboxAddress: 'private@example.com',
    },
  });
  expect(result.current.state).toMatchObject({
    connected: false,
    aiApplyEnabled: false,
    activeRunTitle: null,
    applyInboxAddress: null,
  });
  const before = post.mock.calls.length;
  await expect(result.current.runAiApplyNow()).rejects.toThrow('another workspace');
  expect(await result.current.getTelemetry()).toBeNull();
  expect(post.mock.calls.length).toBe(before);
  fromExtension({
    data: { connected: true, appBase: window.location.origin + '/jobs', aiApplyEnabled: true },
  });
  expect(result.current.state.connected).toBe(true);
  unmount();
});

it('keeps the matching modern companion and addresses commands only to that installation', async () => {
  const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
  const { result, unmount } = renderHook(() => useCompanionBridge());
  const local = {
    bridgeId: 'local-installation',
    connected: true,
    appBase: window.location.origin,
    aiApplyEnabled: false,
  };
  fromExtension({ bridgeId: local.bridgeId, data: local });
  fromExtension({
    data: {
      connected: true,
      appBase: 'https://production.example',
      aiApplyEnabled: true,
    },
  });
  expect(result.current.state.connected).toBe(true);
  expect(result.current.state.aiApplyEnabled).toBe(false);
  const enabling = result.current.setAiApplyRunner(true);
  const request = lastCommand(post, 'setAiApplyRunner');
  expect(post.mock.calls.at(-1)?.[0]).toMatchObject({
    channel: `${COMPANION_CHANNEL}:local-installation`,
  });
  fromExtension({ requestId: request.requestId, ok: false, error: 'Wrong extension' });
  fromExtension({
    bridgeId: local.bridgeId,
    requestId: request.requestId,
    ok: true,
    data: { ...local, aiApplyEnabled: true },
  });
  await act(async () => enabling);
  expect(result.current.state.aiApplyEnabled).toBe(true);
  unmount();
});

it('selects a matching installation after a foreign installation replies first', () => {
  vi.spyOn(window, 'postMessage').mockImplementation(() => {});
  const { result, unmount } = renderHook(() => useCompanionBridge());
  fromExtension({
    bridgeId: 'foreign',
    data: {
      bridgeId: 'foreign',
      connected: false,
      appBase: 'https://production.example',
    },
  });
  fromExtension({
    bridgeId: 'local',
    data: {
      bridgeId: 'local',
      connected: true,
      appBase: window.location.origin,
    },
  });
  fromExtension({
    bridgeId: 'foreign',
    data: {
      bridgeId: 'foreign',
      connected: false,
      appBase: 'https://production.example',
    },
  });
  expect(result.current.state).toMatchObject({
    connected: true,
    bridgeId: 'local',
    aiApplyError: null,
  });
  unmount();
});

it('shares one listener, observer, and 15s ping interval across multiple mounted hooks (F069)', async () => {
  vi.useFakeTimers();
  const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
  const runtime = createTestRuntime();
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(RuntimeProvider, { runtime, children });
  const hooks = Array.from({ length: 5 }, () =>
    renderHook(() => useCompanionBridge(), { wrapper }),
  );

  // Only one initial ping was sent across all 5 mounted hooks.
  expect(post).toHaveBeenCalledTimes(1);
  const firstPing = post.mock.calls[0]?.[0] as { requestId: string };
  fromExtension({
    requestId: firstPing.requestId,
    ok: true,
    data: { connected: true, version: '2.0.0', aiApplyQueued: 3 },
  });
  await act(async () => Promise.resolve());

  // All 5 consumers see the identical shared snapshot.
  for (const h of hooks) {
    expect(h.result.current.state.connected).toBe(true);
    expect(h.result.current.state.aiApplyQueued).toBe(3);
  }

  // Advancing 15s fires exactly ONE heartbeat ping, not 5.
  await act(async () => vi.advanceTimersByTimeAsync(15000));
  expect(post).toHaveBeenCalledTimes(2);

  // Unmounting 4 of 5 hooks keeps the singleton alive; unmounting the last stops polling.
  for (const h of hooks.slice(0, 4)) h.unmount();
  await act(async () => vi.advanceTimersByTimeAsync(15000));
  expect(post).toHaveBeenCalledTimes(3);

  hooks[4]!.unmount();
  await act(async () => vi.advanceTimersByTimeAsync(30000));
  expect(post).toHaveBeenCalledTimes(3);
});
