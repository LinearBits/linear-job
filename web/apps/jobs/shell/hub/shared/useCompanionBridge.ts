import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { useAuthOptional } from '@/platform/session/authContext';
import { onApplicationsChanged } from '@jobs/lib/events/applicationsChanged';
import { isSafeHttpUrl } from '@jobs/lib/utils/url';
import { computeAccountFingerprint } from './accountFingerprint';
import {
  openJobPayload,
  resolvedAppTheme,
  type CompanionJobHandoff,
} from './companionCapabilities';
import { belongsToWorkspace, resolveCompanionEndpoints } from './companionEndpoints';
import {
  INITIAL_STATE,
  parseStatePatch,
  withAccountCheck,
  type CompanionBridgeState,
  type CompanionRunSnapshot,
  type CompanionTelemetry,
} from './companionBridgeState';

export type { CompanionBridgeState, CompanionRunSnapshot, CompanionTelemetry };

export type CompanionPairInput =
  | { token: string; deviceName?: string | undefined }
  | { pairingCode: string; deviceName?: string | undefined };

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
/** Commands that read or save many jobs in another tab and may take longer to answer. */
const SLOW_COMMAND_TIMEOUT_MS: Readonly<Record<string, number>> = {
  scanTabJobs: 45_000,
  importJobs: 60_000,
};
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
/** Commands are refused while this Chrome's Companion acts for another account. */
export const COMPANION_OTHER_ACCOUNT =
  'Chrome is paired with another Linear Jobs account. Reconnect it here first.';
export const COMPANION_ACCOUNT_UNCHECKED =
  'This page can’t check which Linear Jobs account Job Companion is paired with, so it sends it nothing. Open Linear Jobs over https.';
const TOKEN_TO_CODE_COMPANION =
  'This Job Companion connects with a one-time code. Reload the page and connect again.';
/** Runner commands carry the signed-in account's fingerprint; the Companion refuses a mismatch. */
const ACCOUNT_BOUND_COMMANDS = new Set([
  'setAiApplyRunner',
  'runAiApplyNow',
  'focusRunTab',
  'getRunSnapshot',
]);
/** How long the Companion keeps a pairing waiting for confirmation in its window. */
export const PAIRING_CONFIRM_TTL_MS = 2 * 60_000;
const MAX_EVENT_IDS = 100;

/** The command got no answer, so the extension may still have acted on it. */
export function isUnanswered(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.message === COMPANION_NO_REPLY || error.message === COMPANION_BRIDGE_CLOSED)
  );
}

interface CompanionExtensionMessage {
  bridgeId?: unknown;
  ids?: unknown;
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
let pairingPendingSince = 0;
const changeListeners = new Set<(ids: string[]) => void>();

/** The signed-in profile the page acts for, and its fingerprint once computed. */
let accountProfileId: string | null = null;
let webFingerprint: string | null = null;
let webFingerprintReady: Promise<string | null> = Promise.resolve(null);
let fingerprintSettled = true;

/** Signed in, but this browser could not compute the account's fingerprint (no WebCrypto). */
function accountUnchecked(): boolean {
  return Boolean(accountProfileId) && fingerprintSettled && !webFingerprint;
}

function setBridgeAccount(profileId: string | null): void {
  if (profileId === accountProfileId) return;
  accountProfileId = profileId;
  webFingerprint = null;
  fingerprintSettled = !profileId;
  const ready = profileId
    ? computeAccountFingerprint(profileId).catch(() => null)
    : Promise.resolve(null);
  webFingerprintReady = ready;
  updateBridgeState((prev) => prev);
  void ready.then((fingerprint) => {
    if (webFingerprintReady !== ready) return;
    webFingerprint = fingerprint;
    fingerprintSettled = true;
    updateBridgeState((prev) => prev);
  });
}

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
  let next = withAccountCheck(updater(bridgeState), webFingerprint);
  if (next.pairingPending && Date.now() - pairingPendingSince > PAIRING_CONFIRM_TTL_MS) {
    next = { ...next, pairingPending: false };
  }
  if (next === bridgeState) return;
  bridgeState = next;
  for (const listener of bridgeListeners) {
    listener();
  }
}

function versionAtLeast(version: string, minimum: string): boolean {
  const parts = (value: string) => value.split('.').map((part) => Number.parseInt(part, 10) || 0);
  const have = parts(version);
  const want = parts(minimum);
  for (let i = 0; i < want.length; i += 1) {
    if ((have[i] ?? 0) !== want[i]) return (have[i] ?? 0) > (want[i] ?? 0);
  }
  return true;
}

/**
 * Whether this Chrome's Companion pairs with a one-time code (and must never be
 * sent a token): it announced `pairing-codes`, or, before its first ping
 * answered, it is 0.9.0 or newer.
 */
export function companionPairsWithCodes(): boolean {
  const state = getBridgeSnapshot();
  if (state.capabilities.length > 0) return state.capabilities.includes('pairing-codes');
  const version = state.version ?? readMarker() ?? '';
  return Boolean(version) && versionAtLeast(version, '0.9.0');
}

