/**
 * Undo send: outgoing mail waits a few seconds in a per-runtime outbox before
 * it reaches the API, so a mail sent from the inbox, the compose dialog, or a
 * role sheet can be taken back from one bar, even after the reader navigates
 * within the app. Timers live on AppRuntime, not in a component, so an unmount
 * never drops a send.
 */
import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';
import { onAccountStateCleared } from '@/lib/session/accountStateCleared';
import { mailSendErrorText } from './mailText';

type OutboxStatus = 'pending' | 'sending' | 'failed';

export interface OutboxItem {
  id: string;
  /** "Reply to Priya Shah" */
  label: string;
  status: OutboxStatus;
  /** When the send fires (epoch ms); 0 once it is sending. */
  dueAt: number;
  delayMs: number;
  error?: string;
}

interface Entry<T> {
  item: OutboxItem;
  run: () => Promise<T>;
  onSent?: (result: T) => void;
  onUndo?: () => void;
  onError?: (error: Error) => void;
  timer: ReturnType<typeof setTimeout> | null;
}

/**
 * A new message an Undo (or Edit on a refused send) gave back. The dialog that
 * sent it may be long gone (its role sheet closed, the page left), so the
 * outbox bar, mounted on every Jobs page, opens it again itself, filed under
 * the application it was written for and nothing else.
 */
export interface RestoredComposeDraft {
  id: string;
  to: string;
  subject: string;
  body: string;
  applicationId?: string;
  jobId?: string;
}

const UNDO_KEY = 'jobs.mail.undoSeconds';
export const UNDO_SECONDS_CHOICES = [0, 5, 10, 20] as const;
const DEFAULT_UNDO_SECONDS = 5;
const OUTBOX_CMD_EVENT = 'linear-jobs:mail-outbox-cmd';
const OUTBOX_HAS_PENDING_EVENT = 'linear-jobs:mail-outbox-has-pending';

export function getUndoSeconds(): number {
  try {
    const raw = window.localStorage.getItem(UNDO_KEY);
    if (raw == null) return DEFAULT_UNDO_SECONDS;
    const n = Number(raw);
    return (UNDO_SECONDS_CHOICES as readonly number[]).includes(n) ? n : DEFAULT_UNDO_SECONDS;
  } catch {
    return DEFAULT_UNDO_SECONDS;
  }
}

export function setUndoSeconds(seconds: number): void {
  try {
    window.localStorage.setItem(UNDO_KEY, String(seconds));
  } catch {
    /* storage blocked: the default stays */
  }
}

interface QueueMailOptions<T> {
  label: string;
  run: () => Promise<T>;
  onSent?: (result: T) => void;
  onUndo?: () => void;
  onError?: (error: Error) => void;
  delayMs?: number;
}

type OutboxCommand =
  | { kind: 'queue'; id: string; options: QueueMailOptions<unknown> }
  | { kind: 'undo'; id: string }
  | { kind: 'sendNow'; id: string }
  | { kind: 'restoreFailed'; id: string }
  | { kind: 'restoreDraft'; draft: Omit<RestoredComposeDraft, 'id'> }
  | { kind: 'settleDraft'; id: string }
  | { kind: 'reset' };

interface MailOutboxState {
  entries: Map<string, Entry<unknown>>;
  listeners: Set<() => void>;
  snapshot: OutboxItem[];
  seq: number;
  restoredDrafts: RestoredComposeDraft[];
  draftListeners: Set<() => void>;
}

const MAIL_OUTBOX_TOKEN = createRuntimeToken<MailOutboxState>('jobs/mail-outbox');

function getState(runtime: AppRuntime): MailOutboxState {
  return runtime.get(MAIL_OUTBOX_TOKEN, (rt) => {
    const state: MailOutboxState = {
      entries: new Map(),
      listeners: new Set(),
      snapshot: [],
      seq: 0,
      restoredDrafts: [],
      draftListeners: new Set(),
    };
    const clear = () => clearOutboxState(state);
    // The outbox outlives the page's account: a send still in its undo window, or a
    // failed one's Retry, would go out under whoever holds the cookie next.
    onAccountStateCleared(clear);
    rt.onAccountReset(clear);
    return state;
  });
}

function emit(state: MailOutboxState): void {
  state.snapshot = [...state.entries.values()].map((entry) => entry.item);
  state.listeners.forEach((listener) => listener());
}

