import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { requestConfirm } from '@/lib/chrome/confirmDialogStore';
import { isGuestResumeId } from '@jobs/store/guestPersistence';
import { useJobsNavigation } from '@jobs/hooks/useJobsNavigation';
import type { Resume, ResumeMapping } from './data/resumesApi';
import { getResume, getResumeResult, processResume } from './data/resumesApi';
import { bulletQuantification } from './resumeScore';
import { stableMappingJson } from './history/resumeHistory';
import { useAiResumeAccess } from './useAiResumeAccess';
import {
  isPresentationOnlyChange,
  mappingForSave,
  RESUME_PROCESS_POLL_MS,
  saveResumeOrPresentation,
} from './resumeEditorHelpers';
import { useResumeExports } from './useResumeExports';
import { useResumeVaultSync } from './useResumeVaultSync';
import { createResumeMappingMutators } from './useResumeMappingMutators';
import { isOpenAIKeyError } from './formatResumeAiError';
import { useJobsConnectAIOptional } from '@jobs/shell/settings/JobsConnectAIProvider';

const PARSE_NOTICE_KEY = 'jobs.resume.parseNoticeDismissed.v1';

function readParseNoticeDismissed(key: string): boolean {
  try {
    const raw = window.localStorage.getItem(PARSE_NOTICE_KEY);
    return raw ? (JSON.parse(raw) as string[]).includes(key) : false;
  } catch {
    return false;
  }
}

function writeParseNoticeDismissed(key: string, dismissed: boolean): void {
  try {
    const raw = window.localStorage.getItem(PARSE_NOTICE_KEY);
    const keys = new Set<string>(raw ? (JSON.parse(raw) as string[]) : []);
    if (dismissed) keys.add(key);
    else keys.delete(key);
    window.localStorage.setItem(PARSE_NOTICE_KEY, JSON.stringify([...keys].slice(-50)));
  } catch {
    /* storage unavailable: the dismissal lasts for this visit only */
  }
}

const SAVE_FAILED = 'Could not save — your edits are still here. Try again.';
const SAVE_CONFLICT =
  'This résumé was saved somewhere else since you opened it. Reload it, or keep your version.';

export type UseResumeEditorStateArgs = {
  resume: Resume;
  readOnly?: boolean;
  onSaved: (r: Resume) => void;
  onCustomize?: (() => void) | undefined;
  onSaveAsCopy?: (() => Promise<{ ok: boolean; error?: string }>) | undefined;
  onDirtyChange?: ((dirty: boolean) => void) | undefined;
  persistResume?:
    | ((patch: {
        title: string;
        mapping: ResumeMapping;
        isPublic: boolean;
      }) => Promise<Resume | null>)
    | undefined;
};

