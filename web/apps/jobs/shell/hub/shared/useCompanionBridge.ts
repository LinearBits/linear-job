import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { useAuthOptional } from '@/platform/session/authContext';
import { isSafeHttpUrl } from '@jobs/lib/utils/url';
import {
  openJobPayload,
  type CompanionCaptureChoice,
  type CompanionJobHandoff,
  type CompanionPanelHandoff,
} from './companionCapabilities';
import { resolveCompanionEndpoints } from './companionEndpoints';
import {
  parseStatePatch,
  type CompanionBridgeState,
  type CompanionRunSnapshot,
  type CompanionTelemetry,
} from './companionBridgeState';
import {
  COMMAND_TIMEOUT_MS,
  COMPANION_ACCOUNT_UNCHECKED,
  COMPANION_BRIDGE_CLOSED,
  COMPANION_CHANNEL,
  COMPANION_NO_REPLY,
  COMPANION_OTHER_ACCOUNT,
  PAIRING_CONFIRM_TTL_MS,
  QUICK_COMMAND_TIMEOUT_MS,
  companionPairingPending,
  companionPairsWithCodes,
  getBridgeSnapshot,
  getBridgeStore,
  getServerBridgeSnapshot,
  isUnanswered,
  onCompanionApplicationsChanged,
  refreshBridge,
  sendBridgeCommand,
  setBridgeAccount,
  subscribeBridge,
  updateBridgeState,
} from './companionBridgeRuntime';

export type { CompanionBridgeState, CompanionRunSnapshot, CompanionTelemetry };
export type CompanionPairInput =
  | { token: string; deviceName?: string | undefined }
  | { pairingCode: string; deviceName?: string | undefined };

export {
  COMMAND_TIMEOUT_MS,
  COMPANION_ACCOUNT_UNCHECKED,
  COMPANION_BRIDGE_CLOSED,
  COMPANION_CHANNEL,
  COMPANION_NO_REPLY,
  COMPANION_OTHER_ACCOUNT,
  PAIRING_CONFIRM_TTL_MS,
  QUICK_COMMAND_TIMEOUT_MS,
  companionPairingPending,
  companionPairsWithCodes,
  isUnanswered,
  onCompanionApplicationsChanged,
};

const TOKEN_TO_CODE_COMPANION =
  'This Job Companion connects with a one-time code. Reload the page and connect again.';

/**
 * Same-origin message bridge between the LinearBits web app and the Linear Job
 * Companion Chrome extension (`linearbits-bridge.js`). Backed by a per-runtime
 * ref-counted store so multiple mounted consumers share one listener, one
 * MutationObserver, and one 15s polling interval.
 */
export function useCompanionBridge() {
  const runtime = useAppRuntime();
  const store = getBridgeStore(runtime);
  const subscribe = useCallback(
    (listener: () => void) => subscribeBridge(store, listener),
    [store],
  );
  const getSnapshot = useCallback(() => getBridgeSnapshot(store), [store]);
  const state = useSyncExternalStore(subscribe, getSnapshot, getServerBridgeSnapshot);
  const auth = useAuthOptional();
  const profileId = auth && !auth.isAnonymous ? auth.userId : null;
  useEffect(() => setBridgeAccount(store, profileId), [store, profileId]);

  const refresh = useCallback(() => refreshBridge(store), [store]);

  const pairBrowser = useCallback(
    async (input: CompanionPairInput) => {
      const { apiBase, appBase } = resolveCompanionEndpoints();
      const deviceName = input.deviceName ?? 'This Chrome';
      if ('token' in input && companionPairsWithCodes(runtime)) {
        throw new Error(TOKEN_TO_CODE_COMPANION);
      }
      const data = await sendBridgeCommand(
        store,
        'pair',
        'pairingCode' in input
          ? { pairingCode: input.pairingCode, apiBase, appBase, deviceName }
          : { token: input.token, apiBase, appBase, deviceName },
      );
      store.successfulCommands += 1;
      const pending = data.pendingConfirmation === true && data.paired !== true;
      store.pairingPendingSince = pending ? Date.now() : 0;
      updateBridgeState(store, (prev) => ({
        ...parseStatePatch(prev, pending ? data : { ...data, connected: true }),
        pairingPending: pending,
      }));
      return data;
    },
    [runtime, store],
  );

  const openSidePanel = useCallback(
    async (handoff?: CompanionPanelHandoff) =>
      sendBridgeCommand(store, 'openSidePanel', handoff ? { handoff } : undefined),
    [store],
  );

  const setAiApplyRunner = useCallback(
    async (enabled: boolean) => {
      const data = await sendBridgeCommand(store, 'setAiApplyRunner', { enabled });
      store.successfulCommands += 1;
      updateBridgeState(store, (prev) => parseStatePatch(prev, data));
      return data;
    },
    [store],
  );

  const setCaptureMode = useCallback(
    async (mode: CompanionCaptureChoice) => {
      const data = await sendBridgeCommand(store, 'setCaptureMode', { mode });
      store.successfulCommands += 1;
      updateBridgeState(store, (prev) => parseStatePatch(prev, data));
      return { finishInChrome: data.opened === true };
    },
    [store],
  );

  const runAiApplyNow = useCallback(async () => {
    const data = await sendBridgeCommand(store, 'runAiApplyNow');
    store.successfulCommands += 1;
    updateBridgeState(store, (prev) => parseStatePatch(prev, data));
    return data;
  }, [store]);

  const focusRunTab = useCallback(
    async (runId: string): Promise<boolean> => {
      try {
        const data = await sendBridgeCommand(store, 'focusRunTab', { runId });
        return Boolean(data.focused);
      } catch {
        return false;
      }
    },
    [store],
  );

  const getTelemetry = useCallback(
    async (refreshStatus = false): Promise<CompanionTelemetry | null> => {
      try {
        const data = await sendBridgeCommand(store, 'getTelemetry', { refresh: refreshStatus });
        store.successfulCommands += 1;
        updateBridgeState(store, (prev) => parseStatePatch(prev, data));
        const raw = data.telemetry;
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
        return raw as CompanionTelemetry;
      } catch {
        return null;
      }
    },
    [store],
  );

  const getRunSnapshot = useCallback(
    async (runId: string): Promise<CompanionRunSnapshot | null> => {
      try {
        const data = await sendBridgeCommand(store, 'getRunSnapshot', { runId });
        const raw = data.snapshot;
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
        return raw as CompanionRunSnapshot;
      } catch {
        return null;
      }
    },
    [store],
  );

  const openJob = useCallback(
    async (url: string, handoff?: CompanionJobHandoff): Promise<boolean> => {
      if (!isSafeHttpUrl(url)) return false;
      try {
        const data = await sendBridgeCommand(
          store,
          'openJob',
          openJobPayload(url, handoff, store.state.capabilities),
        );
        if (data.opened !== true) return false;
        store.successfulCommands += 1;
        return true;
      } catch (error) {
        return isUnanswered(error);
      }
    },
    [store],
  );

  const listJobTabs = useCallback(() => sendBridgeCommand(store, 'listJobTabs'), [store]);
  const scanTabJobs = useCallback(
    (tabId: number) => sendBridgeCommand(store, 'scanTabJobs', { tabId }),
    [store],
  );
  const importJobs = useCallback(
    (jobs: readonly unknown[]) => sendBridgeCommand(store, 'importJobs', { jobs }),
    [store],
  );

  return {
    state,
    refresh,
    pairBrowser,
    openSidePanel,
    setAiApplyRunner,
    setCaptureMode,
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
