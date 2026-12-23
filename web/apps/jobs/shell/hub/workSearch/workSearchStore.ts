import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { onAccountStateCleared } from '@/lib/session/accountStateCleared';
import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import {
  GUEST_OWNER,
  adoptGuestActivities,
  deleteManualActivity,
  manualActivitiesKey,
  newManualActivityId,
  onManualActivitiesChange,
  readManualActivities,
  readStoredActivities,
  removeStoredActivities,
  restoreManualActivity,
  saveManualActivity,
  sortActivities,
  type ManualActivityOwner,
  type ManualWorkSearchActivity,
} from './manualActivities';
import {
  deleteWorkSearchActivity,
  importWorkSearchActivities,
  listWorkSearchActivities,
  putWorkSearchActivity,
  type WorkSearchImport,
  type WorkSearchResult,
} from './workSearchApi';
import {
  EMPTY_IDS,
  IMPORT_CHUNK,
  LOADING_STATE,
  OUTBOX_PREFIX,
  REFRESH_EVERY_MS,
  chunk,
  isOp,
  isTransient,
  newOpId,
  supersede,
  transientMessage,
  withLock,
  type ManualActivitiesState,
  type ManualActivitiesStatus,
  type NewOp,
  type OutboxOp,
} from './workSearchOutbox';

export type { ManualActivitiesState };

/**
 * Where the Work search page reads and writes the activities people log by
 * hand. These are records filed for unemployment claims, so a signed-in
 * member's live on the server and nothing typed is lost on the way:
 *
 * - Every change is applied on screen at once and queued in a per-account
 *   outbox kept on the device, then sent. A change the server has not taken
 *   yet (offline, signed out, server down) stays on screen marked "not saved
 *   yet", survives a reload, and is sent again on reconnect, on the next
 *   visit, or on Retry. Activities carry the id the browser gave them, so a
 *   resend never duplicates one.
 * - What this account logged on this device before (its device key, and a
 *   guest's log it signs in after) is uploaded once, then removed from the
 *   device only after the server has it.
 *
 * Guests keep their log in this browser (manualActivities.ts).
 */

class AccountLog {
  private server: ManualWorkSearchActivity[] = [];
  private loaded = false;
  private status: ManualActivitiesStatus = 'loading';
  private error = '';
  private transientProblem = '';
  private memoryOutbox: OutboxOp[] = [];
  private storageOk = true;
  /** Bumped by every write the server confirms, so an older read is not applied over it. */
  private epoch = 0;
  private loading: Promise<void> | null = null;
  private refreshing: Promise<void> | null = null;
  private lastRefresh = 0;
  private flushing: Promise<void> | null = null;
  private flushAgain = false;
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  /** The account left this tab: its requests would carry the next session's cookie. */
  private closed = false;
  private readonly listeners = new Set<() => void>();
  private snapshot: ManualActivitiesState = LOADING_STATE;

  constructor(readonly owner: ManualActivityOwner) {
    this.memoryOutbox = this.readStoredOutbox() ?? [];
    this.snapshot = this.compute();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): ManualActivitiesState => this.snapshot;

  emit(): void {
    this.snapshot = this.compute();
    for (const listener of this.listeners) listener();
  }

  private outboxKey(): string {
    return `${OUTBOX_PREFIX}${this.owner}`;
  }

  private readStoredOutbox(): OutboxOp[] | null {
    if (!this.storageOk) return null;
    try {
      const raw = localStorage.getItem(this.outboxKey());
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter(isOp) : [];
    } catch {
      return null;
    }
  }

  /**
   * The outbox as it stands now. Another tab may have changed it, so the
   * device copy wins; memory carries on alone when storage is unavailable.
   */
  private outbox(): OutboxOp[] {
    const stored = this.readStoredOutbox();
    if (stored) this.memoryOutbox = stored;
    return this.memoryOutbox;
  }

  private mutateOutbox(change: (ops: OutboxOp[]) => OutboxOp[]): void {
    const next = change(this.outbox());
    this.memoryOutbox = next;
    if (!this.storageOk) return;
    try {
      if (next.length) localStorage.setItem(this.outboxKey(), JSON.stringify(next));
      else localStorage.removeItem(this.outboxKey());
    } catch {
      // Storage is full or blocked: the changes are still sent from memory.
      this.storageOk = false;
    }
  }

