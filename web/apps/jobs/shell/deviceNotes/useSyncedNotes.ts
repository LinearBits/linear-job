import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuthOptional } from '@/platform/session/authContext';
import { jobsAccountScope, jobsAccountScopeWritable } from '@jobs/store/jobsAccountScope';
import { DEFAULT_PAD, type InterviewPrepPadState } from './interviewPad';
import {
  GUEST_OWNER,
  PAD_NOTE,
  adoptAnonymousRoleNote,
  isServerJobId,
  noteRefusal,
  notesAwaitingUpload,
  readLocalPad,
  readLocalRoleNote,
  roleNoteKey,
  sweepUnsyncedRoleNotes,
  writeLocalPad,
  writeLocalRoleNote,
} from './deviceNotesLocal';
import { markEdited, syncInterviewPad, syncRoleNote, uploadAwaitingNotes } from './deviceNotesSync';

/** How long typing pauses before a note is saved to the account. */
export const NOTE_SAVE_DELAY_MS = 800;

function useNotesAccount() {
  const auth = useAuthOptional();
  const account = auth?.userId && !auth.isAnonymous ? auth.userId : null;
  return {
    account,
    anonymousId: auth?.userId && auth.isAnonymous ? auth.userId : null,
    signedIn: Boolean(account && auth?.configured && !auth.loading),
    impersonating: Boolean(auth?.impersonating),
  };
}

function readRoleNote(jobId: string, owner: string, anonymousId: string | null): string {
  if (anonymousId && owner === GUEST_OWNER) adoptAnonymousRoleNote(jobId, anonymousId);
  return readLocalRoleNote(jobId, owner);
}

/**
 * Runs `save` once typing pauses, and at once when the note being edited
 * changes or the editor closes, so a quick close still saves.
 */
function useDebouncedSave() {
  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; save: () => void } | null>(null);
  const flush = useCallback(() => {
    const current = pending.current;
    if (!current) return;
    pending.current = null;
    clearTimeout(current.timer);
    current.save();
  }, []);
  const schedule = useCallback(
    (save: () => void) => {
      if (pending.current) clearTimeout(pending.current.timer);
      pending.current = { timer: setTimeout(flush, NOTE_SAVE_DELAY_MS), save };
    },
    [flush],
  );
  return { schedule, flush };
}

/**
 * Once per signed-in session: uploads the notes this device holds for the
 * account that the account lacks, including (once per account) role notes
 * kept here before notes synced, so they need not wait for their role to open.
 */
export function useUploadDeviceNotes(): void {
  const { account, signedIn, impersonating } = useNotesAccount();
  useEffect(() => {
    if (!signedIn || !account || impersonating) return;
    sweepUnsyncedRoleNotes(account);
    if (notesAwaitingUpload(account).length > 0) void uploadAwaitingNotes(account).catch(() => {});
  }, [account, impersonating, signedIn]);
}

/**
 * The member's private note on a role: kept on this device and, when signed
 * in, with the account (catalog jobs only). Every keystroke lands in this
 * browser first, so a failed save never loses it. The third value is why the
 * server refused the note (too long, too many notes), until it is edited.
 */
export function useSyncedRoleNote(jobId: string): [string, (next: string) => void, string | null] {
  const { account, anonymousId, signedIn, impersonating } = useNotesAccount();
  const owner = account ?? GUEST_OWNER;
  const syncs = signedIn && isServerJobId(jobId);
  const [note, setNote] = useState(() => readRoleNote(jobId, owner, anonymousId));
  const [problem, setProblem] = useState<string | null>(null);
  const { schedule, flush } = useDebouncedSave();

  useEffect(() => {
    setNote(readRoleNote(jobId, owner, anonymousId));
    setProblem(syncs ? noteRefusal(owner, roleNoteKey(jobId)) : null);
    if (!syncs) return flush;
    let live = true;
    const run = () => {
      void syncRoleNote(owner, jobId, { upload: !impersonating }).then((result) => {
        if (!live) return;
        setNote(readLocalRoleNote(jobId, owner));
        setProblem(result.refused ?? null);
      });
    };
    run();
    window.addEventListener('online', run);
    return () => {
      live = false;
      window.removeEventListener('online', run);
      flush();
    };
  }, [anonymousId, flush, impersonating, jobId, owner, syncs]);

  const update = useCallback(
    (next: string) => {
      setNote(next);
      writeLocalRoleNote(jobId, owner, next);
      if (!syncs || impersonating) return;
      markEdited(owner, roleNoteKey(jobId));
      setProblem(null);
      schedule(
        () =>
          void syncRoleNote(owner, jobId).then((result) => {
            if (readLocalRoleNote(jobId, owner) === result.value)
              setProblem(result.refused ?? null);
          }),
      );
    },
    [impersonating, jobId, owner, schedule, syncs],
  );

  return [note, update, problem];
}

/** 'device': kept in this browser only; 'synced': saved to the account; 'unsynced': the last save failed. */
export type NoteSyncStatus = 'device' | 'synced' | 'unsynced';

/** The interview prep pad, kept on this device and, when signed in, with the account. */
export function useSyncedInterviewPad(): {
  pad: InterviewPrepPadState;
  update: (patch: Partial<InterviewPrepPadState>) => void;
  status: NoteSyncStatus;
  /** Why the server refused the pad, until it is edited. */
  problem: string | null;
} {
  const { account, signedIn, impersonating } = useNotesAccount();
  const owner = jobsAccountScope();
  const syncs = signedIn && owner === account;
  const [pad, setPad] = useState<InterviewPrepPadState>(() => readLocalPad(owner) ?? DEFAULT_PAD);
  const padRef = useRef(pad);
  padRef.current = pad;
  const [failed, setFailed] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { schedule, flush } = useDebouncedSave();

  useEffect(() => {
    setPad(readLocalPad(owner) ?? DEFAULT_PAD);
    if (!syncs) return flush;
    let live = true;
    const run = () => {
      void syncInterviewPad(owner, { upload: !impersonating }).then((result) => {
        if (!live) return;
        setPad(readLocalPad(owner) ?? DEFAULT_PAD);
        setFailed(!result.ok);
        setProblem(result.refused ?? null);
      });
    };
    run();
    window.addEventListener('online', run);
    return () => {
      live = false;
      window.removeEventListener('online', run);
      flush();
    };
  }, [flush, impersonating, owner, syncs]);

  const update = useCallback(
    (patch: Partial<InterviewPrepPadState>) => {
      const next = { ...padRef.current, ...patch };
      padRef.current = next;
      setPad(next);
      if (!jobsAccountScopeWritable()) return;
      writeLocalPad(owner, next);
      if (!syncs || impersonating) return;
      markEdited(owner, PAD_NOTE);
      setProblem(null);
      schedule(() => {
        void syncInterviewPad(owner).then((result) => {
          setFailed(!result.ok);
          setProblem(result.refused ?? null);
        });
      });
    },
    [impersonating, owner, schedule, syncs],
  );

  return {
    pad,
    update,
    status: !syncs ? 'device' : failed ? 'unsynced' : 'synced',
    problem: syncs ? problem : null,
  };
}