function emitDrafts(state: MailOutboxState): void {
  state.draftListeners.forEach((listener) => listener());
}

function clearOutboxState(state: MailOutboxState): void {
  state.entries.forEach((entry) => {
    if (entry.timer) clearTimeout(entry.timer);
  });
  state.entries.clear();
  emit(state);
  state.restoredDrafts = [];
  emitDrafts(state);
}

function dispatchCmd(cmd: OutboxCommand): boolean {
  if (typeof window === 'undefined' || typeof CustomEvent !== 'function') return false;
  const event = new CustomEvent<OutboxCommand>(OUTBOX_CMD_EVENT, {
    detail: cmd,
    cancelable: true,
  });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

async function fire(state: MailOutboxState, id: string): Promise<void> {
  const entry = state.entries.get(id);
  if (!entry || entry.item.status === 'sending') return;
  if (entry.timer) clearTimeout(entry.timer);
  entry.timer = null;
  entry.item = { ...entry.item, status: 'sending', dueAt: 0 };
  delete entry.item.error;
  emit(state);
  try {
    const result = await entry.run();
    if (state.entries.get(id) !== entry) return;
    state.entries.delete(id);
    emit(state);
    entry.onSent?.(result);
  } catch (err) {
    if (state.entries.get(id) !== entry) return;
    const error = new Error(mailSendErrorText(err));
    entry.item = { ...entry.item, status: 'failed', error: error.message };
    emit(state);
    entry.onError?.(error);
  }
}

function queueOnState<T>(state: MailOutboxState, id: string, options: QueueMailOptions<T>): string {
  const delayMs = Math.max(0, options.delayMs ?? getUndoSeconds() * 1000);
  const entry: Entry<T> = {
    item: { id, label: options.label, status: 'pending', dueAt: Date.now() + delayMs, delayMs },
    run: options.run,
    ...(options.onSent ? { onSent: options.onSent } : {}),
    ...(options.onUndo ? { onUndo: options.onUndo } : {}),
    ...(options.onError ? { onError: options.onError } : {}),
    timer: null,
  };
  state.entries.set(id, entry as Entry<unknown>);
  emit(state);
  if (delayMs === 0) void fire(state, id);
  else entry.timer = setTimeout(() => void fire(state, id), delayMs);
  return id;
}

function undoOnState(state: MailOutboxState, id: string): boolean {
  const entry = state.entries.get(id);
  if (!entry || entry.item.status === 'sending') return false;
  if (entry.timer) clearTimeout(entry.timer);
  state.entries.delete(id);
  emit(state);
  entry.onUndo?.();
  return true;
}

function restoreFailedOnState(state: MailOutboxState, id: string): boolean {
  const entry = state.entries.get(id);
  if (!entry || entry.item.status !== 'failed') return false;
  if (entry.timer) clearTimeout(entry.timer);
  state.entries.delete(id);
  emit(state);
  entry.onUndo?.();
  return true;
}

function hasPendingOnState(state: MailOutboxState): boolean {
  return (
    state.restoredDrafts.length > 0 ||
    [...state.entries.values()].some((entry) => entry.item.status !== 'failed')
  );
}

function restoreDraftOnState(
  state: MailOutboxState,
  draft: Omit<RestoredComposeDraft, 'id'>,
): void {
  state.seq += 1;
  state.restoredDrafts = [
    ...state.restoredDrafts,
    { ...draft, id: `draft-${Date.now()}-${state.seq}-${Math.random().toString(36).slice(2, 6)}` },
  ];
  emitDrafts(state);
}

function settleDraftOnState(state: MailOutboxState, id: string): void {
  const next = state.restoredDrafts.filter((draft) => draft.id !== id);
  if (next.length === state.restoredDrafts.length) return;
  state.restoredDrafts = next;
  emitDrafts(state);
}

/** Attaches the mounted MailOutboxBar's runtime to process outbox commands. */
export function attachMailOutboxRuntime(runtime: AppRuntime): () => void {
  const state = getState(runtime);
  if (typeof window === 'undefined') return () => {};
  const onCommand = (event: Event) => {
    const cmd = (event as CustomEvent<OutboxCommand>).detail;
    if (!cmd) return;
    switch (cmd.kind) {
      case 'queue':
        queueOnState(state, cmd.id, cmd.options);
        event.preventDefault();
        break;
      case 'undo':
        if (undoOnState(state, cmd.id)) event.preventDefault();
        break;
      case 'sendNow':
        void fire(state, cmd.id);
        event.preventDefault();
        break;
      case 'restoreFailed':
        if (restoreFailedOnState(state, cmd.id)) event.preventDefault();
        break;
      case 'restoreDraft':
        restoreDraftOnState(state, cmd.draft);
        event.preventDefault();
        break;
      case 'settleDraft':
        settleDraftOnState(state, cmd.id);
        event.preventDefault();
        break;
      case 'reset':
        clearOutboxState(state);
        event.preventDefault();
        break;
    }
  };
  const onHasPending = (event: Event) => {
    if (hasPendingOnState(state)) event.preventDefault();
  };
  window.addEventListener(OUTBOX_CMD_EVENT, onCommand);
  window.addEventListener(OUTBOX_HAS_PENDING_EVENT, onHasPending);
  return () => {
    window.removeEventListener(OUTBOX_CMD_EVENT, onCommand);
    window.removeEventListener(OUTBOX_HAS_PENDING_EVENT, onHasPending);
  };
}

export function subscribeOutbox(
  listener: () => void,
  runtime: AppRuntime = currentAppRuntime(),
): () => void {
  const state = getState(runtime);
  state.listeners.add(listener);
  return () => state.listeners.delete(listener);
}

export function outboxSnapshot(runtime: AppRuntime = currentAppRuntime()): OutboxItem[] {
  return getState(runtime).snapshot;
}

/**
 * Queue a send. With a zero delay it goes out at once (still through the
 * outbox, so a failure shows a Retry). Returns the outbox id.
 */
export function queueMailSend<T>(
  options: QueueMailOptions<T>,
  runtime: AppRuntime = currentAppRuntime(),
): string {
  const id = `outbox-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  if (runtime) return queueOnState(getState(runtime), id, options);
  dispatchCmd({ kind: 'queue', id, options: options as QueueMailOptions<unknown> });
  return id;
}

/** Take a pending send back; false once it has started sending. */
export function undoMailSend(id: string, runtime: AppRuntime = currentAppRuntime()): boolean {
  if (runtime) return undoOnState(getState(runtime), id);
  return dispatchCmd({ kind: 'undo', id });
}

export function sendMailNow(id: string, runtime: AppRuntime = currentAppRuntime()): void {
  if (runtime) {
    void fire(getState(runtime), id);
    return;
  }
  dispatchCmd({ kind: 'sendNow', id });
}

export function restoreFailedMailSend(
  id: string,
  runtime: AppRuntime = currentAppRuntime(),
): boolean {
  if (runtime) return restoreFailedOnState(getState(runtime), id);
  return dispatchCmd({ kind: 'restoreFailed', id });
}

export function hasPendingMail(runtime: AppRuntime = currentAppRuntime()): boolean {
  if (runtime) return hasPendingOnState(getState(runtime));
  if (typeof window === 'undefined' || typeof Event !== 'function') return false;
  const event = new Event(OUTBOX_HAS_PENDING_EVENT, { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

/** Queue a draft for the outbox bar to reopen. */
export function restoreComposeDraft(
  draft: Omit<RestoredComposeDraft, 'id'>,
  runtime: AppRuntime = currentAppRuntime(),
): void {
  if (runtime) {
    restoreDraftOnState(getState(runtime), draft);
    return;
  }
  dispatchCmd({ kind: 'restoreDraft', draft });
}

export function subscribeRestoredDrafts(
  listener: () => void,
  runtime: AppRuntime = currentAppRuntime(),
): () => void {
  const state = getState(runtime);
  state.draftListeners.add(listener);
  return () => state.draftListeners.delete(listener);
}

export function restoredDraftsSnapshot(
  runtime: AppRuntime = currentAppRuntime(),
): RestoredComposeDraft[] {
  return getState(runtime).restoredDrafts;
}

/** The reopened draft was sent again or deliberately closed. */
export function settleRestoredDraft(id: string, runtime: AppRuntime = currentAppRuntime()): void {
  if (runtime) {
    settleDraftOnState(getState(runtime), id);
    return;
  }
  dispatchCmd({ kind: 'settleDraft', id });
}

/** Test helper: forget every queued send without running it. */
export function resetOutboxForTests(runtime: AppRuntime = currentAppRuntime()): void {
  if (runtime) {
    clearOutboxState(getState(runtime));
    return;
  }
  dispatchCmd({ kind: 'reset' });
}