/** A pairing waits for the member in the Companion's window: another click would only start a second one. */
export function companionPairingPending(): boolean {
  return getBridgeSnapshot().pairingPending;
}

/**
 * Calls `listener` with the application ids the Companion reports it changed
 * (after its outbox synced), for as long as it is subscribed.
 */
export function onCompanionApplicationsChanged(listener: (ids: string[]) => void): () => void {
  changeListeners.add(listener);
  const release = subscribeBridge(() => undefined);
  return () => {
    changeListeners.delete(listener);
    release();
  };
}

function eventIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const ids = raw.filter(
    (id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 80,
  );
  return [...new Set(ids)].slice(0, MAX_EVENT_IDS);
}

function onCompanionEvent(type: unknown, ids: unknown): void {
  if (type === 'connectionChanged') {
    void refreshBridge();
    return;
  }
  if (type !== 'applicationsChanged' || bridgeState.accountMismatch || accountUnchecked()) return;
  const changed = eventIds(ids);
  if (changed.length === 0) return;
  for (const listener of [...changeListeners]) listener(changed);
}

function sendBridgeCommand(
  type: string,
  payload: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Browser window unavailable'));
  }
  if (type === 'ping' || type === 'pair') return postBridgeCommand(type, payload);
  if (bridgeState.accountMismatch) return Promise.reject(new Error(COMPANION_OTHER_ACCOUNT));
  // A signed-in page sends nothing else until it knows which account it acts for.
  if (accountProfileId && !webFingerprint) {
    if (fingerprintSettled) return Promise.reject(new Error(COMPANION_ACCOUNT_UNCHECKED));
    return webFingerprintReady.then(() => sendBridgeCommand(type, payload));
  }
  if (ACCOUNT_BOUND_COMMANDS.has(type) && webFingerprint) {
    return postBridgeCommand(type, { ...payload, accountFingerprint: webFingerprint });
  }
  return postBridgeCommand(type, payload);
}

function postBridgeCommand(
  type: string,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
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
      QUICK_COMMANDS.has(type)
        ? QUICK_COMMAND_TIMEOUT_MS
        : (SLOW_COMMAND_TIMEOUT_MS[type] ?? COMMAND_TIMEOUT_MS),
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
    if (msg.requestId === undefined && !msg.data && msg.type !== 'ready') {
      onCompanionEvent(msg.type, msg.ids);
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
  // Web writes tell the Companion which applications to read again (no gesture needed).
  const stopChangeRelay = onApplicationsChanged((ids) => {
    const state = bridgeState;
    if (ids.length === 0 || !state.connected || state.accountMismatch || accountUnchecked()) return;
    if (!state.capabilities.includes('applicationsChanged')) return;
    void sendBridgeCommand('applicationsChanged', { ids: ids.slice(0, MAX_EVENT_IDS) }).catch(
      () => undefined,
    );
  });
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
    stopChangeRelay();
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
  const auth = useAuthOptional();
  const profileId = auth && !auth.isAnonymous ? auth.userId : null;
  useEffect(() => setBridgeAccount(profileId), [profileId]);

  const refresh = useCallback(() => refreshBridge(), []);

  /**
   * Pairs this Chrome: with a one-time `pairingCode` the Companion redeems itself
   * (it may then wait for the member to confirm in its own window:
   * `pendingConfirmation`), or with a `token` for a Companion older than codes.
   */
  const pairBrowser = useCallback(async (input: CompanionPairInput) => {
    const { apiBase, appBase } = resolveCompanionEndpoints();
    const deviceName = input.deviceName ?? 'This Chrome';
    if ('token' in input && companionPairsWithCodes()) throw new Error(TOKEN_TO_CODE_COMPANION);
    const data = await sendBridgeCommand(
      'pair',
      'pairingCode' in input
        ? { pairingCode: input.pairingCode, apiBase, appBase, deviceName }
        : { token: input.token, apiBase, appBase, deviceName },
    );
    bridgeSuccessfulCommands += 1;
    const pending = data.pendingConfirmation === true && data.paired !== true;
    pairingPendingSince = pending ? Date.now() : 0;
    updateBridgeState((prev) => ({
      ...parseStatePatch(prev, pending ? data : { ...data, connected: true }),
      pairingPending: pending,
    }));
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
        const data = await sendBridgeCommand(
          'openJob',
          openJobPayload(url, handoff, bridgeState.capabilities),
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

  /** Open tabs that look like job lists or postings (title and host only). */
  const listJobTabs = useCallback(() => sendBridgeCommand('listJobTabs'), []);
  /** Reads the jobs on one listed tab with a catalog-match preview. Call it from a click. */
  const scanTabJobs = useCallback(
    (tabId: number) => sendBridgeCommand('scanTabJobs', { tabId }),
    [],
  );
  /** Saves scanned jobs to the tracker in batches. Call it from a click. */
  const importJobs = useCallback(
    (jobs: readonly unknown[]) => sendBridgeCommand('importJobs', { jobs }),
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
    listJobTabs,
    scanTabJobs,
    importJobs,
  };
}
