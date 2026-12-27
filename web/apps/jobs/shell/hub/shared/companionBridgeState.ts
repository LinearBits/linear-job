import type { CompanionCaptureMode, CompanionWeekStats } from './companionCapabilities';
import { belongsToWorkspace } from './companionEndpoints';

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
  /** How Companion handles a job the member opens; null until a build that has the choice says. */
  captureMode: CompanionCaptureMode | null;
  /** This Chrome's connection (extension token) id, to mark it in the device list. */
  connectionId: string | null;
  /** The Companion's key stopped working (revoked or expired): pair this Chrome again. */
  needsReconnect: boolean;
  /** Which Linear Jobs account the Companion is paired with (see `accountFingerprint.ts`). */
  accountFingerprint: string | null;
  /** The Companion is paired with a different Linear Jobs account than the one signed in here. */
  accountMismatch: boolean;
  /** A pairing waits for the member to confirm it in the Companion's own window. */
  pairingPending: boolean;
  /** This Companion says itself whether a pairing waits; an older one never does. */
  pairingReported?: boolean;
}

export const INITIAL_STATE: CompanionBridgeState = {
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
  captureMode: null,
  connectionId: null,
  needsReconnect: false,
  accountFingerprint: null,
  accountMismatch: false,
  pairingPending: false,
};

const FINGERPRINT_PATTERN = /^[0-9a-f]{32}$/;

function parseConnectionId(raw: unknown, prev: string | null): string | null {
  if (raw === null) return null;
  return typeof raw === 'string' && raw.length > 0 && raw.length <= 80 ? raw : prev;
}

function parseFingerprint(raw: unknown, prev: string | null): string | null {
  if (raw === null) return null;
  return typeof raw === 'string' && FINGERPRINT_PATTERN.test(raw) ? raw : prev;
}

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

function parseCaptureMode(
  raw: unknown,
  prev: CompanionCaptureMode | null,
): CompanionCaptureMode | null {
  return raw === 'manual' || raw === 'ask' || raw === 'automatic' ? raw : prev;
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

export function parseStatePatch(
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
      capabilities: parseCapabilities(data.capabilities, []),
      ...(typeof data.pairingPending === 'boolean'
        ? { pairingPending: data.pairingPending, pairingReported: true }
        : {}),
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
  const pairing =
    typeof data.pairingPending === 'boolean'
      ? { pairingPending: data.pairingPending, pairingReported: true }
      : {
          pairingPending: prev.pairingPending ?? false,
          ...(prev.pairingReported ? { pairingReported: true } : {}),
        };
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
    captureMode: parseCaptureMode(data.captureMode, prev.captureMode ?? null),
    connectionId: parseConnectionId(data.connectionId, prev.connectionId ?? null),
    needsReconnect:
      typeof data.needsReconnect === 'boolean'
        ? data.needsReconnect
        : nestedAi?.needsReconnect === true || (prev.needsReconnect ?? false),
    accountFingerprint: parseFingerprint(data.accountFingerprint, prev.accountFingerprint ?? null),
    accountMismatch: prev.accountMismatch ?? false,
    ...pairing,
  };
}

/**
 * Marks a Companion paired with another account than `webFingerprint` (the
 * signed-in profile's), and ends a pairing that waited for confirmation once an
 * older Companion reports this account. Unknown on either side is no mismatch.
 */
export function withAccountCheck(
  state: CompanionBridgeState,
  webFingerprint: string | null,
): CompanionBridgeState {
  const accountMismatch = Boolean(
    state.connected &&
    webFingerprint &&
    state.accountFingerprint &&
    state.accountFingerprint !== webFingerprint,
  );
  const confirmed = Boolean(
    state.pairingPending &&
    !state.pairingReported &&
    state.connected &&
    webFingerprint &&
    state.accountFingerprint === webFingerprint,
  );
  if (accountMismatch === state.accountMismatch && !confirmed) return state;
  return { ...state, accountMismatch, ...(confirmed ? { pairingPending: false } : {}) };
}

/** Dotted versions, number by number: 0.10.0 is newer than 0.9.0. */
export function versionAtLeast(version: string, minimum: string): boolean {
  const parts = (value: string) => value.split('.').map((part) => Number.parseInt(part, 10) || 0);
  const have = parts(version);
  const want = parts(minimum);
  for (let i = 0; i < want.length; i += 1) {
    if ((have[i] ?? 0) !== want[i]) return (have[i] ?? 0) > (want[i] ?? 0);
  }
  return true;
}

export const MAX_EVENT_IDS = 100;

/** The application ids an extension event names, checked and without repeats. */
export function eventIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const ids = raw.filter(
    (id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 80,
  );
  return [...new Set(ids)].slice(0, MAX_EVENT_IDS);
}
