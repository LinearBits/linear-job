import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';
import { onApplicationsChanged } from '@jobs/lib/events/applicationsChanged';
import { computeAccountFingerprint } from './accountFingerprint';
import { resolvedAppTheme } from './companionCapabilities';
import { belongsToWorkspace } from './companionEndpoints';
import {
  eventIds,
  INITIAL_STATE,
  MAX_EVENT_IDS,
  parseStatePatch,
  versionAtLeast,
  withAccountCheck,
  type CompanionBridgeState,
} from './companionBridgeState';

export const COMPANION_CHANNEL = 'linear-job-companion';
const COMPANION_READY_EVENT = 'linear-job-companion:ready';
const SOURCE_WEB = 'linearbits-web';
const SOURCE_EXT = 'linearbits-extension';
export const COMMAND_TIMEOUT_MS = 20_000;
export const QUICK_COMMAND_TIMEOUT_MS = 3_500;
const QUICK_COMMANDS = new Set(['ping', 'focusRunTab', 'openSidePanel', 'runAiApplyNow']);
const SLOW_COMMAND_TIMEOUT_MS: Readonly<Record<string, number>> = {
  scanTabJobs: 45_000,
  importJobs: 60_000,
};
const PING_INTERVAL_MS = 15000;
export const COMPANION_NO_REPLY =
  'Job Companion did not answer in time. Check that it is on in Chrome, then try again.';
export const COMPANION_BRIDGE_CLOSED = 'The Job Companion connection closed before it answered.';
export const COMPANION_OTHER_ACCOUNT =
  'Chrome is paired with another Linear Jobs account. Reconnect it here first.';
export const COMPANION_ACCOUNT_UNCHECKED =
  'This page can’t check which Linear Jobs account Job Companion is paired with, so it sends it nothing. Open Linear Jobs over https.';
const ACCOUNT_BOUND_COMMANDS = new Set([
  'setAiApplyRunner',
  'runAiApplyNow',
  'focusRunTab',
  'getTelemetry',
  'getRunSnapshot',
]);
export const PAIRING_CONFIRM_TTL_MS = 2 * 60_000;
const COMPANION_APPS_CHANGED_EVENT = 'linear-jobs:companion-apps-changed';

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

export interface CompanionBridgeStore {
  listeners: Set<() => void>;
  pending: Map<string, PendingCommand>;
  state: CompanionBridgeState;
  successfulCommands: number;
  attached: boolean;
  teardown: (() => void) | null;
  cachedInitialMarker: string | undefined;
  cachedInitialSnapshot: CompanionBridgeState;
  pairingPendingSince: number;
  changeListeners: Set<(ids: string[]) => void>;
  accountProfileId: string | null;
  webFingerprint: string | null;
  webFingerprintReady: Promise<string | null>;
  fingerprintSettled: boolean;
}

const COMPANION_BRIDGE_TOKEN = createRuntimeToken<CompanionBridgeStore>('jobs/companion-bridge');

export function getBridgeStore(runtime: AppRuntime): CompanionBridgeStore {
  return runtime.get(COMPANION_BRIDGE_TOKEN, (rt) => {
    const store: CompanionBridgeStore = {
      listeners: new Set(),
      pending: new Map(),
      state: INITIAL_STATE,
      successfulCommands: 0,
      attached: false,
      teardown: null,
      cachedInitialMarker: undefined,
      cachedInitialSnapshot: INITIAL_STATE,
      pairingPendingSince: 0,
      changeListeners: new Set(),
      accountProfileId: null,
      webFingerprint: null,
      webFingerprintReady: Promise.resolve(null),
      fingerprintSettled: true,
    };
    rt.onAccountReset(() => {
      setBridgeAccount(store, null);
      if (store.teardown) {
        const stop = store.teardown;
        store.teardown = null;
        stop();
      }
      store.pairingPendingSince = 0;
      store.state = INITIAL_STATE;
      // A page that stays mounted across the sign-in keeps its listeners and never subscribes again.
      if (store.listeners.size > 0) attachBridge(store);
      for (const listener of store.listeners) listener();
    });
    return store;
  });
}

function accountUnchecked(store: CompanionBridgeStore): boolean {
  return Boolean(store.accountProfileId) && store.fingerprintSettled && !store.webFingerprint;
}

export function setBridgeAccount(store: CompanionBridgeStore, profileId: string | null): void {
  if (profileId === store.accountProfileId) return;
  store.accountProfileId = profileId;
  store.webFingerprint = null;
  store.fingerprintSettled = !profileId;
  const ready = profileId
    ? computeAccountFingerprint(profileId).catch(() => null)
    : Promise.resolve(null);
  store.webFingerprintReady = ready;
  updateBridgeState(store, (prev) => prev);
  void ready.then((fingerprint) => {
    if (store.webFingerprintReady !== ready) return;
    store.webFingerprint = fingerprint;
    store.fingerprintSettled = true;
    updateBridgeState(store, (prev) => prev);
  });
}

