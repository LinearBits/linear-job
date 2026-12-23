import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { fetchInterviewPad, fetchRoleNote, saveInterviewPad, saveRoleNote } from './deviceNotesApi';
import {
  DEFAULT_PAD,
  mergeNoteText,
  mergePads,
  padHasContent,
  samePad,
  type InterviewPrepPadState,
} from './interviewPad';
import {
  PAD_NOTE,
  markNote,
  noteMark,
  noteRefusal,
  notesAwaitingUpload,
  readLocalPad,
  readLocalRoleNote,
  roleNoteKey,
  setNoteRefusal,
  writeLocalPad,
  writeLocalRoleNote,
} from './deviceNotesLocal';

/**
 * Keeps this device's note copies in step with the account. A copy changed
 * here ('pending') is saved over the account's; a copy written apart from it
 * ('merge', or one from before notes synced) is joined with it first; any
 * other copy is replaced by the account's. A failed save keeps the copy and
 * its mark, so nothing typed is lost and the next sync tries again; a save the
 * server refuses (400 too long, 409 too many notes) is not tried again until
 * the member edits the note, and `refused` says why. With `upload: false` (an
 * operator impersonating the member) nothing is saved.
 */

export interface NoteSyncResult<T> {
  ok: boolean;
  value: T;
  /** The server refused this copy, and why. */
  refused?: string;
}

const REFUSED_FALLBACK = 'Linear Jobs could not save this note to your account.';

/** The server will refuse the same copy again: only an edit can help. */
const refusesThisCopy = (status: number) => status === 400 || status === 409;

interface SyncOptions {
  upload?: boolean;
  runtime?: AppRuntime;
}

const NOTE_SYNC_TOKEN = createRuntimeToken<Map<string, Promise<unknown>>>('jobs/device-notes-sync');

/** One sync per note at a time, so an older save can never land after a newer one. */
function oneAtATime<T>(key: string, run: () => Promise<T>, runtime?: AppRuntime): Promise<T> {
  if (!runtime) {
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
    if (locks && typeof locks.request === 'function') {
      return locks.request(`linear-jobs:note-sync:${key}`, run) as Promise<T>;
    }
    return run();
  }
  const running = runtime.get(NOTE_SYNC_TOKEN, (rt) => {
    const map = new Map<string, Promise<unknown>>();
    rt.onAccountReset(() => map.clear());
    return map;
  });
  const next = (running.get(key) ?? Promise.resolve()).then(run, run);
  const settled = next.catch(() => undefined);
  running.set(key, settled);
  void settled.then(() => {
    if (running.get(key) === settled) running.delete(key);
  });
  return next;
}

/** A copy this device changed and has not saved: an operator's read must not replace it. */
const unsaved = (mark: string | undefined) =>
  mark === 'pending' || mark === 'merge' || mark === 'refused';

/**
 * The mark an edit on this device leaves: a copy not yet joined with the
 * account's stays one to join. A refused copy was already joined, so the edit
 * is saved over the account's.
 */
export function markEdited(owner: string, note: string): void {
  const mark = noteMark(owner, note);
  if (mark === 'refused') setNoteRefusal(owner, note, null);
  markNote(
    owner,
    note,
    mark === 'synced' || mark === 'pending' || mark === 'refused' ? 'pending' : 'merge',
  );
}

function refusedResult<T>(owner: string, note: string, value: T): NoteSyncResult<T> {
  return { ok: false, value, refused: noteRefusal(owner, note) || REFUSED_FALLBACK };
}

async function pushRoleNote(owner: string, jobId: string): Promise<NoteSyncResult<string>> {
  const text = readLocalRoleNote(jobId, owner);
  const saved = await saveRoleNote(jobId, text);
  const now = readLocalRoleNote(jobId, owner);
  if (!saved.ok) {
    if (!refusesThisCopy(saved.status) || now !== text) return { ok: false, value: now };
    setNoteRefusal(owner, roleNoteKey(jobId), saved.error || REFUSED_FALLBACK);
    return refusedResult(owner, roleNoteKey(jobId), now);
  }
  // Edited while saving: the mark stays, and that edit's own save follows.
  if (now === text) markNote(owner, roleNoteKey(jobId), saved.note ? 'synced' : undefined);
  return { ok: true, value: now };
}

export function syncRoleNote(
  owner: string,
  jobId: string,
  options: SyncOptions = {},
): Promise<NoteSyncResult<string>> {
  return oneAtATime(
    `${owner}:${roleNoteKey(jobId)}`,
    () => syncRoleNoteNow(owner, jobId, options),
    options.runtime,
  );
}

