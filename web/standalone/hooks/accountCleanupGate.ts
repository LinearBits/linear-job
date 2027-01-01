import {
  eachStorageKey,
  safeLocal,
  safeLocalStorage,
  safeSessionStorage,
} from '@/lib/persistence/safeStorage';
import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';
import { announceAccountStateCleared } from '@/lib/session/accountStateCleared';

type CleanupFn = (accountId?: string | null, deferred?: boolean, keepUnsent?: boolean) => void;
type PrepareCleanupFn = () => boolean | void | Promise<boolean | void>;

interface CleanupGateState {
  cleanup: CleanupFn | null;
  prepareCleanup: PrepareCleanupFn | null;
  keepUnsentSyncWrites: boolean;
}

const CLEANUP_GATE_TOKEN = createRuntimeToken<CleanupGateState>('standalone/accountCleanupGate');
const PENDING_ACCOUNT_CLEANUP_KEY = 'linear-pad:pending-account-cleanup';

const ACCOUNT_LOCAL_KEYS: readonly string[] = [
  'linearbits:jobs:studio:v1',
  'linear-pad:jobs:hub-active-resume',
  'linear-pad:jobs:hub-saved-searches',
  'linear-pad:jobs:hub-work-search-state',
  'jobs.resume.parseNoticeDismissed.v1',
  'jobs.activeRole',
  'linear-pad:app-tabs',
  'linear-pad:command-palette-recents',
];

const ACCOUNT_LOCAL_PREFIXES: readonly string[] = [
  'jobs.mail.draft.',
  'linear-pad:jobs:employer-candidate-views:',
  'linear-pad:jobs:private-tracker-v1:',
  'linear-pad:resume-studio-state:',
];

const ACCOUNT_RESUME_RECORD_PREFIXES: readonly string[] = [
  'jobs.resume.draft.v1.',
  'jobs.resume.history.v1.',
  'jobs.resume.target.v1.',
  'jobs.resume.skillprep.practised.v1.',
  'jobs.resume.tokenSavings.v1.',
  'jobs.resume.view.v1.',
  'jobs.resume.pageTarget.v1.',
];

const ACCOUNT_SESSION_KEYS: readonly string[] = ['linear-pad:app-tabs'];

const ACCOUNT_SESSION_PREFIXES: readonly string[] = [
  'linear-job:notification-cursors:',
  'linear-pad:jobs:employer-job-draft:',
  'linear-pad:jobs:employer-settings-draft:',
  'linear_notes_draft_',
];

function cleanupState(runtime: AppRuntime = currentAppRuntime()): CleanupGateState {
  return runtime.get(CLEANUP_GATE_TOKEN, () => ({
    cleanup: null,
    prepareCleanup: null,
    keepUnsentSyncWrites: false,
  }));
}

function isAccountLocal(key: string): boolean {
  if (ACCOUNT_LOCAL_KEYS.includes(key)) return true;
  if (ACCOUNT_LOCAL_PREFIXES.some((prefix) => key.startsWith(prefix))) return true;
  return ACCOUNT_RESUME_RECORD_PREFIXES.some(
    (prefix) => key.startsWith(prefix) && !key.startsWith(`${prefix}local-`),
  );
}

function isAccountSession(key: string): boolean {
  return (
    ACCOUNT_SESSION_KEYS.includes(key) ||
    ACCOUNT_SESSION_PREFIXES.some((prefix) => key.startsWith(prefix))
  );
}

function announceRemoved(key: string, storageArea: Storage | null): void {
  if (typeof window === 'undefined' || typeof StorageEvent !== 'function') return;
  window.dispatchEvent(
    new StorageEvent('storage', { key, oldValue: null, newValue: null, storageArea }),
  );
}

export function clearAccountOnlyBrowserState(
  _accountId?: string | null,
  _keepUnsent?: boolean,
): void {
  eachStorageKey(
    '',
    (key, storage) => {
      if (!isAccountLocal(key)) return;
      try {
        storage.removeItem(key);
        announceRemoved(key, null);
      } catch {
        // Continue clearing remaining keys.
      }
    },
    safeLocalStorage(),
  );
  eachStorageKey(
    '',
    (key, storage) => {
      if (!isAccountSession(key)) return;
      try {
        storage.removeItem(key);
        announceRemoved(key, storage);
      } catch {
        // Continue clearing remaining session keys.
      }
    },
    safeSessionStorage(),
  );
}

export function registerAccountCleanup(
  fn: CleanupFn,
  prepare?: PrepareCleanupFn,
  runtime: AppRuntime = currentAppRuntime(),
): () => void {
  const st = cleanupState(runtime);
  st.cleanup = fn;
  st.prepareCleanup = prepare ?? null;
  return () => {
    if (st.cleanup === fn) st.cleanup = null;
    if (st.prepareCleanup === (prepare ?? null)) st.prepareCleanup = null;
  };
}

export async function prepareAccountCleanup(
  runtime: AppRuntime = currentAppRuntime(),
): Promise<boolean> {
  return (await cleanupState(runtime).prepareCleanup?.()) !== false;
}

export function requestAccountCleanup(
  options?: {
    keepUnsentSyncWrites?: boolean;
    accountId?: string | null;
    deferred?: boolean;
  },
  runtime: AppRuntime = currentAppRuntime(),
): void {
  const keepUnsent = options?.keepUnsentSyncWrites === true;
  const st = cleanupState(runtime);
  st.keepUnsentSyncWrites = keepUnsent;
  try {
    if (st.cleanup) {
      st.cleanup(options?.accountId, options?.deferred === true, keepUnsent);
      return;
    }
    clearAccountOnlyBrowserState(options?.accountId, keepUnsent);
  } finally {
    st.keepUnsentSyncWrites = false;
    announceAccountStateCleared();
  }
  if (options?.deferred === true) {
    safeLocal.setItem(PENDING_ACCOUNT_CLEANUP_KEY, '1');
  }
}

export function consumePendingAccountCleanup(): boolean {
  const pending = safeLocal.getItem(PENDING_ACCOUNT_CLEANUP_KEY) === '1';
  if (pending) safeLocal.removeItem(PENDING_ACCOUNT_CLEANUP_KEY);
  return pending;
}

export function resetAccountCleanupGateForTests(runtime: AppRuntime = currentAppRuntime()): void {
  const st = cleanupState(runtime);
  st.cleanup = null;
  st.prepareCleanup = null;
  st.keepUnsentSyncWrites = false;
  safeLocal.removeItem(PENDING_ACCOUNT_CLEANUP_KEY);
}