function readMarker(): string | undefined {
  return typeof document !== 'undefined'
    ? document.documentElement?.dataset?.linearJobCompanion
    : undefined;
}

function readInitialSnapshot(store?: CompanionBridgeStore): CompanionBridgeState {
  const marker = readMarker();
  if (!store) {
    return marker ? { ...INITIAL_STATE, installed: true, version: marker } : INITIAL_STATE;
  }
  if (marker !== store.cachedInitialMarker) {
    store.cachedInitialMarker = marker;
    store.cachedInitialSnapshot = marker
      ? { ...INITIAL_STATE, installed: true, version: marker }
      : INITIAL_STATE;
  }
  return store.cachedInitialSnapshot;
}

export function getBridgeSnapshot(store: CompanionBridgeStore): CompanionBridgeState {
  return store.attached ? store.state : readInitialSnapshot(store);
}

export function getServerBridgeSnapshot(): CompanionBridgeState {
  return INITIAL_STATE;
}

export function updateBridgeState(
  store: CompanionBridgeStore,
  updater: (prev: CompanionBridgeState) => CompanionBridgeState,
): void {
  let next = withAccountCheck(updater(store.state), store.webFingerprint);
  if (next.pairingPending && Date.now() - store.pairingPendingSince > PAIRING_CONFIRM_TTL_MS) {
    next = { ...next, pairingPending: false };
  }
  if (next === store.state) return;
  store.state = next;
  for (const listener of store.listeners) {
    listener();
  }
}

export function companionPairsWithCodes(runtime: AppRuntime = currentAppRuntime()): boolean {
  const state = getBridgeSnapshot(getBridgeStore(runtime));
  if (state.capabilities.length > 0) return state.capabilities.includes('pairing-codes');
  const version = state.version ?? readMarker() ?? '';
  return Boolean(version) && versionAtLeast(version, '0.9.0');
}

/** True when the Companion itself says its window is still asking; an older one never says. */
export function companionPairingPending(runtime: AppRuntime = currentAppRuntime()): boolean {
  const state = getBridgeSnapshot(getBridgeStore(runtime));
  return state.pairingPending && state.pairingReported === true;
}

export function onCompanionApplicationsChanged(
  listener: (ids: string[]) => void,
  runtime: AppRuntime = currentAppRuntime(),
): () => void {
  const store = getBridgeStore(runtime);
  store.changeListeners.add(listener);
  const release = subscribeBridge(store, () => undefined);
  return () => {
    store.changeListeners.delete(listener);
    release();
  };
}

function onCompanionEvent(store: CompanionBridgeStore, type: unknown, ids: unknown): void {
  if (type === 'connectionChanged') {
    void refreshBridge(store);
    return;
  }
  if (type !== 'applicationsChanged' || store.state.accountMismatch || accountUnchecked(store)) {
    return;
  }
  const changed = eventIds(ids);
  if (changed.length === 0) return;
  for (const listener of [...store.changeListeners]) listener(changed);
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    window.dispatchEvent(
      new CustomEvent<string[]>(COMPANION_APPS_CHANGED_EVENT, { detail: changed }),
    );
  }
}

export function sendBridgeCommand(
  store: CompanionBridgeStore,
  type: string,
  payload: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Browser window unavailable'));
  }
  if (type === 'ping' || type === 'pair') return postBridgeCommand(store, type, payload);
  if (store.state.accountMismatch) return Promise.reject(new Error(COMPANION_OTHER_ACCOUNT));
  if (store.accountProfileId && !store.webFingerprint) {
    if (store.fingerprintSettled) return Promise.reject(new Error(COMPANION_ACCOUNT_UNCHECKED));
    return store.webFingerprintReady.then(() => sendBridgeCommand(store, type, payload));
  }
  if (ACCOUNT_BOUND_COMMANDS.has(type) && store.webFingerprint) {
    return postBridgeCommand(store, type, { ...payload, accountFingerprint: store.webFingerprint });
  }
  return postBridgeCommand(store, type, payload);
}

