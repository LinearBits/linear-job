import { useCallback, useSyncExternalStore } from 'react';
import { isSafeHttpUrl } from '@jobs/lib/utils/url';
import { resolvedAppTheme, type CompanionJobHandoff } from './companionCapabilities';
import { belongsToWorkspace, resolveCompanionEndpoints } from './companionEndpoints';
import {
  INITIAL_STATE,
  parseStatePatch,
  type CompanionBridgeState,
  type CompanionRunSnapshot,
  type CompanionTelemetry,
} from './companionBridgeState';

export type { CompanionBridgeState, CompanionRunSnapshot, CompanionTelemetry };

export const COMPANION_CHANNEL = 'linear-job-companion';
const COMPANION_READY_EVENT = 'linear-job-companion:ready';
const SOURCE_WEB = 'linearbits-web';
const SOURCE_EXT = 'linearbits-extension';
/** How long a command waits for its answer: pairing checks the key with the API first. */
export const COMMAND_TIMEOUT_MS = 20_000;
/**
 * Commands the Companion answers at once: the heartbeat (the next one is 15 s
 * away), and the ones a click waits on and may fall back from (opening the run's
 * tab, or the side panel) while Chrome still counts the click.
 */
export const QUICK_COMMAND_TIMEOUT_MS = 3_500;
const QUICK_COMMANDS = new Set(['ping', 'focusRunTab', 'openSidePanel', 'runAiApplyNow']);
const PING_INTERVAL_MS = 15000;
/**
 * A command's error when the extension sent no answer in time. Unlike a refusal,
 * the extension may still be acting on the command (pairing checks the key with
 * the API before it saves it).
 */
export const COMPANION_NO_REPLY =
  'Job Companion did not answer in time. Check that it is on in Chrome, then try again.';
/** A command's error when the page stopped listening before the answer came. */
export const COMPANION_BRIDGE_CLOSED = 'The Job Companion connection closed before it answered.';

/** The command got no answer, so the extension may still have acted on it. */
export function isUnanswered(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.message === COMPANION_NO_REPLY || error.message === COMPANION_BRIDGE_CLOSED)
  );
}

interface CompanionExtensionMessage {
  bridgeId?: unknown;
  source?: unknown;
  channel?: unknown;
  requestId?: unknown;
  type?: unknown;
  ok?: unknown;
  data?: Record<string, unknown>;
  error?: unknown;
}