  private compute(): ManualActivitiesState {
    const ops = this.memoryOutbox;
    const view = new Map(this.server.map((a) => [a.id, a]));
    const unsynced = new Set<string>();
    for (const op of ops) {
      if (op.kind === 'put') {
        view.set(op.activity.id, op.activity);
        unsynced.add(op.activity.id);
      } else if (op.kind === 'delete') {
        view.delete(op.id);
        unsynced.delete(op.id);
      } else {
        for (const activity of op.activities) {
          if (view.has(activity.id)) continue;
          view.set(activity.id, activity);
          unsynced.add(activity.id);
        }
      }
    }
    const failed = ops.filter((op) => op.error);
    let syncProblem = '';
    if (failed.length) {
      const count = failed.reduce(
        (sum, op) => sum + (op.kind === 'import' ? op.activities.length : 1),
        0,
      );
      syncProblem = `${count === 1 ? 'One change was' : `${count} changes were`} not saved to your account. ${failed[0]!.error}`;
    } else if (this.transientProblem && ops.length) {
      syncProblem = this.transientProblem;
    }
    return {
      status: this.status,
      activities: sortActivities([...view.values()]),
      error: this.error,
      unsynced: unsynced.size ? unsynced : EMPTY_IDS,
      syncProblem,
    };
  }

  /** Queues an upload of a device key's entries the outbox does not hold yet. */
  private queueImports(source: string, list: ManualWorkSearchActivity[]): void {
    if (!list.length) return;
    this.mutateOutbox((ops) => {
      const queued = new Set(
        ops.flatMap((op) =>
          op.kind === 'import' && op.source === source ? op.activities.map((a) => a.id) : [],
        ),
      );
      const fresh = list.filter((a) => !queued.has(a.id));
      return [
        ...ops,
        ...chunk(fresh, IMPORT_CHUNK).map((activities): OutboxOp => ({
          opId: newOpId(),
          kind: 'import',
          source,
          activities,
        })),
      ];
    });
  }

  /** What this account logged on this device before its log lived on the server. */
  private queueDeviceUploads(): void {
    adoptGuestActivities(this.owner);
    const deviceKey = manualActivitiesKey(this.owner);
    this.queueImports(deviceKey, readStoredActivities(deviceKey));
  }

  ensureFresh(): void {
    if (!this.loaded && !this.loading) {
      void this.load();
      return;
    }
    if (this.loaded && Date.now() - this.lastRefresh > REFRESH_EVERY_MS) {
      void this.flush().then(() => this.refresh());
    }
  }

  load(): Promise<void> {
    if (this.loading) return this.loading;
    this.loading = (async () => {
      this.queueDeviceUploads();
      this.emit();
      await this.flush();
      await this.refresh();
    })().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  /** Stops sending and reading for this account; its outbox stays on the device for its next sign-in. */
  close(): void {
    this.closed = true;
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = null;
  }

  private refresh(): Promise<void> {
    if (this.closed) return Promise.resolve();
    if (this.refreshing) return this.refreshing;
    this.refreshing = (async () => {
      for (;;) {
        const epoch = this.epoch;
        const res = await listWorkSearchActivities();
        if (this.closed) return;
        this.lastRefresh = Date.now();
        if (res.ok) {
          // A write landed while this read was out: its result is newer.
          if (epoch !== this.epoch) continue;
          this.server = res.data;
          this.loaded = true;
          this.status = 'ready';
          this.error = '';
        } else if (!this.loaded) {
          this.status = 'error';
          this.error = res.error;
        }
        break;
      }
      this.emit();
    })().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  /** Re-reads after another tab sent or queued changes. */
  onOutboxChangedElsewhere(): void {
    this.outbox();
    this.emit();
    if (!this.loaded || typeof window === 'undefined') return;
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null;
      void this.refresh();
    }, 400);
  }

  hasQueuedChanges(): boolean {
    return this.outbox().some((op) => !op.error);
  }

  flush(): Promise<void> {
    if (this.closed) return Promise.resolve();
    if (this.flushing) {
      this.flushAgain = true;
      return this.flushing;
    }
    this.flushing = withLock(`linear-pad:work-search-sync:${this.owner}`, () => this.drain())
      .catch(() => {
        // A failed send is recorded on its change; nothing else can throw here.
      })
      .finally(() => {
        this.flushing = null;
        if (this.flushAgain) {
          this.flushAgain = false;
          if (this.hasQueuedChanges()) void this.flush();
        }
      });
    return this.flushing;
  }

  private send(op: OutboxOp): Promise<WorkSearchResult<unknown>> {
    if (op.kind === 'put') return putWorkSearchActivity(op.activity);
    if (op.kind === 'delete') return deleteWorkSearchActivity(op.id);
    return importWorkSearchActivities(op.activities);
  }

