import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { track } from '@/lib/analytics/track';
import { requestConfirm } from '@/lib/chrome/confirmDialogStore';
import {
  closeEmployerJob,
  duplicateEmployerJob,
  listEmployerJobs,
  pauseEmployerJob,
  publishEmployerJob,
  type EmployerJob,
  type EmployerJobInput,
} from '@jobs/platform/api/employerApi';
import { jobsHref, searchJobPath } from '@jobs/jobsPaths';
import { compactError } from './employerUi';
import { editableJob, isNonTechRoleError, withApplicantCount } from './employerJobsHelpers';

interface UseEmployerJobMutationsArgs {
  organizationId: string;
  jobs: EmployerJob[];
  editingId: string | null;
  dirty: boolean;
  unsavedChoice: null | 'leave' | 'pause' | 'close';
  editorSession: MutableRefObject<number>;
  editRevision: MutableRefObject<number>;
  saveInFlight: MutableRefObject<boolean>;
  lifecycleInFlight: MutableRefObject<boolean>;
  jobsRevisionRef: MutableRefObject<number>;
  setJobs: Dispatch<SetStateAction<EmployerJob[]>>;
  setEditor: Dispatch<SetStateAction<EmployerJobInput | null>>;
  setEditingId: Dispatch<SetStateAction<string | null>>;
  setEditingVersion: Dispatch<SetStateAction<number | null>>;
  setDirty: Dispatch<SetStateAction<boolean>>;
  setConflict: Dispatch<SetStateAction<boolean>>;
  setSaveState: Dispatch<SetStateAction<'idle' | 'saving' | 'saved' | 'error'>>;
  setSaveError: Dispatch<SetStateAction<string>>;
  setRoleError: Dispatch<SetStateAction<string>>;
  setActioning: Dispatch<SetStateAction<string>>;
  setListActionError: Dispatch<SetStateAction<string>>;
  setCopiedJobId: Dispatch<SetStateAction<string>>;
  setExiting: Dispatch<SetStateAction<boolean>>;
  setUnsavedChoice: Dispatch<SetStateAction<null | 'leave' | 'pause' | 'close'>>;
  load: () => Promise<void>;
  startEditing: (job: EmployerJob) => void;
  saveNow: () => Promise<EmployerJob | null>;
}

