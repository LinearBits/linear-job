/**
 * Undo send: outgoing mail waits a few seconds in a module-level outbox before
 * it reaches the API, so a mail sent from the inbox, the compose dialog, or a
 * role sheet can be taken back from one bar, even after the reader navigates
 * within the app. Timers live here, not in a component, so an unmount never
 * drops a send.
 */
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

const UNDO_KEY = 'jobs.mail.undoSeconds';
export const UNDO_SECONDS_CHOICES = [0, 5, 10, 20] as const;
const DEFAULT_UNDO_SECONDS = 5;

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

const entries = new Map<string, Entry<unknown>>();
const listeners = new Set<() => void>();
let snapshot: OutboxItem[] = [];
let seq = 0;

function emit() {
  snapshot = [...entries.values()].map((entry) => entry.item);
  listeners.forEach((listener) => listener());
}

export function subscribeOutbox(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function outboxSnapshot(): OutboxItem[] {
  return snapshot;
}

async function fire(id: string) {
  const entry = entries.get(id);
  if (!entry || entry.item.status === 'sending') return;
  if (entry.timer) clearTimeout(entry.timer);
  entry.timer = null;
  entry.item = { ...entry.item, status: 'sending', dueAt: 0 };
  delete entry.item.error;
  emit();
  try {
    const result = await entry.run();
    if (entries.get(id) !== entry) return;
    entries.delete(id);
    emit();
    entry.onSent?.(result);
  } catch (err) {
    if (entries.get(id) !== entry) return;
    // Operator text and the client's generic 5xx line say nothing about the
    // mail itself; the bar, the composer and Retry all read this sentence.
    const error = new Error(mailSendErrorText(err));
    entry.item = { ...entry.item, status: 'failed', error: error.message };
    emit();
    entry.onError?.(error);
  }
}

/**
 * Queue a send. With a zero delay it goes out at once (still through the
 * outbox, so a failure shows a Retry). Returns the outbox id.
 */
export function queueMailSend<T>(options: {
  label: string;
  run: () => Promise<T>;
  onSent?: (result: T) => void;
  onUndo?: () => void;
  onError?: (error: Error) => void;
  delayMs?: number;
}): string {
  seq += 1;
  const id = `outbox-${Date.now()}-${seq}`;
  const delayMs = Math.max(0, options.delayMs ?? getUndoSeconds() * 1000);
  const entry: Entry<T> = {
    item: { id, label: options.label, status: 'pending', dueAt: Date.now() + delayMs, delayMs },
    run: options.run,
    ...(options.onSent ? { onSent: options.onSent } : {}),
    ...(options.onUndo ? { onUndo: options.onUndo } : {}),
    ...(options.onError ? { onError: options.onError } : {}),
    timer: null,
  };
  entries.set(id, entry as Entry<unknown>);
  emit();
  if (delayMs === 0) void fire(id);
  else entry.timer = setTimeout(() => void fire(id), delayMs);
  return id;
}

/** Take a pending send back; false once it has started sending. */
export function undoMailSend(id: string): boolean {
  const entry = entries.get(id);
  if (!entry || entry.item.status === 'sending') return false;
  if (entry.timer) clearTimeout(entry.timer);
  entries.delete(id);
  emit();
  entry.onUndo?.();
  return true;
}

export function sendMailNow(id: string): void {
  void fire(id);
}

/**
 * Take a failed send off the bar and give its text back, as Undo does: the
 * reply returns to its thread's draft and a new message reopens from the bar.
 * The send closed its composer, so the bar holds the only copy; dropping it
 * outright would lose a message the server refused for a reason Retry cannot
 * fix (a bad address, a quota).
 */
export function restoreFailedMailSend(id: string): boolean {
  const entry = entries.get(id);
  if (!entry || entry.item.status !== 'failed') return false;
  if (entry.timer) clearTimeout(entry.timer);
  entries.delete(id);
  emit();
  entry.onUndo?.();
  return true;
}

export function hasPendingMail(): boolean {
  return (
    restoredDrafts.length > 0 ||
    [...entries.values()].some((entry) => entry.item.status !== 'failed')
  );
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

let restoredDrafts: RestoredComposeDraft[] = [];
const draftListeners = new Set<() => void>();

function emitDrafts() {
  draftListeners.forEach((listener) => listener());
}

/** Queue a draft for the outbox bar to reopen. */
export function restoreComposeDraft(draft: Omit<RestoredComposeDraft, 'id'>): void {
  seq += 1;
  restoredDrafts = [...restoredDrafts, { ...draft, id: `draft-${Date.now()}-${seq}` }];
  emitDrafts();
}

export function subscribeRestoredDrafts(listener: () => void): () => void {
  draftListeners.add(listener);
  return () => draftListeners.delete(listener);
}

export function restoredDraftsSnapshot(): RestoredComposeDraft[] {
  return restoredDrafts;
}

/** The reopened draft was sent again or deliberately closed. */
export function settleRestoredDraft(id: string): void {
  const next = restoredDrafts.filter((draft) => draft.id !== id);
  if (next.length === restoredDrafts.length) return;
  restoredDrafts = next;
  emitDrafts();
}

/** Forget every queued send and reopened draft without running either. */
function clearOutbox(): void {
  entries.forEach((entry) => {
    if (entry.timer) clearTimeout(entry.timer);
  });
  entries.clear();
  emit();
  restoredDrafts = [];
  emitDrafts();
}

// The outbox outlives the page's account: a send still in its undo window, or a
// failed one's Retry, would go out under whoever holds the cookie next, and its
// Edit would hand the departed account's mail to the next person on the device.
onAccountStateCleared(clearOutbox);

/** Test helper: forget every queued send without running it. */
export function resetOutboxForTests(): void {
  clearOutbox();
}