interface PendingCommand {
  resolve: (data: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: number;
}

const bridgeListeners = new Set<() => void>();
const bridgePending = new Map<string, PendingCommand>();
let bridgeState: CompanionBridgeState = INITIAL_STATE;
let bridgeSuccessfulCommands = 0;
let bridgeAttached = false;
let bridgeTeardown: (() => void) | null = null;
let cachedInitialMarker: string | undefined;
let cachedInitialSnapshot: CompanionBridgeState = INITIAL_STATE;

function readMarker(): string | undefined {
  return typeof document !== 'undefined'
    ? document.documentElement?.dataset?.linearJobCompanion
    : undefined;
}

function readInitialSnapshot(): CompanionBridgeState {
  const marker = readMarker();
  if (marker !== cachedInitialMarker) {
    cachedInitialMarker = marker;
    cachedInitialSnapshot = marker
      ? { ...INITIAL_STATE, installed: true, version: marker }
      : INITIAL_STATE;
  }
  return cachedInitialSnapshot;
}

function getBridgeSnapshot(): CompanionBridgeState {
  return bridgeAttached ? bridgeState : readInitialSnapshot();
}

function getServerBridgeSnapshot(): CompanionBridgeState {
  return INITIAL_STATE;
}

function updateBridgeState(updater: (prev: CompanionBridgeState) => CompanionBridgeState): void {
  const next = updater(bridgeState);
  if (next === bridgeState) return;
  bridgeState = next;
  for (const listener of bridgeListeners) {
    listener();
  }
}

function sendBridgeCommand(
  type: string,
  payload: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Browser window unavailable'));
  }
  if (
    ['setAiApplyRunner', 'runAiApplyNow', 'focusRunTab', 'getTelemetry', 'getRunSnapshot'].includes(
      type,
    ) &&
    !belongsToWorkspace(bridgeState.appBase)
  ) {
    return Promise.reject(
      new Error('Companion is paired with another workspace. Connect it here first.'),
    );
  }
  const requestId = `ljc-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const timer = window.setTimeout(
      () => {
        bridgePending.delete(requestId);
        reject(new Error(COMPANION_NO_REPLY));
      },
      QUICK_COMMANDS.has(type) ? QUICK_COMMAND_TIMEOUT_MS : COMMAND_TIMEOUT_MS,
    );
    bridgePending.set(requestId, { resolve, reject, timer });
    window.postMessage(
      {
        source: SOURCE_WEB,
        channel:
          type !== 'ping' && bridgeState.bridgeId
            ? `${COMPANION_CHANNEL}:${bridgeState.bridgeId}`
            : COMPANION_CHANNEL,
        requestId,
        type,
        payload,
      },
      window.location.origin,
    );
  });
}

async function refreshBridge(): Promise<Record<string, unknown> | null> {
  const successfulBeforePing = bridgeSuccessfulCommands;
  try {
    const data = await sendBridgeCommand('ping', { theme: resolvedAppTheme() });
    updateBridgeState((prev) => parseStatePatch(prev, data));
    return data;
  } catch {
    if (bridgeSuccessfulCommands !== successfulBeforePing) return null;
    const marker = readMarker();
    updateBridgeState((prev) => ({
      ...prev,
      installed: prev.installed || Boolean(marker),
      version: prev.version || marker || null,
      connected: false,
      aiApplyEnabled: false,
      aiApplyBusy: false,
      aiApplyActiveStep: null,
      activeRunTitle: null,
    }));
    return null;
  }
}

function attachBridge(): void {
  if (bridgeAttached || typeof window === 'undefined') return;
  bridgeAttached = true;
  bridgeState = readInitialSnapshot();
  bridgeSuccessfulCommands = 0;

  const onMessage = (event: MessageEvent<CompanionExtensionMessage>) => {
    const trustedSameOrigin = event.origin === window.location.origin || event.origin === '';
    if (!trustedSameOrigin) return;
    const msg = event.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.source !== SOURCE_EXT || msg.channel !== COMPANION_CHANNEL) return;
    if (
      bridgeState.bridgeId &&
      belongsToWorkspace(bridgeState.appBase) &&
      msg.bridgeId !== bridgeState.bridgeId
    ) {
      return;
    }

    if (msg.data && typeof msg.data === 'object') {
      updateBridgeState((prev) => parseStatePatch(prev, msg.data));
    } else if (msg.type === 'ready') {
      updateBridgeState((prev) => ({ ...prev, installed: true }));
    }

    if (typeof msg.requestId === 'string') {
      const pending = bridgePending.get(msg.requestId);
      if (pending) {
        window.clearTimeout(pending.timer);
        bridgePending.delete(msg.requestId);
        if (msg.ok === false) {
          pending.reject(
            new Error(typeof msg.error === 'string' ? msg.error : 'Extension action failed'),
          );
        } else {
          bridgeSuccessfulCommands += 1;
          pending.resolve(msg.data ?? {});
        }
      }
    }
  };

  const onReady = (event: Event) => {
    const version = (event as CustomEvent<{ version?: string }>).detail?.version ?? null;
    updateBridgeState((prev) => ({
      ...prev,
      installed: true,
      version: version || prev.version,
    }));
    void refreshBridge();
  };

  const onVisibility = () => {
    if (document.visibilityState === 'visible') void refreshBridge();
  };

  window.addEventListener('message', onMessage);
  window.addEventListener(COMPANION_READY_EVENT, onReady);
  document.addEventListener('visibilitychange', onVisibility);
  void refreshBridge();

  const pingInterval = window.setInterval(() => {
    if (document.visibilityState === 'visible') void refreshBridge();
  }, PING_INTERVAL_MS);

  // Ping as soon as the theme flips so a theme-syncing Companion follows it.
  let lastTheme = resolvedAppTheme();
  const themeObserver =
    typeof MutationObserver === 'function'
      ? new MutationObserver(() => {
          const theme = resolvedAppTheme();
          if (theme === lastTheme) return;
          lastTheme = theme;
          void refreshBridge();
        })
      : null;
  themeObserver?.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['class'],
  });

  bridgeTeardown = () => {
    window.clearInterval(pingInterval);
    themeObserver?.disconnect();
    window.removeEventListener('message', onMessage);
    window.removeEventListener(COMPANION_READY_EVENT, onReady);
    document.removeEventListener('visibilitychange', onVisibility);
    // A command still waiting would otherwise never settle: its answer has no listener now.
    const waiting = [...bridgePending.values()];
    bridgePending.clear();
    for (const pending of waiting) {
      window.clearTimeout(pending.timer);
      pending.reject(new Error(COMPANION_BRIDGE_CLOSED));
    }
    bridgeAttached = false;
    bridgeState = INITIAL_STATE;
    bridgeSuccessfulCommands = 0;
  };
}

function subscribeBridge(listener: () => void): () => void {
  bridgeListeners.add(listener);
  if (bridgeListeners.size === 1) {
    attachBridge();
  }
  return () => {
    bridgeListeners.delete(listener);
    if (bridgeListeners.size === 0 && bridgeTeardown) {
      const teardown = bridgeTeardown;
      bridgeTeardown = null;
      teardown();
    }
  };
}

/**
 * Same-origin message bridge between the LinearBits web app and the Linear Job
 * Companion Chrome extension (`linearbits-bridge.js`). Backed by a module-level
 * ref-counted singleton store so multiple mounted consumers share one listener,
 * one MutationObserver, and one 15s polling interval.
 */
export function useCompanionBridge() {
  const state = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getServerBridgeSnapshot);

  const refresh = useCallback(() => refreshBridge(), []);

  const pairBrowser = useCallback(async (input: { token: string; deviceName?: string }) => {
    const { apiBase, appBase } = resolveCompanionEndpoints();
    const data = await sendBridgeCommand('pair', {
      token: input.token,
      apiBase,
      appBase,
      deviceName: input.deviceName ?? 'This Chrome',
    });
    bridgeSuccessfulCommands += 1;
    updateBridgeState((prev) => parseStatePatch(prev, { ...data, connected: true }));
    return data;
  }, []);

  const openSidePanel = useCallback(async () => {
    return sendBridgeCommand('openSidePanel');
  }, []);

  const setAiApplyRunner = useCallback(async (enabled: boolean) => {
    const data = await sendBridgeCommand('setAiApplyRunner', { enabled });
    bridgeSuccessfulCommands += 1;
    updateBridgeState((prev) => parseStatePatch(prev, data));
    return data;
  }, []);

  const runAiApplyNow = useCallback(async () => {
    const data = await sendBridgeCommand('runAiApplyNow');
    bridgeSuccessfulCommands += 1;
    updateBridgeState((prev) => parseStatePatch(prev, data));
    return data;
  }, []);

  const focusRunTab = useCallback(async (runId: string): Promise<boolean> => {
    try {
      const data = await sendBridgeCommand('focusRunTab', { runId });
      return Boolean(data.focused);
    } catch {
      return false;
    }
  }, []);

  const getTelemetry = useCallback(
    async (refreshStatus = false): Promise<CompanionTelemetry | null> => {
      try {
        const data = await sendBridgeCommand('getTelemetry', { refresh: refreshStatus });
        bridgeSuccessfulCommands += 1;
        updateBridgeState((prev) => parseStatePatch(prev, data));
        const raw = data.telemetry;
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
        return raw as CompanionTelemetry;
      } catch {
        return null;
      }
    },
    [],
  );

  const getRunSnapshot = useCallback(
    async (runId: string): Promise<CompanionRunSnapshot | null> => {
      try {
        const data = await sendBridgeCommand('getRunSnapshot', { runId });
        const raw = data.snapshot;
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
        return raw as CompanionRunSnapshot;
      } catch {
        return null;
      }
    },
    [],
  );

  /**
   * Opens a posting in the Companion's side panel and a new tab. Call it straight
   * from a click: Chrome opens the side panel only on a user gesture. Resolves
   * false when the Companion refused, did not answer, or predates `openJob`.
   */
  const openJob = useCallback(
    async (url: string, handoff?: CompanionJobHandoff): Promise<boolean> => {
      if (!isSafeHttpUrl(url)) return false;
      try {
        const supportsHandoff = bridgeState.capabilities.includes('fastTrack');
        const data = await sendBridgeCommand(
          'openJob',
          handoff && supportsHandoff ? { url, handoff } : { url },
        );
        if (data.opened !== true) return false;
        bridgeSuccessfulCommands += 1;
        return true;
      } catch (error) {
        // No reply (in time, or before the page stopped listening): the extension
        // may still be opening the tab, so a fallback window.open would leave two
        // tabs. Only a refusal falls back.
        return isUnanswered(error);
      }
    },
    [],
  );

  return {
    state,
    refresh,
    pairBrowser,
    openSidePanel,
    setAiApplyRunner,
    runAiApplyNow,
    focusRunTab,
    getTelemetry,
    getRunSnapshot,
    openJob,
  };
}