/** Publish, pause, close, duplicate, conflict resolution, and public-link actions for roles. */
export function useEmployerJobMutations({
  organizationId,
  jobs,
  editingId,
  dirty,
  unsavedChoice,
  editorSession,
  editRevision,
  saveInFlight,
  lifecycleInFlight,
  jobsRevisionRef,
  setJobs,
  setEditor,
  setEditingId,
  setEditingVersion,
  setDirty,
  setConflict,
  setSaveState,
  setSaveError,
  setRoleError,
  setActioning,
  setListActionError,
  setCopiedJobId,
  setExiting,
  setUnsavedChoice,
  load,
  startEditing,
  saveNow,
}: UseEmployerJobMutationsArgs) {
  async function reloadConflictedJob() {
    if (!editingId || saveInFlight.current || lifecycleInFlight.current) return;
    setSaveState('saving');
    setSaveError('');
    try {
      const nextJobs = await listEmployerJobs(organizationId);
      const latest = nextJobs.find((job) => job.id === editingId);
      jobsRevisionRef.current += 1;
      setJobs(nextJobs);
      if (!latest) {
        editorSession.current += 1;
        setEditor(null);
        setDirty(false);
        setConflict(false);
        return;
      }
      startEditing(latest);
    } catch (nextError) {
      setSaveState('error');
      setSaveError(compactError(nextError));
    }
  }

  function discardConflictedJob() {
    editorSession.current += 1;
    setEditor(null);
    setEditingId(null);
    setEditingVersion(null);
    setDirty(false);
    setConflict(false);
    setSaveState('idle');
    setSaveError('');
    void load();
  }

  async function runAction(action: 'publish' | 'pause' | 'close', unsaved?: 'save' | 'discard') {
    if (lifecycleInFlight.current) return;
    if (action !== 'publish' && dirty && editingId && !unsaved) {
      setUnsavedChoice(action);
      return;
    }
    if (
      action === 'close' &&
      !unsaved &&
      !(await requestConfirm({
        title: 'Close this role?',
        body: 'Close this role? Existing applications are kept.',
        confirmLabel: 'Close role',
      }))
    ) {
      return;
    }
    const session = editorSession.current;
    const revision = editRevision.current;
    lifecycleInFlight.current = true;
    setActioning(action);
    setSaveError('');
    try {
      const saved =
        unsaved !== 'discard' && (dirty || !editingId)
          ? await saveNow()
          : jobs.find((job) => job.id === editingId);
      if (session !== editorSession.current) return;
      if (!saved) {
        setSaveError('Save the latest draft successfully before changing its publishing status.');
        return;
      }
      if (revision !== editRevision.current) {
        setSaveError('Newer edits are still unsaved. Save them before changing role status.');
        return;
      }
      const id = saved.id;
      const next =
        action === 'publish'
          ? await publishEmployerJob(organizationId, id)
          : action === 'pause'
            ? await pauseEmployerJob(organizationId, id)
            : await closeEmployerJob(organizationId, id);
      jobsRevisionRef.current += 1;
      setJobs((current) =>
        current.map((job) => (job.id === next.id ? withApplicantCount(next, job) : job)),
      );
      if (action === 'publish') track('jobs_posting_publish');
      if (session !== editorSession.current) return;
      if (revision !== editRevision.current) {
        setEditingVersion(next.version);
        setSaveState('idle');
        setSaveError('Role status changed, but newer editor changes still need to be saved.');
        return;
      }
      setEditor(editableJob(next));
      setEditingVersion(next.version);
      setDirty(false);
      setSaveState('saved');
    } catch (nextError) {
      if (session === editorSession.current) {
        if (isNonTechRoleError(nextError)) setRoleError(nextError.message);
        else setSaveError(compactError(nextError));
      }
    } finally {
      lifecycleInFlight.current = false;
      setActioning((current) => (current === action ? '' : current));
    }
  }

  async function duplicate(job: EmployerJob) {
    if (lifecycleInFlight.current) return;
    lifecycleInFlight.current = true;
    const session = editorSession.current;
    setActioning(`duplicate:${job.id}`);
    setListActionError('');
    try {
      const copy = await duplicateEmployerJob(organizationId, job.id);
      jobsRevisionRef.current += 1;
      setJobs((current) => [{ ...copy, applicantCount: copy.applicantCount ?? 0 }, ...current]);
      if (session === editorSession.current) startEditing(copy);
    } catch (nextError) {
      setListActionError(compactError(nextError));
    } finally {
      lifecycleInFlight.current = false;
      setActioning((current) => (current === `duplicate:${job.id}` ? '' : current));
    }
  }

  async function copyPublicLink(job: EmployerJob) {
    if (!job.catalogJobId) {
      setListActionError('The public role link is not available until publishing finishes.');
      return;
    }
    const url = new URL(jobsHref(searchJobPath(job.catalogJobId)), window.location.origin);
    setListActionError('');
    try {
      await navigator.clipboard.writeText(url.toString());
      setCopiedJobId(job.id);
      window.setTimeout(
        () => setCopiedJobId((current) => (current === job.id ? '' : current)),
        2_000,
      );
    } catch {
      setListActionError(
        'Could not copy the public role link. Copy it from the published role page instead.',
      );
    }
  }

  async function resolveUnsaved(choice: 'save' | 'discard' | 'cancel') {
    const pending = unsavedChoice;
    setUnsavedChoice(null);
    if (!pending || choice === 'cancel') return;
    if (choice === 'discard') {
      const saved = jobs.find((job) => job.id === editingId);
      if (pending === 'leave' || !saved) {
        editorSession.current += 1;
        setEditor(null);
        setDirty(false);
        return;
      }
      startEditing(saved);
      await runAction(pending, 'discard');
      return;
    }
    if (pending === 'leave') {
      setExiting(true);
      const saved = await saveNow();
      setExiting(false);
      if (!saved) return;
      editorSession.current += 1;
      setEditor(null);
      setDirty(false);
      return;
    }
    await runAction(pending, 'save');
  }

  return {
    reloadConflictedJob,
    discardConflictedJob,
    runAction,
    duplicate,
    copyPublicLink,
    resolveUnsaved,
  };
}
