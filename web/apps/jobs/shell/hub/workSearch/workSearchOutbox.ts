import type { ManualWorkSearchActivity } from './manualActivities';

export type ManualActivitiesStatus = 'loading' | 'ready' | 'error';

export interface ManualActivitiesState {
  status: ManualActivitiesStatus;
  /** Newest first: the account's log with every unsent change applied. */
  activities: ManualWorkSearchActivity[];
  /** Why the log could not be loaded (status 'error'). */
  error: string;
  /** Activities whose latest change has not reached the account yet. */
  unsynced: ReadonlySet<string>;
  /** A sentence saying what is not saved to the account and why; '' if nothing. */
  syncProblem: string;
}

export type OutboxOp =
  | { opId: string; kind: 'put'; activity: ManualWorkSearchActivity; error?: string | undefined }
  | { opId: string; kind: 'delete'; id: string; error?: string | undefined }
  | {
      opId: string;
      kind: 'import';
      /** The device key these came from; they leave it once the server has them. */
      source: string;
      activities: ManualWorkSearchActivity[];
      error?: string | undefined;
    };

export type NewOp =
  | { kind: 'put'; activity: ManualWorkSearchActivity }
  | { kind: 'delete'; id: string };

export const OUTBOX_PREFIX = 'linear-pad:jobs:work-search-outbox:';
export const IMPORT_CHUNK = 100;
export const REFRESH_EVERY_MS = 5_000;

export const EMPTY_IDS: ReadonlySet<string> = {
  size: 0,
  has: () => false,
  forEach: () => {},
  entries: () => [][Symbol.iterator](),
  keys: () => [][Symbol.iterator](),
  values: () => [][Symbol.iterator](),
  [Symbol.iterator]: () => [][Symbol.iterator](),
} as ReadonlySet<string>;

export const LOADING_STATE: ManualActivitiesState = {
  status: 'loading',
  activities: [],
  error: '',
  unsynced: EMPTY_IDS,
  syncProblem: '',
};

/** Offline, signed out or a server fault: the same request can succeed later. */
export function isTransient(status: number): boolean {
  return status === 0 || status === 401 || status === 408 || status === 429 || status >= 500;
}

export function transientMessage(status: number): string {
  if (status === 0) {
    return 'Not saved to your account yet: you seem to be offline. Your changes are kept on this device and are saved when you reconnect.';
  }
  if (status === 401) {
    return 'Not saved to your account yet: your session ended. Sign in again; your changes are kept on this device until then.';
  }
  return 'Not saved to your account yet: the server could not take your changes just now. They are kept on this device; try again in a moment.';
}

export function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export function newOpId(): string {
  return `op_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function isOp(value: unknown): value is OutboxOp {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  if (typeof v.opId !== 'string') return false;
  if (v.kind === 'put') return Boolean(v.activity && typeof v.activity === 'object');
  if (v.kind === 'delete') return typeof v.id === 'string';
  if (v.kind === 'import') return typeof v.source === 'string' && Array.isArray(v.activities);
  return false;
}

/** One flush at a time per account across this browser's tabs, where supported. */
export function withLock(name: string, run: () => Promise<void>): Promise<void> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (locks && typeof locks.request === 'function') {
    return locks.request(name, run).then(() => undefined);
  }
  return run();
}

/** Drops a failed change that a newer change to the same activity replaces. */
export function supersede(op: OutboxOp, id: string): OutboxOp[] {
  if (!op.error) return [op];
  if (op.kind === 'put') return op.activity.id === id ? [] : [op];
  if (op.kind === 'delete') return op.id === id ? [] : [op];
  const rest = op.activities.filter((a) => a.id !== id);
  return rest.length ? [{ ...op, activities: rest }] : [];
}