  private async drain(): Promise<void> {
    for (;;) {
      if (this.closed) return;
      const op = this.outbox().find((candidate) => !candidate.error);
      if (!op) {
        this.transientProblem = '';
        break;
      }
      const res = await this.send(op);
      if (res.ok) {
        this.transientProblem = '';
        this.applySent(op, res.data);
      } else if (isTransient(res.status)) {
        this.transientProblem = transientMessage(res.status);
        this.emit();
        return;
      } else {
        // The server refused this change as it stands (a rule, a full record):
        // it stays on the device with the reason, and the rest carry on.
        this.mutateOutbox((ops) =>
          ops.map((o) => (o.opId === op.opId ? { ...o, error: res.error } : o)),
        );
      }
      this.emit();
    }
    this.emit();
  }

  private applySent(op: OutboxOp, data: unknown): void {
    this.epoch += 1;
    if (op.kind === 'put') {
      const saved = data as ManualWorkSearchActivity;
      this.server = [...this.server.filter((a) => a.id !== saved.id), saved];
      this.mutateOutbox((ops) => ops.filter((o) => o.opId !== op.opId));
      return;
    }
    if (op.kind === 'delete') {
      this.server = this.server.filter((a) => a.id !== op.id);
      this.mutateOutbox((ops) => ops.filter((o) => o.opId !== op.opId));
      return;
    }
    const result = data as WorkSearchImport;
    this.server = result.activities;
    this.loaded = true;
    this.status = 'ready';
    this.error = '';
    const rejected = new Map(result.rejected.map((r) => [r.id, r.error]));
    // They are on the account now, or kept below with the reason they are not.
    removeStoredActivities(op.source, new Set(op.activities.map((a) => a.id)));
    this.mutateOutbox((ops) =>
      ops.flatMap((o): OutboxOp[] => {
        if (o.opId !== op.opId) return [o];
        const left = op.activities.filter((a) => rejected.has(a.id));
        return left.length
          ? [{ ...op, activities: left, error: rejected.get(left[0]!.id) ?? '' }]
          : [];
      }),
    );
  }

  private enqueue(op: NewOp): void {
    const id = op.kind === 'put' ? op.activity.id : op.id;
    this.mutateOutbox((ops) => [
      ...ops.flatMap((o) => supersede(o, id)),
      { ...op, opId: newOpId() },
    ]);
    this.emit();
    void this.flush();
  }

  save(
    input: Omit<ManualWorkSearchActivity, 'id' | 'createdAt'> & { id?: string },
  ): ManualWorkSearchActivity {
    const now = new Date().toISOString();
    const existing = input.id ? this.snapshot.activities.find((a) => a.id === input.id) : undefined;
    const activity: ManualWorkSearchActivity = {
      ...input,
      id: input.id || newManualActivityId(),
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };
    this.enqueue({ kind: 'put', activity });
    return activity;
  }

  remove(id: string): ManualWorkSearchActivity | null {
    const removed = this.snapshot.activities.find((a) => a.id === id) ?? null;
    if (removed) this.enqueue({ kind: 'delete', id });
    return removed;
  }

  /** Undo: the activity comes back with the time it was first logged. */
  restore(activity: ManualWorkSearchActivity): void {
    this.enqueue({ kind: 'put', activity: { ...activity, updatedAt: new Date().toISOString() } });
  }

  retry(): void {
    this.transientProblem = '';
    this.mutateOutbox((ops) => ops.map((op): OutboxOp => ({ ...op, error: undefined })));
    this.emit();
    if (!this.loaded) {
      this.status = 'loading';
      this.error = '';
      this.emit();
      void this.load();
      return;
    }
    void this.flush().then(() => this.refresh());
  }
}

class GuestLog {
  private readonly listeners = new Set<() => void>();
  private snapshot: ManualActivitiesState = this.compute();
  private stopWatching: (() => void) | null = null;

  private compute(): ManualActivitiesState {
    return { ...LOADING_STATE, status: 'ready', activities: readManualActivities(GUEST_OWNER) };
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    if (!this.stopWatching) {
      this.stopWatching = onManualActivitiesChange(() => {
        this.snapshot = this.compute();
        for (const l of this.listeners) l();
      });
      this.snapshot = this.compute();
    }
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size && this.stopWatching) {
        this.stopWatching();
        this.stopWatching = null;
      }
    };
  };

  getSnapshot = (): ManualActivitiesState => this.snapshot;
}

interface WorkSearchStoreContainer {
  accountLogs: Map<ManualActivityOwner, AccountLog>;
  guestLog: GuestLog | null;
  listening: boolean;
  stopListening: (() => void) | null;
  stopCleared: (() => void) | null;
}

const WORK_SEARCH_STORE_TOKEN =
  createRuntimeToken<WorkSearchStoreContainer>('jobs/work-search-store');
