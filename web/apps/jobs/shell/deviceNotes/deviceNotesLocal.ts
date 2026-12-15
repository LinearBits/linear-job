import { eachStorageKey, safeLocalStorage } from '@/lib/persistence/safeStorage';
import { INTERVIEW_PAD_KEY, scopedJobsKey } from '@jobs/store/jobsAccountScope';
import {
  mergeNoteText,
  mergePads,
  normalizePad,
  padHasContent,
  type InterviewPrepPadState,
} from './interviewPad';

/**
 * This browser's copies of the synced notes, and what it knows about each
 * copy's sync. A role note lives under `jobs.roleNote.v2.<owner>.<jobId>`, the
 * pad under the account-scoped pad key; the signed-out visitor's owner is
 * 'guest'. The ledger, one per owner, marks each copy:
 * - 'pending': changed here since the account's copy; this device's wins.
 * - 'merge': written apart from the account's copy (a guest's, before sign-up);
 *   it joins the account's copy instead of replacing it.
 * - 'synced': the account's copy as last read or saved.
 * - 'refused': the server refused this copy (too long, or the account holds
 *   too many notes); it stays here, unsent, until the member edits it.
 * A copy with no mark predates sync and is merged like 'merge'.
 */

export const GUEST_OWNER = 'guest';
export const ROLE_NOTE_PREFIX = 'jobs.roleNote.v2.';
const LEDGER_PREFIX = 'jobs.deviceNotes.sync.v1:';
const REFUSED_PREFIX = 'jobs.deviceNotes.refused.v1:';
const SWEPT_PREFIX = 'jobs.deviceNotes.swept.v1:';
export const PAD_NOTE = 'pad';

export type NoteSyncMark = 'pending' | 'merge' | 'synced' | 'refused';
type Ledger = Record<string, NoteSyncMark>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Only catalog jobs (UUIDs) have an account copy; demo and local jobs stay on the device. */
export function isServerJobId(jobId: string): boolean {
  return UUID.test(jobId);
}

export function roleNoteKey(jobId: string): string {
  return `role:${jobId}`;
}

function roleNoteStorageKey(jobId: string, owner: string): string {
  return `${ROLE_NOTE_PREFIX}${owner}.${jobId}`;
}

export function readLocalRoleNote(jobId: string, owner: string): string {
  try {
    return safeLocalStorage()?.getItem(roleNoteStorageKey(jobId, owner)) ?? '';
  } catch {
    return '';
  }
}

export function writeLocalRoleNote(jobId: string, owner: string, note: string): void {
  try {
    const storage = safeLocalStorage();
    if (!note.trim()) storage?.removeItem(roleNoteStorageKey(jobId, owner));
    else storage?.setItem(roleNoteStorageKey(jobId, owner), note);
  } catch {
    // Storage that refuses the write keeps the note in memory for this visit.
  }
}

/**
 * Before notes synced, an anonymous session kept the visitor's role notes
 * under its own id; they are the signed-out visitor's ('guest') notes.
 */
export function adoptAnonymousRoleNote(jobId: string, anonymousId: string): void {
  if (!anonymousId || anonymousId === GUEST_OWNER) return;
  const legacy = readLocalRoleNote(jobId, anonymousId);
  if (!legacy) return;
  const guest = readLocalRoleNote(jobId, GUEST_OWNER);
  writeLocalRoleNote(jobId, GUEST_OWNER, mergeNoteText(guest, legacy));
  writeLocalRoleNote(jobId, anonymousId, '');
}

/** The pad kept on this device for `owner`, or null when there is none. */
export function readLocalPad(owner: string): InterviewPrepPadState | null {
  try {
    const raw = safeLocalStorage()?.getItem(scopedJobsKey(INTERVIEW_PAD_KEY, owner));
    return raw ? normalizePad(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function writeLocalPad(owner: string, pad: InterviewPrepPadState | null): void {
  try {
    const storage = safeLocalStorage();
    const key = scopedJobsKey(INTERVIEW_PAD_KEY, owner);
    if (pad) storage?.setItem(key, JSON.stringify(pad));
    else storage?.removeItem(key);
  } catch {
    // As above.
  }
}

function readLedger(owner: string): Ledger {
  try {
    const raw = safeLocalStorage()?.getItem(LEDGER_PREFIX + owner);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, NoteSyncMark] =>
          entry[1] === 'pending' ||
          entry[1] === 'merge' ||
          entry[1] === 'synced' ||
          entry[1] === 'refused',
      ),
    );
  } catch {
    return {};
  }
}

function writeLedger(owner: string, ledger: Ledger): void {
  try {
    const storage = safeLocalStorage();
    if (Object.keys(ledger).length === 0) storage?.removeItem(LEDGER_PREFIX + owner);
    else storage?.setItem(LEDGER_PREFIX + owner, JSON.stringify(ledger));
  } catch {
    // As above.
  }
}

export function noteMark(owner: string, note: string): NoteSyncMark | undefined {
  return readLedger(owner)[note];
}

export function markNote(owner: string, note: string, mark: NoteSyncMark | undefined): void {
  const ledger = readLedger(owner);
  if (mark) ledger[note] = mark;
  else delete ledger[note];
  writeLedger(owner, ledger);
}

/** Notes `owner` changed on this device that the account does not have yet (refused ones wait for an edit). */
export function notesAwaitingUpload(owner: string): string[] {
  return Object.entries(readLedger(owner))
    .filter(([, mark]) => mark !== 'synced' && mark !== 'refused')
    .map(([note]) => note);
}

