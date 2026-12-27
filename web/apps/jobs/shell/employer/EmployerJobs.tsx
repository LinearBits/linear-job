import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { requestConfirm } from '@/lib/chrome/confirmDialogStore';
import { confirmDiscard, isDiscarding } from '@jobs/hooks/confirmDiscard';
import { useUnsavedGuard } from '@jobs/hooks/useUnsavedGuard';
import { useMediaQuery } from '@/lib/utils/useMediaQuery';
import {
  EmployerApiError,
  createEmployerJob,
  listEmployerJobs,
  updateEmployerJob,
  type EmployerJob,
  type EmployerJobInput,
  type EmployerOrganization,
} from '@jobs/platform/api/employerApi';
import { STORAGE_KEYS } from '@jobs/store/storageKeys';
import { writeSessionDraft } from '@jobs/lib/persistence/sessionDraft';
import { compactError, isVerified } from './employerUi';
import type { EmployerWorkspaceRoute } from './types';
import { assessJobQuality } from './employerIntelligence';
import {
  EMPTY_JOB,
  JOBS_PAGE_SIZE,
  NEW_ROLE,
  editableJob,
  isNonTechRoleError,
  jobEditorProblem,
  readStoredEmployerJobDraft,
  salaryProblem,
  salaryWarning,
  withApplicantCount,
} from './employerJobsHelpers';
import { useEmployerJobMutations } from './useEmployerJobMutations';
import { EmployerJobEditorView } from './EmployerJobEditorView';
import { EmployerJobsListView } from './EmployerJobsListView';

export { NEW_ROLE, jobEditorProblem, salaryProblem, salaryWarning };