function clearAccountLogs(c: WorkSearchStoreContainer): void {
  for (const log of c.accountLogs.values()) log.close();
  c.accountLogs.clear();
}
function getContainer(runtime: AppRuntime): WorkSearchStoreContainer {
  return runtime.get(WORK_SEARCH_STORE_TOKEN, (rt) => {
    const c: WorkSearchStoreContainer = {
      accountLogs: new Map(),
      guestLog: null,
      listening: false,
      stopListening: null,
      stopCleared: null,
    };
    const onCleared = () => clearAccountLogs(c);
    if (typeof window !== 'undefined') {
      window.addEventListener('linear:account-state-cleared', onCleared);
      c.stopCleared = () => window.removeEventListener('linear:account-state-cleared', onCleared);
    } else onAccountStateCleared(onCleared);
    rt.onAccountReset(() => {
      clearAccountLogs(c);
      c.guestLog = null;
    });
    return c;
  });
}
function listenForDeviceEvents(c: WorkSearchStoreContainer): void {
  if (c.listening || typeof window === 'undefined') return;
  c.listening = true;
  const onStorage = (e: StorageEvent) => {
    if (e.key?.startsWith(OUTBOX_PREFIX))
      c.accountLogs.get(e.key.slice(OUTBOX_PREFIX.length))?.onOutboxChangedElsewhere();
  };
  const onOnline = () => {
    for (const log of c.accountLogs.values()) if (log.hasQueuedChanges()) void log.flush();
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener('online', onOnline);
  c.stopListening = () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('online', onOnline);
    c.listening = false;
  };
}
function accountLog(runtime: AppRuntime, owner: ManualActivityOwner): AccountLog {
  const c = getContainer(runtime);
  listenForDeviceEvents(c);
  let log = c.accountLogs.get(owner);
  if (!log) c.accountLogs.set(owner, (log = new AccountLog(owner)));
  return log;
}
function sourceFor(runtime: AppRuntime, owner: ManualActivityOwner | null) {
  if (owner === null) return null;
  if (owner === GUEST_OWNER) return (getContainer(runtime).guestLog ??= new GuestLog());
  return accountLog(runtime, owner);
}

const noSubscription = () => () => {};
const loadingSnapshot = () => LOADING_STATE;

/**
 * The owner's manual activities: a signed-in account's from the server (with
 * its unsent changes), a guest's from this browser, nothing while the session
 * is still being checked (owner null).
 */
export function useManualActivities(
  owner: ManualActivityOwner | null,
): ManualActivitiesState & { retry: () => void } {
  const runtime = useAppRuntime();
  const source = sourceFor(runtime, owner);
  const state = useSyncExternalStore(
    source ? source.subscribe : noSubscription,
    source ? source.getSnapshot : loadingSnapshot,
    source ? source.getSnapshot : loadingSnapshot,
  );
  useEffect(() => {
    if (source instanceof AccountLog) source.ensureFresh();
  }, [source]);
  const retry = useCallback(() => {
    if (source instanceof AccountLog) source.retry();
  }, [source]);
  return useMemo(() => ({ ...state, retry }), [state, retry]);
}

type ActivityInput = Omit<ManualWorkSearchActivity, 'id' | 'createdAt'> & { id?: string };

/**
 * Saves a new or edited activity. An account's save is shown at once and sent
 * in the background, so it only fails for a guest whose browser storage is
 * full or blocked (null).
 */
export function saveActivity(
  runtime: AppRuntime,
  owner: ManualActivityOwner,
  input: ActivityInput,
): ManualWorkSearchActivity | null {
  if (owner === GUEST_OWNER) return saveManualActivity(owner, input);
  return accountLog(runtime, owner).save(input);
}

/** Removes one activity and returns it, so the caller can offer Undo. */
export function removeActivity(
  runtime: AppRuntime,
  owner: ManualActivityOwner,
  id: string,
): ManualWorkSearchActivity | null {
  if (owner === GUEST_OWNER) return deleteManualActivity(owner, id);
  return accountLog(runtime, owner).remove(id);
}

/** Puts a deleted activity back exactly as it was (Undo). */
export function restoreActivity(
  runtime: AppRuntime,
  owner: ManualActivityOwner,
  activity: ManualWorkSearchActivity,
) {
  if (owner === GUEST_OWNER) restoreManualActivity(owner, activity);
  else accountLog(runtime, owner).restore(activity);
}

/** Forgets every loaded log on the given runtime (tests only; the device copies are untouched). */
export function resetWorkSearchStoreForTests(runtime: AppRuntime = currentAppRuntime()): void {
  const container = getContainer(runtime);
  clearAccountLogs(container);
  container.guestLog = null;
}
