import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import { confirmDiscard as askToDiscard } from '@jobs/hooks/confirmDiscard';
import {
  deleteGuestResume,
  deleteGuestResumeFile,
  getGuestResumeAsApi,
  isGuestResumeId,
  localResumeToApi,
  updateGuestResume,
} from '@jobs/store/guestPersistence';
import {
  createResumeSnapshot,
  deleteResume,
  downloadResumeSource,
  getResumeResult,
  restoreResume,
  updateResume,
  type Resume,
  type ResumeMapping,
  type ResumeSummary,
} from './data/resumesApi';
import { addSnapshot, forgetResumeHistory } from './history/resumeHistory';
import { blankSource, copySourceOf, createOwnedResume } from './library/createOwnedResume';
import type { RoleBlueprint } from './library/roleBlueprints';
import { summaryOf } from './library/resumeSummary';
import { restoreErrorCopy } from './library/useResumeSourceLimit';
import { forgetTargetJob } from './studio/targetJob';
import type { ResumeDeleteTarget, ResumeStudioView } from './useResumeStudioRouting';

const COPY_FAILED = 'Could not create a copy — please try again.';
const COPY_SOURCE_MISSING = 'Could not open this résumé to copy it — please try again.';

export function useResumeCrudActions({
  useLocalResumes,
  atResumeLimit,
  limitReachedCopy,
  sourceLimit,
  setResumes,
  activeResume,
  activeResumeRef,
  editorDirtyRef,
  focusedResumeCacheRef,
  failedOpenIdsRef,
  pendingLeaveMessage,
  discardPendingChanges,
  refreshHeldResume,
  handleUploaded,
  setOpenError,
  syncResumeSearch,
  deletedResumes,
  toast,
}: {
  useLocalResumes: boolean;
  atResumeLimit: boolean;
  limitReachedCopy: string;
  sourceLimit: number;
  setResumes: Dispatch<SetStateAction<ResumeSummary[]>>;
  activeResume: Resume | null;
  activeResumeRef: MutableRefObject<Resume | null>;
  editorDirtyRef: MutableRefObject<boolean>;
  focusedResumeCacheRef: MutableRefObject<Resume | null>;
  failedOpenIdsRef: MutableRefObject<Set<string>>;
  pendingLeaveMessage: () => string | null;
  discardPendingChanges: () => void;
  refreshHeldResume: (next: Resume) => void;
  handleUploaded: (resume: Resume) => void;
  setOpenError: (message: string) => void;
  syncResumeSearch: (
    opts: { view: ResumeStudioView; resumeId?: string; q?: string },
    nav?: { replace?: boolean },
  ) => void;
  deletedResumes: { refresh: () => Promise<void>; remove: (id: string) => void };
  toast: (message: string, tone: 'good' | 'bad' | 'info') => void;
}) {
  const [deleteTarget, setDeleteTarget] = useState<ResumeDeleteTarget | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [deleteSuccess, setDeleteSuccess] = useState('');
  // The résumé the success notice can bring back (account résumés only).
  const [deleteUndo, setDeleteUndo] = useState<ResumeDeleteTarget | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  // A failed Restore in Recently deleted is said there, beside its button.
  const [trashError, setTrashError] = useState('');
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);
  const [creatingBlank, setCreatingBlank] = useState(false);
  const [updateTarget, setUpdateTarget] = useState<{ resume: Resume; file?: File } | null>(null);
  const deleteSuccessRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (deleteTarget || !deleteSuccess) return;
    deleteSuccessRef.current?.focus();
    const frame = window.requestAnimationFrame(() => {
      deleteSuccessRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [deleteSuccess, deleteTarget]);

  const startBlankResume = async (blueprint?: RoleBlueprint) => {
    if (creatingBlank || atResumeLimit) return;
    // Ask before the new résumé takes a slot, not after; discard only once it exists.
    const leaveMessage = pendingLeaveMessage();
    if (leaveMessage && !(await askToDiscard(leaveMessage))) {
      return;
    }
    setOpenError('');
    setCreatingBlank(true);
    const source = blueprint
      ? {
          title: blueprint.title,
          originalFilename: '',
          contentType: 'text/plain',
          mapping: blueprint.mapping,
        }
      : blankSource();
    const res = await createOwnedResume(
      source,
      useLocalResumes,
      'Could not create your résumé — please try again.',
    );
    setCreatingBlank(false);
    if (res.ok) {
      if (leaveMessage) discardPendingChanges();
      handleUploaded(res.resume);
    } else setOpenError(res.error);
  };

  const branchSnapshotToSlot = async (snapshot: { title: string; mapping: ResumeMapping }) => {
    if (atResumeLimit) {
      setOpenError(limitReachedCopy);
      return;
    }
    const res = await createOwnedResume(
      {
        title: snapshot.title.slice(0, 120),
        originalFilename: '',
        contentType: 'text/plain',
        mapping: snapshot.mapping,
      },
      useLocalResumes,
      COPY_FAILED,
    );
    if (res.ok) handleUploaded(res.resume);
    else setOpenError(res.error);
  };

  const openUpdateFromFile = async (summary: ResumeSummary, file?: File) => {
    setOpenError('');
    let full: Resume | null = null;
    if (useLocalResumes && isGuestResumeId(summary.id)) {
      full = getGuestResumeAsApi(summary.id);
    } else {
      const res = await getResumeResult(summary.id);
      if (res.ok) full = res.data;
      else setOpenError(res.error || COPY_SOURCE_MISSING);
    }
    if (full) setUpdateTarget({ resume: full, ...(file ? { file } : {}) });
  };

  const applyHubUpdateMerge = async (nextMapping: ResumeMapping, sourceName: string) => {
    if (!updateTarget) return;
    const targetResume = updateTarget.resume;
    addSnapshot(targetResume.id, {
      kind: 'import',
      label: `Before importing ${sourceName}`,
      title: targetResume.title,
      mapping: targetResume.mapping,
    });
    if (useLocalResumes && isGuestResumeId(targetResume.id)) {
      const updated = updateGuestResume(targetResume.id, {
        title: targetResume.title,
        mapping: nextMapping,
        isPublic: targetResume.isPublic,
      });
      if (updated) {
        const api = localResumeToApi(updated);
        setResumes((prev) => prev.map((s) => (s.id === api.id ? summaryOf(api) : s)));
        refreshHeldResume(api);
        toast(`Merged sections from ${sourceName}. Previous version saved in History.`, 'good');
      }
      return;
    }
    void createResumeSnapshot(targetResume.id, {
      title: targetResume.title,
      label: `Before importing ${sourceName}`,
      kind: 'import',
      mapping: targetResume.mapping,
    });
    const saved = await updateResume(targetResume.id, {
      title: targetResume.title,
      mapping: nextMapping,
      isPublic: targetResume.isPublic,
    });
    if (saved) {
      setResumes((prev) => prev.map((s) => (s.id === saved.id ? summaryOf(saved) : s)));
      refreshHeldResume(saved);
      toast(`Merged sections from ${sourceName}. Previous version saved in History.`, 'good');
    } else {
      toast('Could not save merged résumé — please try again.', 'bad');
    }
  };

  const saveAsMyCopy = async (): Promise<{ ok: boolean; error?: string }> => {
    if (!activeResume) return { ok: false, error: 'No résumé selected.' };
    if (atResumeLimit) return { ok: false, error: limitReachedCopy };
    const res = await createOwnedResume(copySourceOf(activeResume), useLocalResumes, COPY_FAILED);
    if (!res.ok) return res;
    handleUploaded(res.resume);
    return { ok: true };
  };

  const renameResume = useCallback(
    async (summary: ResumeSummary, nextTitle: string): Promise<boolean> => {
      const trimmed = nextTitle.trim();
      if (!trimmed || trimmed === summary.title) return true;
      try {
        if (useLocalResumes && isGuestResumeId(summary.id)) {
          const updated = updateGuestResume(summary.id, { title: trimmed });
          if (!updated) return false;
          const api = localResumeToApi(updated);
          setResumes((prev) => prev.map((s) => (s.id === api.id ? summaryOf(api) : s)));
          refreshHeldResume(api);
          return true;
        }
        const updated = await updateResume(summary.id, { title: trimmed });
        if (!updated) return false;
        setResumes((prev) => prev.map((s) => (s.id === updated.id ? summaryOf(updated) : s)));
        refreshHeldResume(updated);
        return true;
      } catch {
        return false;
      }
    },
    [refreshHeldResume, setResumes, useLocalResumes],
  );

  const duplicateResume = async (summary: ResumeSummary) => {
    if (duplicatingId) return;
    setOpenError('');
    if (atResumeLimit) {
      setOpenError(limitReachedCopy);
      return;
    }
    setDuplicatingId(summary.id);
    try {
      let source: Resume | null;
      if (useLocalResumes) {
        source = getGuestResumeAsApi(summary.id);
      } else {
        const full = await getResumeResult(summary.id);
        if (!full.ok) {
          setOpenError(full.error || COPY_SOURCE_MISSING);
          return;
        }
        source = full.data;
      }
      if (!source) {
        setOpenError(COPY_SOURCE_MISSING);
        return;
      }
      const res = await createOwnedResume(copySourceOf(source), useLocalResumes, COPY_FAILED);
      if (res.ok) handleUploaded(res.resume);
      else setOpenError(res.error);
    } finally {
      setDuplicatingId(null);
    }
  };

  /** After deleting the open résumé, return to the library. */
  const leaveDeletedResume = (id: string) => {
    if (activeResumeRef.current?.id !== id) return;
    editorDirtyRef.current = false;
    focusedResumeCacheRef.current = null;
    syncResumeSearch({ view: 'hub' }, { replace: true });
  };

  const confirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setDeleteError('');
    try {
      const deletingLocal = useLocalResumes && isGuestResumeId(deleteTarget.id);
      if (deletingLocal) {
        // Drop the record first: a leftover metadata row renders as a broken card,
        // while a leftover on-device file is only unreferenced bytes we clean up
        // best-effort afterwards.
        const recordDeleted = deleteGuestResume(deleteTarget.id);
        if (!recordDeleted) {
          setDeleteError('Could not delete — please try again.');
          return;
        }
        const fileDeleted = await deleteGuestResumeFile(deleteTarget.id);
        forgetResumeHistory(deleteTarget.id);
        forgetTargetJob(deleteTarget.id);
        setResumes((prev) => prev.filter((r) => r.id !== deleteTarget.id));
        setDeleteSuccess(
          fileDeleted
            ? `${deleteTarget.title} deleted.`
            : `${deleteTarget.title} deleted. Some stored file data may remain on this device.`,
        );
        leaveDeletedResume(deleteTarget.id);
        setDeleteTarget(null);
        return;
      }
      const ok = await deleteResume(deleteTarget.id);
      if (!ok) {
        setDeleteError('Could not delete — please try again.');
        return;
      }
      // The account keeps it (and its history) for the restore window, so its
      // on-device draft and target job stay too, for Undo to bring back whole.
      setResumes((prev) => prev.filter((r) => r.id !== deleteTarget.id));
      setDeleteSuccess(`${deleteTarget.title} deleted.`);
      setDeleteUndo(deleteTarget);
      leaveDeletedResume(deleteTarget.id);
      setDeleteTarget(null);
      void deletedResumes.refresh();
    } catch {
      setDeleteError('Could not delete — please try again.');
    } finally {
      setDeleting(false);
    }
  };

  /** Undo on the deletion notice, or Restore in Recently deleted (`fromTrash`). */
  const restoreDeleted = async (target: ResumeDeleteTarget, fromTrash = false) => {
    if (restoringId) return;
    setRestoringId(target.id);
    setOpenError('');
    setTrashError('');
    try {
      const res = await restoreResume(target.id);
      if (res.ok) {
        failedOpenIdsRef.current.delete(target.id);
        setResumes((prev) => [summaryOf(res.data), ...prev.filter((r) => r.id !== target.id)]);
        deletedResumes.remove(target.id);
        setDeleteUndo(null);
        setDeleteSuccess(`${target.title} restored.`);
        return;
      }
      setDeleteUndo(null);
      setDeleteSuccess('');
      if (fromTrash) setTrashError(restoreErrorCopy(res, target.title, sourceLimit));
      else setOpenError(restoreErrorCopy(res, target.title, sourceLimit));
      if (res.status === 404) void deletedResumes.refresh();
    } finally {
      setRestoringId(null);
    }
  };

  const dismissDeleteNotice = () => {
    setDeleteSuccess('');
    setDeleteUndo(null);
    setTrashError('');
  };

  const handleDownloadSource = async (summary: ResumeSummary) => {
    setOpenError('');
    const result = await downloadResumeSource(summary.id, summary.originalFilename);
    if (!result.ok) setOpenError(result.error);
  };

  return {
    deleteTarget,
    setDeleteTarget,
    deleting,
    deleteError,
    setDeleteError,
    deleteSuccess,
    deleteSuccessRef,
    deleteUndo,
    restoringId,
    trashError,
    duplicatingId,
    creatingBlank,
    updateTarget,
    setUpdateTarget,
    startBlankResume,
    branchSnapshotToSlot,
    openUpdateFromFile,
    applyHubUpdateMerge,
    saveAsMyCopy,
    renameResume,
    duplicateResume,
    confirmDelete,
    restoreDeleted,
    dismissDeleteNotice,
    handleDownloadSource,
  };
}
