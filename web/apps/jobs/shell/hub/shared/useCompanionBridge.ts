import { useCallback, useSyncExternalStore } from 'react';
import { isSafeHttpUrl } from '@jobs/lib/utils/url';
import {
  resolvedAppTheme,
  type CompanionJobHandoff,
  type CompanionWeekStats,
} from './companionCapabilities';
import { belongsToWorkspace, resolveCompanionEndpoints } from './companionEndpoints';

export const COMPANION_CHANNEL = 'linear-job-companion';
const COMPANION_READY_EVENT = 'linear-job-companion:ready';
const SOURCE_WEB = 'linearbits-web';
const SOURCE_EXT = 'linearbits-extension';
const REQUEST_TIMEOUT_MS = 3500;
const PING_INTERVAL_MS = 15000;
/**
 * A command's error when the extension sent no answer in time. Unlike a refusal,
 * the extension may still be acting on the command (pairing checks the key with
 * the API before it saves it).
 */
export const COMPANION_NO_REPLY = 'Companion extension did not respond';

const COMPANION_STAT_KEYS = [
  'weekApplied',
  'weeklyGoal',
  'appliedToday',
  'streak',
  'followUpsDue',
  'snippets',
  'outbox',
] as const satisfies readonly (keyof CompanionWeekStats)[];
const MAX_CAPABILITIES = 32;

interface CompanionTelemetryEvent {
  runId: string;
  title?: string;
  company?: string;
  step: string;
  detail: string;
  url?: string;
  at: string;
}

interface CompanionTelemetryActive {
  runId: string;
  title: string;
  company: string;
  step: string;
  stepKind?: string;
  pages?: number;
  filledCount?: number;
  url?: string;
  startedAt?: string;
}

export interface CompanionTelemetry {
  active: CompanionTelemetryActive | null;
  last: Record<string, unknown> | null;
  recentEvents: CompanionTelemetryEvent[];
  status: Record<string, unknown> | null;
  enabled: boolean;
  permission?: boolean;
  error?: string | null;
}

interface CompanionSnapshotField {
  key: string;
  label: string;
  type: string;
  kind: string;
  required: boolean;
  empty: boolean;
  filled: boolean;
  options?: string[];
}

export interface CompanionRunSnapshot {
  url: string;
  title: string;
  step: string;
  fields: CompanionSnapshotField[];
}

export interface CompanionBridgeState {
  bridgeId?: string | undefined;
  installed: boolean;
  version: string | null;
  connected: boolean;
  apiBase: string | null;
  appBase: string | null;
  aiApplyEnabled: boolean;
  aiApplyEntitled?: boolean;
  aiApplyBusy: boolean;
  aiApplyPermission: boolean | null;
  aiApplyQueued: number;
  aiApplyNeedsUser: number;
  aiApplyActiveStep: string | null;
  aiApplyPausedUntil: number;
  /** Why the runner is paused ('scope': this Chrome's key lacks AI Apply permission). */
  aiApplyPauseReason: string | null;
  aiApplyError: string | null;
  activeRunTitle: string | null;
  applyInboxAddress: string | null;
  capabilities: string[];
  companion: CompanionWeekStats | null;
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

const INITIAL_STATE: CompanionBridgeState = {
  installed: false,
  version: null,
  connected: false,
  apiBase: null,
  appBase: null,
  aiApplyEnabled: false,
  aiApplyBusy: false,
  aiApplyPermission: null,
  aiApplyQueued: 0,
  aiApplyNeedsUser: 0,
  aiApplyActiveStep: null,
  aiApplyPausedUntil: 0,
  aiApplyPauseReason: null,
  aiApplyError: null,
  activeRunTitle: null,
  applyInboxAddress: null,
  capabilities: [],
  companion: null,
};

function parseCapabilities(raw: unknown, prev: string[]): string[] {
  if (!Array.isArray(raw)) return prev;
  const next = [
    ...new Set(
      raw.filter(
        (cap): cap is string => typeof cap === 'string' && cap.length > 0 && cap.length <= 64,
      ),
    ),
  ].slice(0, MAX_CAPABILITIES);
  return next.length === prev.length && next.every((cap, i) => cap === prev[i]) ? prev : next;
}

function toCount(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.floor(value))
    : fallback;
}

function parseCompanionStats(
  raw: unknown,
  prev: CompanionWeekStats | null,
): CompanionWeekStats | null {
  if (raw === null) return null;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return prev;
  const source = raw as Record<string, unknown>;
  const next = {} as CompanionWeekStats;
  for (const key of COMPANION_STAT_KEYS) next[key] = toCount(source[key], prev?.[key] ?? 0);
  return next;
}