function postBridgeCommand(
  store: CompanionBridgeStore,
  type: string,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (
    ['setAiApplyRunner', 'runAiApplyNow', 'focusRunTab', 'getTelemetry', 'getRunSnapshot'].includes(
      type,
    ) &&
    !belongsToWorkspace(store.state.appBase)
  ) {
    return Promise.reject(
      new Error('Companion is paired with another workspace. Connect it here first.'),
    );
  }
  const requestId = `ljc-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const timer = window.setTimeout(
      () => {
        store.pending.delete(requestId);
        reject(new Error(COMPANION_NO_REPLY));
      },
      QUICK_COMMANDS.has(type)
        ? QUICK_COMMAND_TIMEOUT_MS
        : (SLOW_COMMAND_TIMEOUT_MS[type] ?? COMMAND_TIMEOUT_MS),
    );
    store.pending.set(requestId, { resolve, reject, timer });
    window.postMessage(
      {
        source: SOURCE_WEB,
        channel:
          type !== 'ping' && store.state.bridgeId
            ? `${COMPANION_CHANNEL}:${store.state.bridgeId}`
            : COMPANION_CHANNEL,
        requestId,
        type,
        payload,
      },
      window.location.origin,
    );
  });
}

export async function refreshBridge(
  store: CompanionBridgeStore,
): Promise<Record<string, unknown> | null> {
  const successfulBeforePing = store.successfulCommands;
  try {
    const data = await sendBridgeCommand(store, 'ping', { theme: resolvedAppTheme() });
    updateBridgeState(store, (prev) => parseStatePatch(prev, data));
    return data;
  } catch {
    if (store.successfulCommands !== successfulBeforePing) return null;
    const marker = readMarker();
    updateBridgeState(store, (prev) => ({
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

function attachBridge(store: CompanionBridgeStore): void {
  if (store.attached || typeof window === 'undefined') return;
  store.attached = true;
  store.state = readInitialSnapshot(store);
  store.successfulCommands = 0;

  const onMessage = (event: MessageEvent<CompanionExtensionMessage>) => {
    const trustedSameOrigin = event.origin === window.location.origin || event.origin === '';
    if (!trustedSameOrigin) return;
    const msg = event.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.source !== SOURCE_EXT || msg.channel !== COMPANION_CHANNEL) return;
    if (
      store.state.bridgeId &&
      belongsToWorkspace(store.state.appBase) &&
      msg.bridgeId !== store.state.bridgeId
    ) {
      return;
    }
    if (msg.requestId === undefined && !msg.data && msg.type !== 'ready') {
      onCompanionEvent(store, msg.type, msg.ids);
      return;
    }
    if (msg.data && typeof msg.data === 'object') {
      if (msg.data.pairingPending === true) store.pairingPendingSince = Date.now();
      updateBridgeState(store, (prev) => parseStatePatch(prev, msg.data));
    } else if (msg.type === 'ready') {
      updateBridgeState(store, (prev) => ({ ...prev, installed: true }));
    }
    if (typeof msg.requestId === 'string') {
      const pending = store.pending.get(msg.requestId);
      if (pending) {
        window.clearTimeout(pending.timer);
        store.pending.delete(msg.requestId);
        if (msg.ok === false) {
          pending.reject(
            new Error(typeof msg.error === 'string' ? msg.error : 'Extension action failed'),
          );
        } else {
          store.successfulCommands += 1;
          pending.resolve(msg.data ?? {});
        }
      }
    }
  };

  const onReady = (event: Event) => {
    const version = (event as CustomEvent<{ version?: string }>).detail?.version ?? null;
    updateBridgeState(store, (prev) => ({
      ...prev,
      installed: true,
      version: version || prev.version,
    }));
    void refreshBridge(store);
  };

  const onVisibility = () => {
    if (document.visibilityState === 'visible') void refreshBridge(store);
  };

  window.addEventListener('message', onMessage);
  window.addEventListener(COMPANION_READY_EVENT, onReady);
  document.addEventListener('visibilitychange', onVisibility);
  const stopChangeRelay = onApplicationsChanged((ids) => {
    const state = store.state;
    if (ids.length === 0 || !state.connected || state.accountMismatch || accountUnchecked(store)) {
      return;
    }
    if (!state.capabilities.includes('applicationsChanged')) return;
    void sendBridgeCommand(store, 'applicationsChanged', {
      ids: ids.slice(0, MAX_EVENT_IDS),
    }).catch(() => undefined);
  });
  void refreshBridge(store);

  const pingInterval = window.setInterval(() => {
    if (document.visibilityState === 'visible') void refreshBridge(store);
  }, PING_INTERVAL_MS);

  let lastTheme = resolvedAppTheme();
  const themeObserver =
    typeof MutationObserver === 'function'
      ? new MutationObserver(() => {
          const theme = resolvedAppTheme();
          if (theme === lastTheme) return;
          lastTheme = theme;
          void refreshBridge(store);
        })
      : null;
  themeObserver?.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['class'],
  });

  store.teardown = () => {
    window.clearInterval(pingInterval);
    stopChangeRelay();
    themeObserver?.disconnect();
    window.removeEventListener('message', onMessage);
    window.removeEventListener(COMPANION_READY_EVENT, onReady);
    document.removeEventListener('visibilitychange', onVisibility);
    const waiting = [...store.pending.values()];
    store.pending.clear();
    for (const pending of waiting) {
      window.clearTimeout(pending.timer);
      pending.reject(new Error(COMPANION_BRIDGE_CLOSED));
    }
    store.attached = false;
    store.state = INITIAL_STATE;
    store.successfulCommands = 0;
  };
}

export function subscribeBridge(store: CompanionBridgeStore, listener: () => void): () => void {
  store.listeners.add(listener);
  if (store.listeners.size === 1) attachBridge(store);
  return () => {
    store.listeners.delete(listener);
    if (store.listeners.size === 0 && store.teardown) {
      const teardown = store.teardown;
      store.teardown = null;
      teardown();
    }
  };
}