function readRefusals(owner: string): Record<string, string> {
  try {
    const raw = safeLocalStorage()?.getItem(REFUSED_PREFIX + owner);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string',
      ),
    );
  } catch {
    return {};
  }
}

/** Why the server refused `owner`'s copy of `note`, while it is marked 'refused'. */
export function noteRefusal(owner: string, note: string): string | null {
  return noteMark(owner, note) === 'refused' ? (readRefusals(owner)[note] ?? '') : null;
}

/** Marks `note` refused with the server's reason, or (null) forgets a refusal. */
export function setNoteRefusal(owner: string, note: string, reason: string | null): void {
  const refusals = readRefusals(owner);
  if (reason === null) delete refusals[note];
  else refusals[note] = reason;
  try {
    const storage = safeLocalStorage();
    if (Object.keys(refusals).length === 0) storage?.removeItem(REFUSED_PREFIX + owner);
    else storage?.setItem(REFUSED_PREFIX + owner, JSON.stringify(refusals));
  } catch {
    // As above.
  }
  if (reason !== null) markNote(owner, note, 'refused');
}

/**
 * Once per account on this device: role notes kept here before notes synced
 * (no mark) are marked to join the account's copies, so they upload without
 * waiting for their role to be opened. False when this account was swept.
 */
export function sweepUnsyncedRoleNotes(owner: string): boolean {
  if (!owner || owner === GUEST_OWNER) return false;
  const storage = safeLocalStorage();
  try {
    if (!storage || storage.getItem(SWEPT_PREFIX + owner)) return false;
  } catch {
    return false;
  }
  const ledger = readLedger(owner);
  const prefix = `${ROLE_NOTE_PREFIX}${owner}.`;
  eachStorageKey(prefix, (key, store) => {
    const jobId = key.slice(prefix.length);
    const note = roleNoteKey(jobId);
    if (!isServerJobId(jobId) || ledger[note] || !(store.getItem(key) ?? '').trim()) return;
    ledger[note] = 'merge';
  });
  writeLedger(owner, ledger);
  try {
    storage.setItem(SWEPT_PREFIX + owner, '1');
  } catch {
    // Storage that refuses the flag sweeps again next time, which changes nothing.
  }
  return true;
}

/**
 * Moves the signed-out visitor's notes on catalog jobs, and their pad, to
 * `owner`, joined with any copy that account already keeps here and marked to
 * merge with its account copy. Synchronous, so it runs before a migration's
 * first await. Returns how many notes moved.
 */
export function claimGuestNotes(owner: string): number {
  if (!owner || owner === GUEST_OWNER) return 0;
  let moved = 0;
  const ledger = readLedger(owner);
  eachStorageKey(`${ROLE_NOTE_PREFIX}${GUEST_OWNER}.`, (key, storage) => {
    const jobId = key.slice(`${ROLE_NOTE_PREFIX}${GUEST_OWNER}.`.length);
    if (!isServerJobId(jobId)) return;
    try {
      const guest = storage.getItem(key) ?? '';
      const merged = mergeNoteText(readLocalRoleNote(jobId, owner), guest);
      writeLocalRoleNote(jobId, owner, merged);
      storage.removeItem(key);
      if (merged.trim()) {
        if (ledger[roleNoteKey(jobId)] !== 'pending') ledger[roleNoteKey(jobId)] = 'merge';
        moved += 1;
      }
    } catch {
      // A note storage refuses to move stays the visitor's.
    }
  });
  const guestPad = readLocalPad(GUEST_OWNER);
  if (guestPad) {
    const accountPad = readLocalPad(owner);
    writeLocalPad(owner, accountPad ? mergePads(accountPad, guestPad) : guestPad);
    writeLocalPad(GUEST_OWNER, null);
    if (padHasContent(guestPad)) {
      if (ledger[PAD_NOTE] !== 'pending') ledger[PAD_NOTE] = 'merge';
      moved += 1;
    }
  }
  writeLedger(owner, ledger);
  return moved;
}

/**
 * Clears the accounts' copies the server already holds, so a shared browser
 * keeps none of them. A copy not uploaded yet stays for its account's next visit.
 */
export function clearSyncedNoteCopies(): void {
  const ledgers = new Map<string, Ledger>();
  const ledgerOf = (owner: string) => {
    let ledger = ledgers.get(owner);
    if (!ledger) {
      ledger = readLedger(owner);
      ledgers.set(owner, ledger);
    }
    return ledger;
  };
  eachStorageKey(ROLE_NOTE_PREFIX, (key, storage) => {
    const rest = key.slice(ROLE_NOTE_PREFIX.length);
    const dot = rest.indexOf('.');
    if (dot <= 0) return;
    const owner = rest.slice(0, dot);
    const note = roleNoteKey(rest.slice(dot + 1));
    if (owner === GUEST_OWNER || ledgerOf(owner)[note] !== 'synced') return;
    try {
      storage.removeItem(key);
      delete ledgerOf(owner)[note];
    } catch {
      // Storage that refuses the removal holds nothing to clear.
    }
  });
  const padPrefix = scopedJobsKey(INTERVIEW_PAD_KEY, '-').slice(0, -1);
  eachStorageKey(padPrefix, (key, storage) => {
    const owner = key.slice(padPrefix.length);
    if (!owner || ledgerOf(owner)[PAD_NOTE] !== 'synced') return;
    try {
      storage.removeItem(key);
      delete ledgerOf(owner)[PAD_NOTE];
    } catch {
      // As above.
    }
  });
  for (const [owner, ledger] of ledgers) writeLedger(owner, ledger);
}