function parseStatePatch(
  prev: CompanionBridgeState,
  data?: Record<string, unknown> | null,
): CompanionBridgeState {
  if (!data || typeof data !== 'object') return prev;
  const bridgeId = typeof data.bridgeId === 'string' ? data.bridgeId : undefined;
  if (prev.bridgeId && belongsToWorkspace(prev.appBase) && bridgeId !== prev.bridgeId) return prev;
  const appBase = typeof data.appBase === 'string' ? data.appBase : prev.appBase;
  if (!belongsToWorkspace(appBase)) {
    return {
      ...INITIAL_STATE,
      bridgeId,
      installed: true,
      version: typeof data.version === 'string' ? data.version : prev.version,
      apiBase: typeof data.apiBase === 'string' ? data.apiBase : prev.apiBase,
      appBase,
      aiApplyError: 'Companion is paired with another workspace. Connect it here first.',
    };
  }
  if (!belongsToWorkspace(prev.appBase)) prev = INITIAL_STATE;
  const nestedAi =
    data.aiApply && typeof data.aiApply === 'object'
      ? (data.aiApply as Record<string, unknown>)
      : null;
  const nestedStatus =
    nestedAi?.status && typeof nestedAi.status === 'object'
      ? (nestedAi.status as Record<string, unknown>)
      : null;
  const activeRunObj =
    nestedAi?.active && typeof nestedAi.active === 'object'
      ? (nestedAi.active as Record<string, unknown>)
      : null;
  const nextAiEnabled =
    typeof data.aiApplyEnabled === 'boolean'
      ? data.aiApplyEnabled
      : typeof nestedAi?.enabled === 'boolean'
        ? nestedAi.enabled
        : prev.aiApplyEnabled;
  const nextAiEntitled =
    typeof data.aiApplyEntitled === 'boolean'
      ? data.aiApplyEntitled
      : typeof nestedStatus?.entitled === 'boolean'
        ? nestedStatus.entitled
        : prev.aiApplyEntitled;
  const nextAiBusy =
    typeof data.aiApplyBusy === 'boolean'
      ? data.aiApplyBusy
      : nestedAi && 'active' in nestedAi
        ? Boolean(nestedAi.active)
        : prev.aiApplyBusy;
  const nextActiveRunTitle =
    typeof data.activeRunTitle === 'string'
      ? data.activeRunTitle
      : data.activeRunTitle === null
        ? null
        : typeof activeRunObj?.title === 'string'
          ? activeRunObj.title
          : nestedAi && nestedAi.active === null
            ? null
            : prev.activeRunTitle;
  const nextPermission =
    typeof data.aiApplyPermission === 'boolean'
      ? data.aiApplyPermission
      : typeof nestedAi?.permission === 'boolean'
        ? nestedAi.permission
        : prev.aiApplyPermission;
  const nextQueued =
    typeof data.aiApplyQueued === 'number'
      ? Math.max(0, data.aiApplyQueued)
      : typeof nestedStatus?.queued === 'number'
        ? Math.max(0, nestedStatus.queued)
        : prev.aiApplyQueued;
  const nextNeedsUser =
    typeof data.aiApplyNeedsUser === 'number'
      ? Math.max(0, data.aiApplyNeedsUser)
      : typeof nestedStatus?.needsUser === 'number'
        ? Math.max(0, nestedStatus.needsUser)
        : prev.aiApplyNeedsUser;
  const nextActiveStep =
    typeof data.aiApplyActiveStep === 'string'
      ? data.aiApplyActiveStep
      : data.aiApplyActiveStep === null
        ? null
        : typeof activeRunObj?.step === 'string'
          ? activeRunObj.step
          : nestedAi && nestedAi.active === null
            ? null
            : prev.aiApplyActiveStep;
  const nextPausedUntil =
    typeof nestedAi?.pausedUntil === 'number'
      ? Math.max(0, nestedAi.pausedUntil)
      : prev.aiApplyPausedUntil;
  const rawPause = nestedAi?.pauseReason;
  const nextPauseReason = typeof rawPause === 'string' ? rawPause || null : prev.aiApplyPauseReason;
  const nextAiError =
    typeof nestedAi?.error === 'string'
      ? nestedAi.error || null
      : nestedAi && 'error' in nestedAi
        ? null
        : prev.aiApplyError;
  return {
    bridgeId: bridgeId ?? (typeof data.appBase === 'string' ? undefined : prev.bridgeId),
    installed: true,
    version: typeof data.version === 'string' && data.version ? data.version : prev.version,
    connected: typeof data.connected === 'boolean' ? data.connected : prev.connected,
    apiBase: typeof data.apiBase === 'string' ? data.apiBase : prev.apiBase,
    appBase: typeof data.appBase === 'string' ? data.appBase : prev.appBase,
    aiApplyEnabled: nextAiEnabled,
    ...(nextAiEntitled !== undefined ? { aiApplyEntitled: nextAiEntitled } : {}),
    aiApplyBusy: nextAiBusy,
    aiApplyPermission: nextPermission,
    aiApplyQueued: nextQueued,
    aiApplyNeedsUser: nextNeedsUser,
    aiApplyActiveStep: nextActiveStep,
    aiApplyPausedUntil: nextPausedUntil,
    aiApplyPauseReason: nextPauseReason,
    aiApplyError: nextAiError,
    activeRunTitle: nextActiveRunTitle,
    applyInboxAddress:
      typeof data.applyInboxAddress === 'string' ? data.applyInboxAddress : prev.applyInboxAddress,
    capabilities: parseCapabilities(data.capabilities, prev.capabilities ?? []),
    companion: parseCompanionStats(data.companion, prev.companion ?? null),
  };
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
    const timer = window.setTimeout(() => {
      bridgePending.delete(requestId);
      reject(new Error(COMPANION_NO_REPLY));
    }, REQUEST_TIMEOUT_MS);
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
    for (const [, pending] of bridgePending) {
      window.clearTimeout(pending.timer);
    }
    bridgePending.clear();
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
        // No reply in time: the extension may still be opening the tab, so a
        // fallback window.open would leave two tabs. Only a refusal falls back.
        return error instanceof Error && error.message === COMPANION_NO_REPLY;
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