export function useResumeEditorState({
  resume,
  readOnly = false,
  onSaved,
  onCustomize,
  onSaveAsCopy,
  onDirtyChange,
  persistResume,
}: UseResumeEditorStateArgs) {
  const { openSettings, openStorageSettings } = useJobsNavigation();
  const aiAccess = useAiResumeAccess('resume-editor');
  const canUseAI = aiAccess.allowed;
  const canImproveBullets = canUseAI && !isGuestResumeId(resume.id);

  const [mapping, setMapping] = useState<ResumeMapping>(resume.mapping);
  const [title, setTitle] = useState(resume.title);
  const [isPublic, setIsPublic] = useState(resume.isPublic);
  const [busy, setBusy] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const [saveError, setSaveError] = useState('');
  // Another tab or device saved a newer copy: autosave waits for Reload or Keep mine.
  const [saveConflict, setSaveConflict] = useState(false);
  const [copying, setCopying] = useState(false);
  const [copyError, setCopyError] = useState('');
  // Dismissing a review notice sticks for this parse of the file (a re-parse
  // or a new upload brings it back); failures and in-flight reads always show.
  const parseNoticeKey = `${resume.id}:${resume.parsedAt ?? resume.createdAt}`;
  const [parseNoticeDismissed, setParseNoticeDismissedState] = useState(
    () =>
      resume.parseStatus !== 'failed' &&
      resume.parseStatus !== 'processing' &&
      readParseNoticeDismissed(parseNoticeKey),
  );
  const setParseNoticeDismissed = useCallback(
    (dismissed: boolean) => {
      setParseNoticeDismissedState(dismissed);
      writeParseNoticeDismissed(parseNoticeKey, dismissed);
    },
    [parseNoticeKey],
  );
  const [processBusy, setProcessBusy] = useState(false);
  const [processError, setProcessError] = useState('');
  const [processRefreshPending, setProcessRefreshPending] = useState(false);
  // Bumped when a save comes back still "processing": the status prop does not
  // change then, and a poll that stopped for unsaved edits must start again.
  const [processPollNonce, setProcessPollNonce] = useState(0);
  const [intakeParseMode, setIntakeParseMode] = useState(resume.parseMode);
  const editorFormRef = useRef<HTMLDivElement>(null);
  const onSavedRef = useRef(onSaved);
  const dirtyRef = useRef(false);
  const pendingProcessedResumeRef = useRef<Resume | null>(null);

  useEffect(() => {
    onSavedRef.current = onSaved;
  }, [onSaved]);

  // The server's mappingVersion as of the last read or save: a save resolves
  // before the parent re-renders with its copy, and a write that follows it
  // (accepting a reading) must send the version that save produced.
  const serverVersionRef = useRef(resume.mappingVersion);
  useEffect(() => {
    serverVersionRef.current = resume.mappingVersion;
  }, [resume.mappingVersion]);
  const serverVersion = useCallback(() => serverVersionRef.current, []);

  const applyProcessedResume = useCallback((next: Resume) => {
    setMapping(next.mapping);
    setTitle(next.title);
    setIsPublic(next.isPublic);
    if (next.parseMode) setIntakeParseMode(next.parseMode);
    setProcessError('');
    setProcessRefreshPending(false);
    pendingProcessedResumeRef.current = null;
    serverVersionRef.current = next.mappingVersion;
    onSavedRef.current(next);
  }, []);

  /**
   * A server copy whose résumé text did not change (a reading waiting for
   * review, a dismissed reading): its status and metadata land, the editor's
   * fields — and any unsaved edits in them — stay as they are.
   */
  const adoptServerMeta = useCallback((next: Resume) => {
    if (next.parseMode) setIntakeParseMode(next.parseMode);
    setProcessError('');
    setProcessRefreshPending(false);
    pendingProcessedResumeRef.current = null;
    serverVersionRef.current = next.mappingVersion;
    onSavedRef.current(next);
  }, []);

  useEffect(() => {
    setMapping(resume.mapping);
    setTitle(resume.title);
    setIsPublic(resume.isPublic);
    setSaveError('');
    setSaveConflict(false);
    setCopyError('');
    setParseNoticeDismissedState(
      resume.parseStatus !== 'failed' &&
        resume.parseStatus !== 'processing' &&
        readParseNoticeDismissed(parseNoticeKey),
    );
    setProcessBusy(false);
    setProcessError('');
    setProcessRefreshPending(false);
    pendingProcessedResumeRef.current = null;
    setIntakeParseMode(resume.parseMode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resume.id]);

  useEffect(() => {
    if (resume.parseMode) setIntakeParseMode(resume.parseMode);
  }, [resume.parseMode]);

  // Renamed from outside (the switcher's card): follow it unless the title was
  // edited here, or the stale title would read as unsaved and the next save
  // (autosave) would undo the rename.
  const syncedTitleRef = useRef(resume.title);
  useEffect(() => {
    const previous = syncedTitleRef.current;
    syncedTitleRef.current = resume.title;
    if (previous !== resume.title) {
      setTitle((current) => (current === previous ? resume.title : current));
    }
  }, [resume.title]);

  const sparseStructure =
    (mapping.skills?.length ?? 0) === 0 && (mapping.experience?.length ?? 0) === 0;
  const isGuest = isGuestResumeId(resume.id);
  const {
    exporting,
    exportError,
    setExportError,
    exportingDocx,
    storageExporting,
    storageNotice,
    setStorageNotice,
    handleExport,
    handleExportDocx,
    handleStorageExport,
  } = useResumeExports({
    resumeId: resume.id,
    title,
    mapping,
    isGuest,
    readOnly,
    dirtyRef,
  });

  useEffect(() => {
    setExportError('');
    setStorageNotice('');
  }, [resume.id, setExportError, setStorageNotice]);

  const mutators = useMemo(() => createResumeMappingMutators(setMapping), []);
  const guestEmpty =
    isGuest && sparseStructure && !mapping.summary?.trim() && !mapping.contact?.name?.trim();
  const guestTextOnly = isGuest && sparseStructure && !guestEmpty;
  const canProcessResume = !readOnly && !isGuest;
  const basicDraft = intakeParseMode === 'basic' || (!intakeParseMode && sparseStructure);
  const recoverableParseStatus =
    resume.parseStatus === 'processing' ||
    resume.parseStatus === 'needs_review' ||
    resume.parseStatus === 'failed' ||
    basicDraft;
  const showParseNotice =
    !readOnly &&
    !parseNoticeDismissed &&
    (guestEmpty ||
      guestTextOnly ||
      resume.parseStatus === 'processing' ||
      resume.parseStatus === 'needs_review' ||
      resume.parseStatus === 'failed' ||
      basicDraft ||
      (sparseStructure && ['ai', 'python', 'hybrid'].includes(intakeParseMode ?? '')) ||
      (sparseStructure && !isGuest && !canUseAI && intakeParseMode !== 'ai'));

  // The baseline only changes on save; serializing it on every keystroke
  // doubled the per-keystroke cost of the dirty check. Both sides use sorted
  // keys: the saved copy comes back from jsonb with its keys reordered.
  const baselineMappingJson = useMemo(() => stableMappingJson(resume.mapping), [resume.mapping]);
  const mappingJson = useMemo(() => stableMappingJson(mapping), [mapping]);
  // What the last successful save sent, next to the server copy it produced:
  // if the server tidied the text (or the title), the editor still holds what
  // it accepted, and rewriting it under the caret would eat a typed space.
  const [accepted, setAccepted] = useState<{
    sent: string;
    server: string;
    sentTitle: string;
    serverTitle: string;
  } | null>(null);
  const isDirty = useMemo(
    () =>
      !readOnly &&
      ((title !== resume.title &&
        !(accepted && accepted.serverTitle === resume.title && accepted.sentTitle === title)) ||
        isPublic !== resume.isPublic ||
        (mapping !== resume.mapping &&
          mappingJson !== baselineMappingJson &&
          !(accepted && accepted.server === baselineMappingJson && accepted.sent === mappingJson))),
    [
      readOnly,
      title,
      isPublic,
      mapping,
      mappingJson,
      accepted,
      resume.title,
      resume.isPublic,
      resume.mapping,
      baselineMappingJson,
    ],
  );

  const quantStatus = useMemo(() => bulletQuantification(mapping), [mapping]);

  useEffect(() => {
    dirtyRef.current = isDirty;
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    if (isDirty) return;
    const pending = pendingProcessedResumeRef.current;
    if (pending) applyProcessedResume(pending);
  }, [applyProcessedResume, isDirty]);

  useEffect(() => {
    if (!canProcessResume || resume.parseStatus !== 'processing') return;
    let cancelled = false;
    let timer: number | undefined;
    // A background tab waits for the reader to come back instead of asking every few seconds.
    let parked = false;
    const poll = async () => {
      if (document.visibilityState === 'hidden') {
        parked = true;
        return;
      }
      const result = await getResumeResult(resume.id);
      if (cancelled) return;
      if (!result.ok) {
        setProcessError('Could not refresh processing status — retrying…');
        timer = window.setTimeout(() => void poll(), RESUME_PROCESS_POLL_MS);
        return;
      }
      setProcessError('');
      if (result.data.parseStatus === 'processing') {
        timer = window.setTimeout(() => void poll(), RESUME_PROCESS_POLL_MS);
        return;
      }
      // The reading waits for review instead of replacing the résumé: nothing
      // in the editor changes, so unsaved edits need no protecting.
      if (result.data.parseProposal) {
        adoptServerMeta(result.data);
        return;
      }
      if (dirtyRef.current) {
        pendingProcessedResumeRef.current = result.data;
        setProcessRefreshPending(true);
        return;
      }
      applyProcessedResume(result.data);
    };
    const onVisible = () => {
      if (!parked || document.visibilityState === 'hidden') return;
      parked = false;
      void poll();
    };
    timer = window.setTimeout(() => void poll(), RESUME_PROCESS_POLL_MS);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [
    adoptServerMeta,
    applyProcessedResume,
    canProcessResume,
    resume.id,
    resume.parseStatus,
    processPollNonce,
  ]);

  useEffect(() => {
    if (!isDirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isDirty]);

  const savedFlashTimerRef = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(savedFlashTimerRef.current), []);

  const persist = useCallback(
    async (source: ResumeMapping, overwrite = false) => {
      setBusy(true);
      setSaveError('');
      const cleanedMapping = mappingForSave(source);
      setMapping(cleanedMapping);
      let updated: Resume | null = null;
      let conflict = false;
      try {
        const patch = { title, mapping: cleanedMapping, isPublic };
        const version = overwrite ? undefined : serverVersionRef.current;
        const presOnly = Boolean(
          !persistResume &&
          !overwrite &&
          accepted &&
          title === accepted.serverTitle &&
          isPublic === resume.isPublic &&
          isPresentationOnlyChange(accepted.sent, cleanedMapping),
        );
        const result = persistResume
          ? { ok: true as const, resume: await persistResume(patch) }
          : await saveResumeOrPresentation(resume.id, patch, version, presOnly);
        updated = result.ok ? result.resume : null;
        conflict = !result.ok && result.conflict;
      } catch {
        updated = null;
      } finally {
        setBusy(false);
      }
      setSaveConflict(conflict);
      if (updated) {
        dirtyRef.current = false;
        serverVersionRef.current = updated.mappingVersion;
        setAccepted({
          sent: stableMappingJson(cleanedMapping),
          server: stableMappingJson(updated.mapping),
          sentTitle: title,
          serverTitle: updated.title,
        });
        pendingProcessedResumeRef.current = null;
        setProcessRefreshPending(false);
        if (updated.parseStatus === 'processing') setProcessPollNonce((n) => n + 1);
        onSaved(intakeParseMode ? { ...updated, parseMode: intakeParseMode } : updated);
        setSavedFlash(true);
        window.clearTimeout(savedFlashTimerRef.current);
        savedFlashTimerRef.current = window.setTimeout(() => setSavedFlash(false), 1800);
        return true;
      }
      setSaveError(conflict ? SAVE_CONFLICT : SAVE_FAILED);
      return false;
    },
    [resume.id, title, isPublic, onSaved, persistResume, intakeParseMode],
  );
  const save = useCallback(() => persist(mapping), [persist, mapping]);

  /**
   * Replaces the editor's résumé with a copy the server already holds (an
   * accepted reading). The new text is the saved baseline, so no autosave
   * follows it and it never reads as unsaved — even after jsonb reorders keys.
   */
  const adoptServerResume = useCallback(
    (next: Resume) => {
      const json = stableMappingJson(next.mapping);
      dirtyRef.current = false;
      setAccepted({ sent: json, server: json, sentTitle: next.title, serverTitle: next.title });
      applyProcessedResume(next);
    },
    [applyProcessedResume],
  );
  const reloadFromServer = useCallback(async () => {
    const fresh = await getResume(resume.id);
    if (!fresh) {
      setSaveError('Could not reload this résumé — try again.');
      return;
    }
    setSaveConflict(false);
    setSaveError('');
    adoptServerResume(fresh);
  }, [resume.id, adoptServerResume]);
  const overwriteServer = useCallback(() => persist(mapping, true), [persist, mapping]);
  /** Saves `next` as the résumé (an applied AI result) without waiting for a render. */
  const saveMapping = useCallback((next: ResumeMapping) => persist(next), [persist]);

  const proposalWaiting = Boolean(resume.parseProposal);
  const connectAi = useJobsConnectAIOptional();
  const handleProcessResume = useCallback(async () => {
    if (processBusy || !canProcessResume || !recoverableParseStatus) return;
    if (isDirty) {
      setProcessError('Save or discard your edits before re-parsing this résumé.');
      return;
    }
    if (
      proposalWaiting &&
      !(await requestConfirm({
        title: 'Read the file again?',
        body: 'A new reading is waiting for review — read the file again anyway?',
        confirmLabel: 'Read again',
        tone: 'primary',
      }))
    ) {
      return;
    }
    setProcessBusy(true);
    setProcessError('');
    try {
      const result = await processResume(resume.id);
      if (!result.ok) {
        const message = result.error || 'Could not re-parse this résumé — please try again.';
        setProcessError(message);
        if (connectAi && isOpenAIKeyError(message)) {
          connectAi.openConnectAi({
            reason: 'Connect your LLM provider to re-parse this résumé from its uploaded file.',
            onConnected: () => void handleProcessResume(),
          });
        }
        return;
      }
      // The fields stay editable while the request runs: edits typed meanwhile
      // keep their text, as the processing poll already protects them.
      if (dirtyRef.current) adoptServerMeta(result.resume);
      else applyProcessedResume(result.resume);
    } catch {
      setProcessError('Could not re-parse this résumé — please try again.');
    } finally {
      setProcessBusy(false);
    }
  }, [
    adoptServerMeta,
    applyProcessedResume,
    canProcessResume,
    connectAi,
    isDirty,
    processBusy,
    proposalWaiting,
    recoverableParseStatus,
    resume.id,
  ]);

  const handleCustomize = useCallback(async () => {
    if (
      isDirty &&
      !(await requestConfirm({
        title: 'Discard changes?',
        body: 'Discard unsaved changes and continue?',
        confirmLabel: 'Discard changes',
        cancelLabel: 'Keep editing',
      }))
    ) {
      return;
    }
    onCustomize?.();
  }, [isDirty, onCustomize]);

  const handleSaveAsCopy = useCallback(async () => {
    if (!onSaveAsCopy || copying) return;
    setCopying(true);
    setCopyError('');
    try {
      const res = await onSaveAsCopy();
      if (!res.ok) setCopyError(res.error || 'Could not create a copy — please try again.');
    } catch {
      setCopyError('Could not create a copy — please try again.');
    } finally {
      setCopying(false);
    }
  }, [onSaveAsCopy, copying]);

  const focusParseField = useCallback((fieldPath: string) => {
    const editor = editorFormRef.current;
    if (!editor) return;
    const field = editor.querySelector<HTMLElement>(`[data-resume-field="${fieldPath}"]`);
    const section =
      field?.closest<HTMLElement>('[data-resume-section]') ??
      editor.querySelector<HTMLElement>(`[data-resume-section="${fieldPath.split('.', 1)[0]}"]`);
    (section ?? field)?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    const focusTarget =
      field ??
      section?.querySelector<HTMLElement>(
        'input:not([disabled]), textarea:not([disabled]), button:not([disabled])',
      ) ??
      section;
    focusTarget?.focus({ preventScroll: true });
  }, []);

  const { syncingVault, syncVaultNotice, handleSyncToVault } = useResumeVaultSync(
    resume.id,
    readOnly,
    isGuest,
  );

  return {
    resume,
    readOnly,
    openSettings,
    openStorageSettings,
    canUseAI,
    canImproveBullets,
    mapping,
    setMapping,
    title,
    setTitle,
    isPublic,
    setIsPublic,
    busy,
    savedFlash,
    saveError,
    saveConflict,
    reloadFromServer,
    overwriteServer,
    copying,
    copyError,
    exporting,
    exportError,
    exportingDocx,
    storageExporting,
    storageNotice,
    parseNoticeDismissed,
    setParseNoticeDismissed,
    processBusy,
    processError,
    processRefreshPending,
    intakeParseMode,
    editorFormRef,
    sparseStructure,
    isGuest,
    guestEmpty,
    guestTextOnly,
    canProcessResume,
    recoverableParseStatus,
    showParseNotice,
    isDirty,
    /** Changes with every edit the save sends (title, visibility, résumé). */
    editRevision: `${isPublic ? 1 : 0}\u0000${title}\u0000${mappingJson}`,
    quantStatus,
    save,
    saveMapping,
    adoptServerResume,
    adoptServerMeta,
    serverVersion,
    handleProcessResume,
    handleCustomize,
    handleSaveAsCopy,
    handleExport,
    handleExportDocx,
    handleStorageExport,
    syncingVault,
    syncVaultNotice,
    handleSyncToVault,
    ...mutators,
    focusParseField,
    aiAccess,
    onSaveAsCopy,
    onCustomize,
  };
}

export type ResumeEditorState = ReturnType<typeof useResumeEditorState>;