async function syncRoleNoteNow(
  owner: string,
  jobId: string,
  { upload = true }: SyncOptions,
): Promise<NoteSyncResult<string>> {
  const note = roleNoteKey(jobId);
  const local = readLocalRoleNote(jobId, owner);
  const mark = noteMark(owner, note);
  if (mark === 'refused') return refusedResult(owner, note, local);
  if (upload && mark === 'pending') return pushRoleNote(owner, jobId);
  if (!upload && unsaved(mark)) return { ok: true, value: local };
  const read = await fetchRoleNote(jobId);
  const current = readLocalRoleNote(jobId, owner);
  if (!read.ok) return { ok: false, value: current };
  if (current !== local || noteMark(owner, note) !== mark) return { ok: true, value: current };
  const server = read.note?.value ?? '';
  if (upload && (mark === 'merge' || (mark === undefined && local.trim() !== ''))) {
    const merged = mergeNoteText(server, local);
    if (merged !== server) {
      writeLocalRoleNote(jobId, owner, merged);
      markNote(owner, note, 'merge');
      return pushRoleNote(owner, jobId);
    }
  }
  writeLocalRoleNote(jobId, owner, server);
  markNote(owner, note, server.trim() ? 'synced' : undefined);
  return { ok: true, value: server };
}

const samePadOrNone = (a: InterviewPrepPadState | null, b: InterviewPrepPadState | null) =>
  a === b || (a !== null && b !== null && samePad(a, b));

async function pushPad(owner: string): Promise<NoteSyncResult<InterviewPrepPadState>> {
  const pad = readLocalPad(owner) ?? DEFAULT_PAD;
  const saved = await saveInterviewPad(pad);
  const now = readLocalPad(owner) ?? DEFAULT_PAD;
  if (!saved.ok) {
    if (!refusesThisCopy(saved.status) || !samePad(now, pad)) return { ok: false, value: now };
    setNoteRefusal(owner, PAD_NOTE, saved.error || REFUSED_FALLBACK);
    return refusedResult(owner, PAD_NOTE, now);
  }
  if (samePad(now, pad)) markNote(owner, PAD_NOTE, 'synced');
  return { ok: true, value: now };
}

export function syncInterviewPad(
  owner: string,
  options: SyncOptions = {},
): Promise<NoteSyncResult<InterviewPrepPadState>> {
  return oneAtATime(
    `${owner}:${PAD_NOTE}`,
    () => syncInterviewPadNow(owner, options),
    options.runtime,
  );
}

async function syncInterviewPadNow(
  owner: string,
  { upload = true }: SyncOptions,
): Promise<NoteSyncResult<InterviewPrepPadState>> {
  const local = readLocalPad(owner);
  const mark = noteMark(owner, PAD_NOTE);
  if (mark === 'refused') return refusedResult(owner, PAD_NOTE, local ?? DEFAULT_PAD);
  if (upload && mark === 'pending') return pushPad(owner);
  if (!upload && unsaved(mark)) return { ok: true, value: local ?? DEFAULT_PAD };
  const read = await fetchInterviewPad();
  const current = readLocalPad(owner);
  if (!read.ok) return { ok: false, value: current ?? DEFAULT_PAD };
  if (!samePadOrNone(current, local) || noteMark(owner, PAD_NOTE) !== mark) {
    return { ok: true, value: current ?? DEFAULT_PAD };
  }
  const server = read.note?.value ?? null;
  const joins = mark === 'merge' || (mark === undefined && local !== null && padHasContent(local));
  if (upload && local && joins) {
    const merged = server ? mergePads(server, local) : local;
    if (!server || !samePad(merged, server)) {
      writeLocalPad(owner, merged);
      markNote(owner, PAD_NOTE, 'merge');
      return pushPad(owner);
    }
  }
  writeLocalPad(owner, server);
  markNote(owner, PAD_NOTE, server ? 'synced' : undefined);
  return { ok: true, value: server ?? DEFAULT_PAD };
}

/**
 * Saves every note `owner` changed on this device and the account lacks;
 * counts the outcomes. `failed` notes are tried again later; `refused` ones
 * wait for the member to edit them.
 */
export async function uploadAwaitingNotes(
  owner: string,
): Promise<{ uploaded: number; failed: number; refused: number }> {
  let uploaded = 0;
  let failed = 0;
  let refused = 0;
  for (const note of notesAwaitingUpload(owner)) {
    const result =
      note === PAD_NOTE
        ? await syncInterviewPad(owner)
        : note.startsWith('role:')
          ? await syncRoleNote(owner, note.slice('role:'.length))
          : { ok: true };
    if (result.ok) uploaded += 1;
    else if ('refused' in result && result.refused) refused += 1;
    else failed += 1;
  }
  return { uploaded, failed, refused };
}
