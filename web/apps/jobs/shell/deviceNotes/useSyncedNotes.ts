import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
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
  const cancel = useCallback(() => {
    if (!pending.current) return;
    clearTimeout(pending.current.timer);
    pending.current = null;
  }, []);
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
  return { schedule, flush, cancel };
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
  const runtime = useAppRuntime();
  const { queryClient } = runtime;
  const { account, anonymousId, signedIn, impersonating } = useNotesAccount();
  const owner = jobsAccountScope(runtime);
  const syncs = signedIn && owner === account && isServerJobId(jobId);
  const [note, setNote] = useState(() => readRoleNote(jobId, owner, anonymousId));
  const [problem, setProblem] = useState<string | null>(null);
  const activeRef = useRef({ owner, jobId });
  activeRef.current = { owner, jobId };
  const { schedule, flush, cancel } = useDebouncedSave();

  useEffect(() => runtime.onAccountReset(cancel), [cancel, runtime]);

  const syncQuery = useQuery(
    {
      queryKey: ['jobs', 'deviceNotes', 'role', owner, jobId, impersonating],
      enabled: syncs,
      staleTime: 0,
      gcTime: 0,
      queryFn: async () => {
        const result = await syncRoleNote(owner, jobId, { upload: !impersonating });
        return { value: readLocalRoleNote(jobId, owner), refused: result.refused ?? null };
      },
    },
    queryClient,
  );
  const refetchSync = syncQuery.refetch;

  useEffect(() => {
    setNote(readRoleNote(jobId, owner, anonymousId));
    setProblem(syncs ? noteRefusal(owner, roleNoteKey(jobId)) : null);
    if (!syncs) return flush;
    const onOnline = () => {
      void refetchSync();
    };
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('online', onOnline);
      flush();
    };
  }, [anonymousId, flush, jobId, owner, refetchSync, syncs]);

  useEffect(() => {
    if (!syncs || !syncQuery.data) return;
    setNote(syncQuery.data.value);
    setProblem(syncQuery.data.refused);
  }, [syncQuery.data, syncQuery.dataUpdatedAt, syncs]);

  const update = useCallback(
    (next: string) => {
      setNote(next);
      if (!jobsAccountScopeWritable(runtime)) return;
      writeLocalRoleNote(jobId, owner, next);
      if (!syncs || impersonating) return;
      markEdited(owner, roleNoteKey(jobId));
      setProblem(null);
      schedule(() => {
        if (jobsAccountScope(runtime) !== owner || !jobsAccountScopeWritable(runtime)) return;
        void syncRoleNote(owner, jobId).then((result) => {
          if (activeRef.current.owner !== owner || activeRef.current.jobId !== jobId) return;
          if (readLocalRoleNote(jobId, owner) === result.value) setProblem(result.refused ?? null);
        });
      });
    },
    [impersonating, jobId, owner, runtime, schedule, syncs],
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
  const runtime = useAppRuntime();
  const { queryClient } = runtime;
  const { account, signedIn, impersonating } = useNotesAccount();
  const owner = jobsAccountScope(runtime);
  const syncs = signedIn && owner === account;
  const [pad, setPad] = useState<InterviewPrepPadState>(() => readLocalPad(owner) ?? DEFAULT_PAD);
  const padRef = useRef(pad);
  padRef.current = pad;
  const [failed, setFailed] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const activeOwnerRef = useRef(owner);
  activeOwnerRef.current = owner;
  const { schedule, flush, cancel } = useDebouncedSave();

  useEffect(() => runtime.onAccountReset(cancel), [cancel, runtime]);

  const syncQuery = useQuery(
    {
      queryKey: ['jobs', 'deviceNotes', 'pad', owner, impersonating],
      enabled: syncs,
      staleTime: 0,
      gcTime: 0,
      queryFn: async () => {
        const result = await syncInterviewPad(owner, { upload: !impersonating, runtime });
        return {
          pad: readLocalPad(owner) ?? DEFAULT_PAD,
          failed: !result.ok,
          problem: result.refused ?? null,
        };
      },
    },
    queryClient,
  );
  const refetchSync = syncQuery.refetch;

  useEffect(() => {
    setPad(readLocalPad(owner) ?? DEFAULT_PAD);
    if (!syncs) return flush;
    const onOnline = () => {
      void refetchSync();
    };
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('online', onOnline);
      flush();
    };
  }, [flush, owner, refetchSync, syncs]);

  useEffect(() => {
    if (!syncs || !syncQuery.data) return;
    setPad(syncQuery.data.pad);
    setFailed(syncQuery.data.failed);
    setProblem(syncQuery.data.problem);
  }, [syncQuery.data, syncQuery.dataUpdatedAt, syncs]);

  const update = useCallback(
    (patch: Partial<InterviewPrepPadState>) => {
      const next = { ...padRef.current, ...patch };
      padRef.current = next;
      setPad(next);
      if (!jobsAccountScopeWritable(runtime)) return;
      writeLocalPad(owner, next);
      if (!syncs || impersonating) return;
      markEdited(owner, PAD_NOTE);
      setProblem(null);
      schedule(() => {
        if (jobsAccountScope(runtime) !== owner || !jobsAccountScopeWritable(runtime)) return;
        void syncInterviewPad(owner, { runtime }).then((result) => {
          if (activeOwnerRef.current !== owner) return;
          setFailed(!result.ok);
          setProblem(result.refused ?? null);
        });
      });
    },
    [impersonating, owner, runtime, schedule, syncs],
  );

  return {
    pad,
    update,
    status: !syncs ? 'device' : failed ? 'unsynced' : 'synced',
    problem: syncs ? problem : null,
  };
}