export function EmployerJobs({
  organization,
  refreshVersion = 0,
  onDirtyChange,
  onRouteChange,
  openJobId = '',
  onReviewCandidates,
}: {
  organization: EmployerOrganization;
  refreshVersion?: number;
  onDirtyChange?: (dirty: boolean) => void;
  onRouteChange?: (route: EmployerWorkspaceRoute) => void;
  /** Opens this role in the editor once the list has loaded. */
  openJobId?: string;
  /** Shows the candidates who applied to one role. */
  onReviewCandidates?: (jobId: string) => void;
}) {
  const organizationVerified = isVerified(organization);
  // Autofocusing the title on every editor open pops the on-screen keyboard on
  // touch devices; reserve it for new drafts on precise pointers.
  const coarsePointer = useMediaQuery('(pointer: coarse)');
  const canPublish =
    organization.currentUserRole === 'owner' ||
    organization.currentUserRole === 'admin' ||
    organization.currentUserRole === 'recruiter';
  const [jobs, setJobs] = useState<EmployerJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [editor, setEditor] = useState<EmployerJobInput | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveError, setSaveError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [draftRestored, setDraftRestored] = useState(false);
  const [actioning, setActioning] = useState('');
  const [skillsText, setSkillsText] = useState('');
  const [benefitsText, setBenefitsText] = useState('');
  const [questionsText, setQuestionsText] = useState('');
  const [editingVersion, setEditingVersion] = useState<number | null>(null);
  const [exiting, setExiting] = useState(false);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | EmployerJob['status']>('all');
  const [sortBy, setSortBy] = useState<'updated' | 'applicants' | 'title'>('updated');
  const [copiedJobId, setCopiedJobId] = useState('');
  const [listActionError, setListActionError] = useState('');
  const [page, setPage] = useState(0);
  const [roleError, setRoleError] = useState('');
  const [templateOpen, setTemplateOpen] = useState<string | null>(null);
  // Leaving, pausing or closing with unsaved edits asks first: save, discard or stay.
  const [unsavedChoice, setUnsavedChoice] = useState<null | 'leave' | 'pause' | 'close'>(null);
  const unsavedPromptRef = useRef<HTMLButtonElement>(null);
  const unsavedTitleId = useId();
  const editRevision = useRef(0);
  const editorSession = useRef(0);
  const saveInFlight = useRef(false);
  const lifecycleInFlight = useRef(false);
  const loadRequestRef = useRef(0);
  const hasLoadedRef = useRef(false);
  const jobsRevisionRef = useRef(0);
  const draftIdempotencyKey = useRef('');
  const salaryErrorId = useId();

  const load = useCallback(async () => {
    const requestId = ++loadRequestRef.current;
    const revision = jobsRevisionRef.current;
    // Only the first load swaps the list for a skeleton; live refreshes keep it on screen.
    if (hasLoadedRef.current) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const next = await listEmployerJobs(organization.id);
      if (requestId === loadRequestRef.current && revision === jobsRevisionRef.current) {
        setJobs(next);
      }
      if (requestId === loadRequestRef.current) hasLoadedRef.current = true;
    } catch (nextError) {
      if (requestId === loadRequestRef.current) setError(compactError(nextError));
    } finally {
      if (requestId === loadRequestRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [organization.id]);

  useEffect(() => {
    void load();
  }, [load, refreshVersion]);

  useEffect(() => {
    const stored = readStoredEmployerJobDraft(organization.id);
    if (stored) {
      editorSession.current += 1;
      editRevision.current = Math.max(1, stored.revision);
      draftIdempotencyKey.current = stored.idempotencyKey;
      setEditor(stored.editor);
      setEditingId(stored.editingId);
      setEditingVersion(stored.editingVersion);
      setSkillsText(stored.skillsText);
      setBenefitsText(stored.benefitsText);
      setQuestionsText(stored.questionsText);
      setDirty(true);
      setSaveState('idle');
    }
    setDraftRestored(true);
  }, [organization.id]);

  // Discarded on the way to another page: nothing comes back with this one.
  useEffect(
    () => () => {
      const key = STORAGE_KEYS.EMPLOYER_JOB_DRAFT(organization.id);
      if (isDiscarding()) writeSessionDraft(key, false, null);
    },
    [organization.id],
  );

  useEffect(() => {
    if (!draftRestored) return;
    writeSessionDraft(STORAGE_KEYS.EMPLOYER_JOB_DRAFT(organization.id), Boolean(editor && dirty), {
      editor: editor!,
      editingId,
      editingVersion,
      skillsText,
      benefitsText,
      questionsText,
      revision: editRevision.current,
      idempotencyKey: draftIdempotencyKey.current,
    });
  }, [
    benefitsText,
    dirty,
    draftRestored,
    editingId,
    editingVersion,
    editor,
    organization.id,
    questionsText,
    skillsText,
  ]);

  useEffect(() => {
    onDirtyChange?.(Boolean(editor && dirty));
  }, [dirty, editor, onDirtyChange]);

  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  useUnsavedGuard(Boolean(editor && dirty));

  useEffect(() => {
    setPage(0);
  }, [query, statusFilter, sortBy]);

  /** The comma and line lists are typed as text, so they follow every whole-post change. */
  function showInEditor(job: EmployerJobInput) {
    editRevision.current += 1;
    setEditor(job);
    setSkillsText(job.skills.join(', '));
    setBenefitsText(job.benefits.join(', '));
    setQuestionsText(job.screeningQuestions.map((item) => item.question).join('\n'));
  }

  function startDraft() {
    editorSession.current += 1;
    draftIdempotencyKey.current =
      typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `job-draft-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    showInEditor({ ...EMPTY_JOB, skills: [], benefits: [], screeningQuestions: [] });
    setTemplateOpen(null);
    setEditingId(null);
    setEditingVersion(null);
    setDirty(false);
    setSaveState('idle');
    setSaveError('');
    setRoleError('');
    setConflict(false);
    setListActionError('');
  }

  function startFromTemplate(templateId: string) {
    startDraft();
    setTemplateOpen(templateId);
  }

  /** Returns an undo that does nothing once another role is open. */
  function fillFromTemplate(next: EmployerJobInput): () => void {
    const session = editorSession.current;
    const before = editor;
    const show = (job: EmployerJobInput) => {
      showInEditor(job);
      setRoleError('');
      setDirty(true);
      setSaveState((current) => (conflict || current === 'saving' ? current : 'idle'));
    };
    show(next);
    return () => {
      if (before && session === editorSession.current) show(before);
    };
  }

  function startEditing(job: EmployerJob) {
    editorSession.current += 1;
    draftIdempotencyKey.current = '';
    showInEditor(editableJob(job));
    setTemplateOpen(null);
    setEditingId(job.id);
    setEditingVersion(job.version);
    setDirty(false);
    setSaveState('saved');
    setSaveError('');
    setRoleError('');
    setConflict(false);
    setListActionError('');
  }

  async function closeEditor() {
    if (exiting || lifecycleInFlight.current) return;
    if (conflict) {
      setSaveError('Reload the latest role or discard this conflicted draft before leaving.');
      return;
    }
    if (saveInFlight.current) {
      setSaveError('Wait for the current draft save to finish before leaving.');
      return;
    }
    const problem = editor ? jobEditorProblem(editor) : '';
    if (dirty && !editor?.title.trim()) {
      if (
        !(await requestConfirm({
          title: 'Discard draft?',
          body: 'Discard this untitled draft?',
          confirmLabel: 'Discard draft',
          cancelLabel: 'Keep editing',
        }))
      ) {
        return;
      }
    } else if (dirty && problem) {
      if (
        !(await confirmDiscard(`${problem}\n\nLeave and lose the changes that have not saved?`))
      ) {
        return;
      }
    } else if (dirty) {
      const live = jobs.some((job) => job.id === editingId && job.status === 'published');
      if (live) {
        setUnsavedChoice('leave');
        return;
      }
      setExiting(true);
      const saved = await saveNow();
      setExiting(false);
      if (!saved) return;
    }
    editorSession.current += 1;
    setEditor(null);
    setDirty(false);
  }

  function update<K extends keyof EmployerJobInput>(key: K, value: EmployerJobInput[K]) {
    if (key === 'title' || key === 'department') setRoleError('');
    editRevision.current += 1;
    setEditor((current) => (current ? { ...current, [key]: value } : current));
    setDirty(true);
    setSaveState((current) => (conflict || current === 'saving' ? current : 'idle'));
  }

  const saveNow = useCallback(async (): Promise<EmployerJob | null> => {
    if (!editor || !editor.title.trim() || saveInFlight.current || conflict) return null;
    const problem = jobEditorProblem(editor);
    if (problem) {
      setSaveState('error');
      setSaveError(problem);
      return null;
    }
    const session = editorSession.current;
    const revision = editRevision.current;
    saveInFlight.current = true;
    setSaveState('saving');
    setSaveError('');
    setRoleError('');
    try {
      const saved = editingId
        ? await updateEmployerJob(organization.id, editingId, editor, editingVersion ?? 1)
        : await createEmployerJob(
            organization.id,
            editor,
            draftIdempotencyKey.current || undefined,
          );
      jobsRevisionRef.current += 1;
      setJobs((current) => {
        const present = current.some((job) => job.id === saved.id);
        return present
          ? current.map((job) => (job.id === saved.id ? withApplicantCount(saved, job) : job))
          : [{ ...saved, applicantCount: saved.applicantCount ?? 0 }, ...current];
      });
      if (session !== editorSession.current) return null;
      setEditingId(saved.id);
      setEditingVersion(saved.version ?? 1);
      setConflict(false);
      if (revision === editRevision.current) {
        setDirty(false);
        setSaveState('saved');
      } else {
        setSaveState('idle');
      }
      return saved;
    } catch (nextError) {
      if (
        nextError instanceof EmployerApiError &&
        nextError.status === 409 &&
        session === editorSession.current
      ) {
        setConflict(true);
        setSaveState('error');
        setSaveError(
          'This role changed in another session. Reload the latest version or discard your local draft.',
        );
      } else if (session === editorSession.current && isNonTechRoleError(nextError)) {
        setSaveState('error');
        setRoleError(nextError.message);
      } else if (session === editorSession.current && revision === editRevision.current) {
        setSaveState('error');
        setSaveError(compactError(nextError));
      } else if (session === editorSession.current) {
        setSaveState('idle');
      }
      return null;
    } finally {
      saveInFlight.current = false;
    }
  }, [conflict, editingId, editingVersion, editor, organization.id]);

  // A published role's edits go live the moment they save, so they wait for an
  // explicit Save instead of autosaving half-typed text to candidates. A role
  // not in the list yet (a draft restored before the roles load, or a failed
  // load) counts as live: only a role known to be unpublished autosaves.
  const editingLiveRole =
    Boolean(editingId) && !jobs.some((job) => job.id === editingId && job.status !== 'published');

  useEffect(() => {
    if (!dirty || !editor?.title.trim() || saveState !== 'idle' || conflict) return;
    if (editingLiveRole) return;
    // A range the server would refuse waits for the fix instead of failing every second.
    if (jobEditorProblem(editor)) return;
    let timer = 0;
    const wait = () => {
      timer = window.setTimeout(() => (isDiscarding() ? wait() : void saveNow()), 1_000);
    };
    wait();
    return () => window.clearTimeout(timer);
  }, [conflict, dirty, editingLiveRole, editor, saveNow, saveState]);

  const {
    reloadConflictedJob,
    discardConflictedJob,
    runAction,
    duplicate,
    copyPublicLink,
    resolveUnsaved,
  } = useEmployerJobMutations({
    organizationId: organization.id,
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
  });

  useEffect(() => {
    if (unsavedChoice) unsavedPromptRef.current?.focus();
  }, [unsavedChoice]);

  // Opened from Overview: edit that role as soon as the list has it. A draft
  // restored from this session wins; it is the work in progress.
  const openedJobRef = useRef('');
  useEffect(() => {
    if (!openJobId || loading || openedJobRef.current === openJobId) return;
    if (openJobId === NEW_ROLE) {
      // "Post a role" from elsewhere opens a blank draft, unless a restored one is open.
      openedJobRef.current = openJobId;
      if (!editor) startDraft();
      return;
    }
    const job = jobs.find((item) => item.id === openJobId);
    if (!job) return;
    openedJobRef.current = openJobId;
    if (!editor) startEditing(job);
  });

  const currentJob = useMemo(
    () => jobs.find((job) => job.id === editingId) ?? null,
    [editingId, jobs],
  );
  const quality = useMemo(() => (editor ? assessJobQuality(editor) : null), [editor]);
  const visibleJobs = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return jobs
      .filter((job) => statusFilter === 'all' || job.status === statusFilter)
      .filter(
        (job) =>
          !normalized ||
          [job.title, job.department, job.location]
            .filter(Boolean)
            .some((value) => value?.toLowerCase().includes(normalized)),
      )
      .sort((left, right) => {
        if (sortBy === 'title') return left.title.localeCompare(right.title);
        if (sortBy === 'applicants') {
          return (right.applicantCount ?? 0) - (left.applicantCount ?? 0);
        }
        return (right.updatedAt ?? '').localeCompare(left.updatedAt ?? '');
      });
  }, [jobs, query, sortBy, statusFilter]);
  const pageCount = Math.ceil(visibleJobs.length / JOBS_PAGE_SIZE);
  // Publishing or deleting the last role on the last page shrinks the list
  // under the page index: slice the page the pager shows, not an empty one.
  const currentPage = Math.min(page, Math.max(0, pageCount - 1));
  const shownJobs = visibleJobs.slice(
    currentPage * JOBS_PAGE_SIZE,
    (currentPage + 1) * JOBS_PAGE_SIZE,
  );
  const showPublish =
    !currentJob || (currentJob.status !== 'published' && currentJob.status !== 'closed');
  // The verification case already has its own banner below; surface the remaining
  // publish blockers (role, readiness) as visible text rather than a title-only tooltip.
  const publishBlockedReason = !organizationVerified
    ? ''
    : !canPublish
      ? 'Your organization role can edit drafts but cannot publish jobs.'
      : !quality?.ready
        ? 'Complete the publishing readiness checklist before publishing.'
        : '';

  const lifecycleLocked = !canPublish || saveState === 'saving' || Boolean(actioning) || conflict;

  if (editor) {
    return (
      <EmployerJobEditorView
        organization={organization}
        editor={editor}
        editingId={editingId}
        currentJob={currentJob}
        copiedJobId={copiedJobId}
        saveState={saveState}
        saveError={saveError}
        roleError={roleError}
        listActionError={listActionError}
        editingLiveRole={editingLiveRole}
        dirty={dirty}
        exiting={exiting}
        actioning={actioning}
        conflict={conflict}
        lifecycleLocked={lifecycleLocked}
        organizationVerified={organizationVerified}
        canPublish={canPublish}
        quality={quality}
        showPublish={showPublish}
        publishBlockedReason={publishBlockedReason}
        coarsePointer={coarsePointer}
        unsavedChoice={unsavedChoice}
        unsavedPromptRef={unsavedPromptRef}
        unsavedTitleId={unsavedTitleId}
        salaryErrorId={salaryErrorId}
        skillsText={skillsText}
        benefitsText={benefitsText}
        questionsText={questionsText}
        onRouteChange={onRouteChange}
        onSkillsTextChange={setSkillsText}
        onBenefitsTextChange={setBenefitsText}
        onQuestionsTextChange={setQuestionsText}
        onUpdateField={update}
        onClose={() => void closeEditor()}
        onSaveNow={() => void saveNow()}
        onReloadConflicted={() => void reloadConflictedJob()}
        onDiscardConflicted={discardConflictedJob}
        onResolveUnsaved={(choice) => void resolveUnsaved(choice)}
        onRunAction={(action) => void runAction(action)}
        onCopyPublicLink={(job) => void copyPublicLink(job)}
        onDuplicate={(job) => void duplicate(job)}
        templateOpen={templateOpen}
        onTemplateOpenChange={setTemplateOpen}
        onFillFromTemplate={fillFromTemplate}
      />
    );
  }

  return (
    <EmployerJobsListView
      jobs={jobs}
      shownJobs={shownJobs}
      visibleCount={visibleJobs.length}
      loading={loading}
      refreshing={refreshing}
      error={error}
      listActionError={listActionError}
      query={query}
      statusFilter={statusFilter}
      sortBy={sortBy}
      currentPage={currentPage}
      pageCount={pageCount}
      copiedJobId={copiedJobId}
      actioning={actioning}
      onQueryChange={setQuery}
      onStatusFilterChange={setStatusFilter}
      onSortByChange={setSortBy}
      onPageChange={setPage}
      onReload={() => void load()}
      onStartDraft={startDraft}
      onStartFromTemplate={startFromTemplate}
      onStartEditing={startEditing}
      onReviewCandidates={onReviewCandidates}
      onRouteChange={onRouteChange}
      onCopyPublicLink={(job) => void copyPublicLink(job)}
      onDuplicate={(job) => void duplicate(job)}
    />
  );
}
