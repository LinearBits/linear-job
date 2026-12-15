import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useAuth } from '@/platform/session/authContext';
import { useEntitlements } from '@/hooks/useEntitlements';
import { useToast } from '@linearbits/shared/ui/toast';
import { ViewOnlyBanner } from '@jobs/shell/components/ViewOnlyBanner';
import { JOBS_SECTION_TABS } from '@jobs/jobsPaths';
import { JobsPageBar } from '@jobs/shell/layout/JobsPageBar';
import { SectionTabs } from '@jobs/shell/pipeline/SectionTabs';
import { useHubActiveResume } from '@jobs/shell/hub/resume-lab/hubActiveResumeStore';
import { useJobsNavigation } from '@jobs/hooks/useJobsNavigation';
import { useJobsScrollFrame } from '@jobs/hooks/useJobsScrollFrame';
import { leaveJustConfirmed } from '@jobs/hooks/useUnsavedEdits';
import { DirectoryPage } from './DirectoryPage';
import { ResumeEditor, type ResumeEditorTab, type ResumePanelRequest } from './ResumeEditor';
import {
  createResumeSnapshot,
  deleteResume,
  downloadResumeSource,
  getResumeResult,
  listResumesResult,
  restoreResume,
  updateResume,
  type Resume,
  type ResumeMapping,
  type ResumeSummary,
  type ResumesApiResult,
} from './data/resumesApi';
import {
  deleteGuestResume,
  deleteGuestResumeFile,
  getGuestResumeAsApi,
  isGuestResumeId,
  listGuestResumeSummaries,
  localResumeToApi,
  updateGuestResume,
} from '@jobs/store/guestPersistence';
import { useGuestMigrationRefresh } from '@jobs/hooks/useGuestMigrationRefresh';
import { MAX_SOURCE_RESUMES } from '@jobs/lib/resumeLimits';
import { ResumeDeleteDialog } from './ResumeDeleteDialog';
import {
  blankSource,
  copySourceOf,
  createOwnedResume,
  LIMIT_REACHED_COPY,
} from './library/createOwnedResume';
import { ResumeAddDialog } from './library/ResumeAddDialog';
import { ResumeHub } from './library/ResumeHub';
import { ResumeStatusBanner } from './library/ResumeLanding';
import type { RoleBlueprint } from './library/roleBlueprints';
import { summaryOf } from './library/resumeSummary';
import { ResumeSwitcher } from './library/ResumeSwitcher';
import { ResumeUpdateDialog } from './library/ResumeUpdateDialog';
import { RecentlyDeleted } from './library/RecentlyDeleted';
import { useDeletedResumes } from './library/useDeletedResumes';
import { useResumeCardInsights } from './library/useResumeCardInsights';
import {
  buildResumeSearch,
  hubResumeFromSearch,
  matchesResumeFromSearch,
  panelFromSearch,
  resumeIdFromSearch,
  type ResumeDeleteTarget,
  type ResumeOpenTarget,
  type ResumeStudioView,
  viewFromSearch,
} from './useResumeStudioRouting';
import { useResumeStudioUrlSync } from './useResumeStudioUrlSync';
import type { ResumeAddMode } from './workspace/resumeWorkspaceTypes';
import { addSnapshot, forgetResumeHistory } from './history/resumeHistory';
import { forgetTargetJob } from './studio/targetJob';
import './resumes.css';
import { hasDesignSource } from './source/sourceReport';

const RESUME_PROCESS_POLL_MS = 2000;
const RESUME_PROCESS_POLL_MAX_MS = 60_000;

const COPY_FAILED = 'Could not create a copy — please try again.';
const COPY_SOURCE_MISSING = 'Could not open this résumé to copy it — please try again.';

const NO_SUMMARIES: readonly ResumeSummary[] = [];

/** What to say when a deleted résumé cannot come back. */
function restoreErrorCopy(res: Extract<ResumesApiResult<unknown>, { ok: false }>, title: string) {
  if (res.code === 'resume_limit_reached') {
    return `You already have ${MAX_SOURCE_RESUMES} résumés. Delete one, then restore “${title}”.`;
  }
  if (res.status === 404) return `“${title}” can no longer be restored.`;
  return `Could not restore “${title}” — please try again.`;
}

/**
 * `/jobs/resumes`: one page. With a résumé saved, the studio opens straight
 * into the editor (the most recently active résumé, or the one the URL names);
 * the library lives in the command row's switcher, matches in the editor's
 * Matches panel. With none, the landing's drop zone takes its place.
 */
export function ResumesPage() {
  const { configured, loading, profile, isAnonymous, ensureSignedIn } = useAuth();
  const { can } = useEntitlements();
  const { push: toast } = useToast();
  const { goHome, openSettings } = useJobsNavigation();
  const [searchParams, setSearchParams] = useSearchParams();
  const storedActiveId = useHubActiveResume();

  const [view, setView] = useState<ResumeStudioView>(() => viewFromSearch(searchParams));
  const [resumes, setResumes] = useState<ResumeSummary[]>([]);
  const [listLoaded, setListLoaded] = useState(false);
  const [activeResume, setActiveResume] = useState<Resume | null>(null);
  const [fetching, setFetching] = useState(false);
  const [listError, setListError] = useState('');
  const [openError, setOpenError] = useState('');
  const [opening, setOpening] = useState<{ id: string; target: ResumeOpenTarget } | null>(null);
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
  const [pasteOpen, setPasteOpen] = useState(false);
  const [addMode, setAddMode] = useState<ResumeAddMode | null>(null);
  const [creatingBlank, setCreatingBlank] = useState(false);
  const [insightsWanted, setInsightsWanted] = useState(true);
  const [updateTarget, setUpdateTarget] = useState<{ resume: Resume; file?: File } | null>(null);
  // Which dock panel the studio opens on: Practice → Prepare, `?panel=matches` → Matches, Tailor → Tailor.
  const [editorTab, setEditorTab] = useState<ResumeEditorTab>(
    () => panelFromSearch(searchParams) ?? 'edit',
  );
  // A side panel asked of the editor already on screen (it only reads `initialTab` on mount).
  const [panelRequest, setPanelRequest] = useState<ResumePanelRequest | null>(null);
  const editorDirtyRef = useRef(false);
  const scrollFrameRef = useRef<HTMLDivElement>(null);
  useJobsScrollFrame(scrollFrameRef);
  // The studio last on screen, so switching résumés keeps it up
  // (with the switcher's spinner) instead of flashing a loader.
  const lastShownRef = useRef('');
  const fetchRequestRef = useRef(0);
  const openRequestRef = useRef(0);
  const deleteSuccessRef = useRef<HTMLParagraphElement>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  // Where Back from the studio should land (directory keeps its query).
  const returnTargetRef = useRef<'hub' | 'directory'>('hub');
  const returnDirectoryQueryRef = useRef('');
  // Seed a resume we already have (upload / directory) so URL hydration skips a refetch.
  const focusedResumeCacheRef = useRef<Resume | null>(null);
  const activeResumeRef = useRef<Resume | null>(null);
  activeResumeRef.current = activeResume;
  // The résumé last on screen: the bare studio URL (the nav link, Back from the
  // directory) reopens it instead of jumping to another one.
  const lastOpenIdRef = useRef<string | null>(null);
  if (activeResume) lastOpenIdRef.current = activeResume.id;
  const viewRef = useRef(view);
  viewRef.current = view;

  const directoryQuery = searchParams.get('q') ?? '';
  const matchesResumeId = matchesResumeFromSearch(searchParams);
  const hubResumeId = hubResumeFromSearch(searchParams);
  const urlResumeId = resumeIdFromSearch(searchParams);

  // View changes push history so Back steps through the studio; redirects and
  // in-place refinements (a directory query, the hub opening a résumé) replace.
  const syncResumeSearch = useCallback(
    (
      opts: { view: ResumeStudioView; resumeId?: string; q?: string },
      nav: { replace?: boolean } = {},
    ) => {
      setSearchParams(buildResumeSearch(opts), { replace: nav.replace ?? false });
    },
    [setSearchParams],
  );

  /** The discard prompt for the open studio, or null when nothing is unsaved. */
  const pendingLeaveMessage = useCallback((): string | null => {
    // Links, the palette and Back already asked through the shared guard.
    if (leaveJustConfirmed()) return null;
    if (viewRef.current === 'editor' && editorDirtyRef.current) {
      return 'Discard unsaved changes to this résumé?';
    }
    return null;
  }, []);

  const discardPendingChanges = useCallback(() => {
    editorDirtyRef.current = false;
  }, []);

  /** Asks before an in-page action replaces the open studio; false keeps it. */
  const confirmDiscard = useCallback((): boolean => {
    const message = pendingLeaveMessage();
    if (!message) return true;
    if (!window.confirm(message)) return false;
    discardPendingChanges();
    return true;
  }, [discardPendingChanges, pendingLeaveMessage]);

  /** Back/Forward or a link moving off a résumé with unsaved changes asks first. */
  const confirmLeave = useCallback(
    (target: { view: ResumeStudioView; resumeId: string | null }): boolean => {
      const current = viewRef.current;
      const active = activeResumeRef.current;
      if (!active || current !== 'editor') return true;
      if (target.view === current && target.resumeId === active.id) return true;
      const message = pendingLeaveMessage();
      if (!message) return true;
      if (window.confirm(message)) {
        discardPendingChanges();
        return true;
      }
      syncResumeSearch({ view: current, resumeId: active.id }, { replace: true });
      return false;
    },
    [discardPendingChanges, pendingLeaveMessage, syncResumeSearch],
  );

  const handleEditorDirtyChange = useCallback((dirty: boolean) => {
    editorDirtyRef.current = dirty;
  }, []);

  /** A newer copy of a résumé: on screen, and in the cache the studio reopens it from. */
  const refreshHeldResume = useCallback((next: Resume) => {
    if (activeResumeRef.current?.id === next.id) setActiveResume(next);
    if (focusedResumeCacheRef.current?.id === next.id) focusedResumeCacheRef.current = next;
  }, []);

  const openDirectory = useCallback(
    (q = '') => {
      setOpenError('');
      editorDirtyRef.current = false;
      focusedResumeCacheRef.current = null;
      syncResumeSearch({ view: 'directory', q });
    },
    [syncResumeSearch],
  );

  const openHub = useCallback(() => {
    setOpenError('');
    editorDirtyRef.current = false;
    focusedResumeCacheRef.current = null;
    syncResumeSearch({ view: 'hub' });
  }, [syncResumeSearch]);

  const setDirectoryQuery = useCallback(
    (q: string) => {
      syncResumeSearch({ view: 'directory', q }, { replace: true });
    },
    [syncResumeSearch],
  );

  const enterFocusedResume = useCallback(
    (
      resume: Resume,
      target: ResumeOpenTarget,
      from: 'hub' | 'directory' = 'hub',
      returnQuery = '',
    ) => {
      returnTargetRef.current = from;
      returnDirectoryQueryRef.current = returnQuery;
      focusedResumeCacheRef.current = resume;
      if (target === 'tailor') setEditorTab('tailor');
      syncResumeSearch({ view: 'editor', resumeId: resume.id });
    },
    [syncResumeSearch],
  );

  // Guests always use on-device persistence (matches Hub). Free entitlements can
  // include `resumes`, but cloud list/upload still need a real signed-in account.
  const canWrite = can('resumes');
  const useLocalResumes = isAnonymous;
  const canCreate = useLocalResumes || canWrite;
  const atResumeLimit = resumes.length >= MAX_SOURCE_RESUMES;
  const isViewOnly = !canCreate && !loading;
  const deletedResumes = useDeletedResumes(!loading && !useLocalResumes && canWrite);

  const fetchResumes = useCallback(async () => {
    const requestId = ++fetchRequestRef.current;
    setFetching(true);
    setListError('');
    try {
      if (useLocalResumes) {
        const nextResumes = listGuestResumeSummaries();
        if (requestId === fetchRequestRef.current) setResumes(nextResumes);
      } else {
        const res = await listResumesResult();
        if (requestId !== fetchRequestRef.current) return;
        if (res.ok) setResumes(res.data);
        else setListError(res.error);
      }
    } catch {
      if (requestId === fetchRequestRef.current) {
        setListError('Could not load your résumés — please try again.');
      }
    } finally {
      if (requestId === fetchRequestRef.current) {
        setFetching(false);
        setListLoaded(true);
      }
    }
  }, [useLocalResumes]);

  useEffect(() => {
    if (!loading) void fetchResumes();
  }, [loading, fetchResumes]);

  useEffect(
    () => () => {
      fetchRequestRef.current += 1;
      openRequestRef.current += 1;
    },
    [],
  );

  useEffect(() => {
    if (deleteTarget || !deleteSuccess) return;
    deleteSuccessRef.current?.focus();
    const frame = window.requestAnimationFrame(() => {
      deleteSuccessRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [deleteSuccess, deleteTarget]);

  // Keep switcher cards in sync while background Python/AI parsing finishes. Guest
  // drafts parse at upload time, so this only polls cloud rows still 'processing'.
  const processingIds = useMemo(
    () =>
      resumes
        .filter((r) => r.parseStatus === 'processing')
        .map((r) => r.id)
        .join(','),
    [resumes],
  );

  useEffect(() => {
    if (useLocalResumes || !processingIds) return;
    const ids = processingIds.split(',');
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const startedAt = Date.now();

    const poll = async () => {
      if (Date.now() - startedAt > RESUME_PROCESS_POLL_MAX_MS) return;
      const results = await Promise.all(
        ids.map(async (id) => {
          const res = await getResumeResult(id);
          return res.ok ? res.data : null;
        }),
      );
      if (!alive) return;
      const settled = results.filter(
        (r): r is Resume => r !== null && r.parseStatus !== 'processing',
      );
      if (settled.length > 0) {
        // Patching a settled row shrinks `processingIds`, which re-runs this
        // effect with the smaller set and naturally stops once none remain.
        setResumes((prev) =>
          prev.map((s) => {
            const done = settled.find((r) => r.id === s.id);
            return done ? summaryOf(done) : s;
          }),
        );
      }
      if (alive) timer = setTimeout(() => void poll(), RESUME_PROCESS_POLL_MS);
    };

    timer = setTimeout(() => void poll(), RESUME_PROCESS_POLL_MS);
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [processingIds, useLocalResumes]);

  const refreshAfterMigration = useCallback(() => {
    void fetchResumes();
  }, [fetchResumes]);
  useGuestMigrationRefresh(refreshAfterMigration);

  const handleUploaded = (resume: Resume, tab: ResumeEditorTab = 'edit') => {
    failedOpenIdsRef.current.delete(resume.id);
    setResumes((prev) => [summaryOf(resume), ...prev.filter((r) => r.id !== resume.id)]);
    setAddMode(null);
    setPasteOpen(false);
    setEditorTab(tab);
    enterFocusedResume(resume, 'editor', 'hub');
  };
  // A fresh PDF or Word upload opens on the File panel: how it was read, and its look kept.
  const handleFileUploaded = (resume: Resume) =>
    handleUploaded(resume, hasDesignSource(resume) ? 'source' : 'edit');

  const openResume = (
    summary: ResumeSummary,
    target: ResumeOpenTarget,
    panel?: ResumeEditorTab,
  ) => {
    // Tailor is a panel of the one studio, not a page of its own.
    const tab: ResumeEditorTab = panel ?? (target === 'tailor' ? 'tailor' : 'edit');
    // The résumé already on screen stays mounted: only a dock panel is asked of it.
    if (activeResumeRef.current?.id === summary.id && viewRef.current === 'editor') {
      if (opening) cancelOpen();
      if (tab !== 'edit') {
        setPanelRequest((prev) => ({ tab, nonce: (prev?.nonce ?? 0) + 1 }));
      }
      return;
    }
    if (!confirmDiscard()) return;
    returnTargetRef.current = 'hub';
    returnDirectoryQueryRef.current = '';
    focusedResumeCacheRef.current = null;
    failedOpenIdsRef.current.delete(summary.id);
    setOpenError('');
    setEditorTab(tab);
    syncResumeSearch({ view: 'editor', resumeId: summary.id });
  };

  const startBlankResume = async (blueprint?: RoleBlueprint) => {
    if (creatingBlank || atResumeLimit) return;
    // Ask before the new résumé takes a slot, not after; discard only once it exists.
    const leaveMessage = pendingLeaveMessage();
    if (leaveMessage && !window.confirm(leaveMessage)) return;
    setOpenError('');
    setPasteOpen(false);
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
      'Could not create a blank résumé — please try again.',
    );
    setCreatingBlank(false);
    if (res.ok) {
      if (leaveMessage) discardPendingChanges();
      handleUploaded(res.resume);
    } else setOpenError(res.error);
  };

  const branchSnapshotToSlot = async (snapshot: { title: string; mapping: ResumeMapping }) => {
    if (atResumeLimit) {
      setOpenError(LIMIT_REACHED_COPY);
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

  // A résumé the URL named but that failed to open: the hub must not pick it
  // again, or a broken row would bounce the studio between hub and editor.
  const failedOpenIdsRef = useRef(new Set<string>());
  const searchParamsRef = useRef(searchParams);
  searchParamsRef.current = searchParams;
  const syncFromUrl = useCallback(
    (
      opts: { view: ResumeStudioView; resumeId?: string; q?: string },
      nav?: { replace?: boolean },
    ) => {
      if (opts.view === 'hub') {
        const failed = resumeIdFromSearch(searchParamsRef.current);
        if (failed) failedOpenIdsRef.current.add(failed);
      }
      syncResumeSearch(opts, nav);
    },
    [syncResumeSearch],
  );

  // The hub opening a résumé on its own must not wipe the error that sent it
  // back to the hub (a link to a résumé that failed to load).
  const autoOpeningRef = useRef(false);
  const setOpenErrorFromUrl = useCallback((message: string) => {
    if (!message && autoOpeningRef.current) {
      autoOpeningRef.current = false;
      return;
    }
    setOpenError(message);
  }, []);

  // The open studio panel rides in the URL (replace, not push), so a reload or a
  // shared link reopens it; any move to another résumé or view drops it.
  const handleDockChange = useCallback(
    (tab: ResumeEditorTab | null, resumeId: string) => {
      const params = new URLSearchParams(searchParamsRef.current);
      if (resumeIdFromSearch(params) !== resumeId) return;
      if ((params.get('panel') ?? null) === tab) return;
      if (tab) params.set('panel', tab);
      else params.delete('panel');
      setSearchParams(params, { replace: true });
    },
    [setSearchParams],
  );

  useResumeStudioUrlSync({
    loading,
    searchParams,
    useLocalResumes,
    syncResumeSearch: syncFromUrl,
    setView,
    setActiveResume,
    setOpenError: setOpenErrorFromUrl,
    setOpening,
    editorDirtyRef,
    focusedResumeCacheRef,
    activeResumeRef,
    openRequestRef,
    confirmLeave,
  });

  const sortedResumes = useMemo(
    () => [...resumes].sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '')),
    [resumes],
  );
  const openable = sortedResumes.filter((r) => !failedOpenIdsRef.current.has(r.id));

  // Selection-first: bare `/jobs/resumes` lands on the 4-slot Hub so the user
  // chooses which résumé to open. Only explicit deep links (`?resume=`,
  // `?panel=matches`) jump straight into the editor.
  useEffect(() => {
    if (loading || !listLoaded || fetching || listError) return;
    const urlView = viewFromSearch(searchParams);
    if (urlView !== 'hub' && urlView !== 'matches') return;
    const wanted = urlView === 'matches' ? matchesResumeId : hubResumeId;
    if (!wanted && urlView === 'hub') return;
    const candidates = sortedResumes.filter((r) => !failedOpenIdsRef.current.has(r.id));
    if (candidates.length === 0) return;
    const target =
      candidates.find((r) => r.id === wanted) ??
      (urlView === 'matches'
        ? (candidates.find((r) => r.id === storedActiveId) ?? candidates[0])
        : undefined);
    if (!target) return;
    if (urlView === 'matches') setEditorTab('matches');
    autoOpeningRef.current = true;
    returnTargetRef.current = 'hub';
    returnDirectoryQueryRef.current = '';
    syncResumeSearch({ view: 'editor', resumeId: target.id }, { replace: true });
  }, [
    fetching,
    hubResumeId,
    listError,
    listLoaded,
    loading,
    matchesResumeId,
    searchParams,
    sortedResumes,
    storedActiveId,
    syncResumeSearch,
  ]);

  const persistLocalResume = useCallback(
    async (patch: { title: string; mapping: Resume['mapping']; isPublic: boolean }) => {
      if (!activeResume || !isGuestResumeId(activeResume.id)) return null;
      const updated = updateGuestResume(activeResume.id, patch);
      return updated ? localResumeToApi(updated) : null;
    },
    [activeResume],
  );

  const saveAsMyCopy = async (): Promise<{ ok: boolean; error?: string }> => {
    if (!activeResume) return { ok: false, error: 'No résumé selected.' };
    if (atResumeLimit) return { ok: false, error: LIMIT_REACHED_COPY };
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
    [refreshHeldResume, useLocalResumes],
  );

  const duplicateResume = async (summary: ResumeSummary) => {
    if (duplicatingId) return;
    setOpenError('');
    if (atResumeLimit) {
      setOpenError(LIMIT_REACHED_COPY);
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

  /** After the open résumé is deleted, the hub opens the next one (or the landing). */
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
      if (fromTrash) setTrashError(restoreErrorCopy(res, target.title));
      else setOpenError(restoreErrorCopy(res, target.title));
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

  const isLocalResume = activeResume ? isGuestResumeId(activeResume.id) : false;
  const ownsActiveResume =
    !activeResume?.ownerProfileId || isLocalResume || activeResume.ownerProfileId === profile?.id;
  const canEditResume = canCreate && ownsActiveResume;

  const loadResumeForCompare = useCallback(async (id: string): Promise<Resume | null> => {
    if (isGuestResumeId(id)) return getGuestResumeAsApi(id);
    const res = await getResumeResult(id);
    return res.ok ? res.data : null;
  }, []);

  const insights = useResumeCardInsights(insightsWanted ? sortedResumes : NO_SUMMARIES);

  const focusedView = view === 'editor';
  const switching = Boolean(activeResume && urlResumeId && activeResume.id !== urlResumeId);
  // Keep the editor that is on screen while the next résumé loads; any other
  // change of view (or a cold open) waits behind the loader.
  const keepShowing =
    switching && Boolean(activeResume) && lastShownRef.current === `${view}:${activeResume?.id}`;
  const showFocused = focusedView && Boolean(activeResume) && (!switching || keepShowing);
  const hubWaiting =
    view === 'matches' && (!listLoaded || fetching || (openable.length > 0 && !listError));
  const showLanding = !loading && !focusedView && view !== 'directory' && !hubWaiting;
  const showOpeningLoader = !loading && ((focusedView && !showFocused) || hubWaiting);

  useEffect(() => {
    if (showFocused && activeResume && !switching) {
      lastShownRef.current = `${view}:${activeResume.id}`;
    }
  });

  const headerTitle =
    view === 'directory'
      ? 'Public résumés'
      : view === 'editor'
        ? canEditResume
          ? 'Edit résumé'
          : 'View résumé'
        : 'Résumé Studio';

  const handleBack = () => {
    if (!confirmDiscard()) return;
    editorDirtyRef.current = false;
    if (focusedView) {
      setOpenError('');
      if (returnTargetRef.current === 'directory') {
        openDirectory(returnDirectoryQueryRef.current);
      } else {
        openHub();
      }
      return;
    }
    if (view === 'directory') {
      openHub();
      return;
    }
    goHome();
  };

  /** Back out of a résumé still loading: the open one stays. */
  const cancelOpen = () => {
    openRequestRef.current += 1;
    setOpening(null);
    const active = activeResumeRef.current;
    if (active && focusedView) {
      syncResumeSearch({ view, resumeId: active.id }, { replace: true });
    } else {
      openHub();
    }
  };

  const fromDirectory = returnTargetRef.current === 'directory';

  const switcher = canCreate ? (
    <ResumeSwitcher
      resumes={sortedResumes}
      insights={insights}
      onRequestInsights={() => setInsightsWanted(true)}
      currentId={activeResume?.id ?? null}
      opening={opening}
      duplicatingId={duplicatingId}
      canCreate={canCreate}
      canDownloadSource={!useLocalResumes && !isAnonymous}
      canBrowseDirectory={configured && !loading}
      canAutoApply={!useLocalResumes && resumes.length > 0}
      aiApplyProLocked={!can('auto_apply')}
      atLimit={atResumeLimit}
      creatingBlank={creatingBlank}
      onOpen={(summary, target) => openResume(summary, target)}
      onPractice={(summary) => openResume(summary, 'editor', 'prepare')}
      onRename={renameResume}
      onDuplicate={(summary) => void duplicateResume(summary)}
      onDelete={(summary) => {
        setDeleteError('');
        dismissDeleteNotice();
        setDeleteTarget({ id: summary.id, title: summary.title });
      }}
      onDownloadSource={(summary) => void handleDownloadSource(summary)}
      onAdd={setAddMode}
      onStartBlank={() => void startBlankResume()}
      onBrowseDirectory={() => {
        // openDirectory clears the dirty guard, so the URL sync would not ask.
        if (confirmDiscard()) openDirectory();
      }}
      onLoadResume={loadResumeForCompare}
    />
  ) : null;

  const notices = (
    <>
      {deleteSuccess ? (
        <ResumeStatusBanner
          tone="good"
          onDismiss={dismissDeleteNotice}
          action={
            deleteUndo
              ? {
                  label: 'Undo',
                  busy: restoringId === deleteUndo.id,
                  onClick: () => void restoreDeleted(deleteUndo),
                }
              : undefined
          }
        >
          <p
            ref={deleteSuccessRef}
            role="status"
            tabIndex={-1}
            className="min-w-0 flex-1 outline-none"
          >
            {deleteSuccess}
          </p>
        </ResumeStatusBanner>
      ) : null}
      {openError ? (
        <ResumeStatusBanner tone="bad" onDismiss={() => setOpenError('')}>
          <p role="alert" className="min-w-0 flex-1">
            {openError}
          </p>
        </ResumeStatusBanner>
      ) : null}
      {opening && !showOpeningLoader ? (
        <p role="status" className="resume-banner" data-tone="info">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          <span className="min-w-0 flex-1 truncate">
            Opening “{resumes.find((summary) => summary.id === opening.id)?.title ?? 'résumé'}”…
          </span>
          <button type="button" onClick={cancelOpen} className="resume-banner__dismiss">
            Cancel
          </button>
        </p>
      ) : null}
      {creatingBlank && !showLanding ? (
        <p role="status" className="resume-banner" data-tone="info">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          Creating a blank résumé…
        </p>
      ) : null}
    </>
  );
  const hasNotices = Boolean(
    deleteSuccess || openError || (opening && !showOpeningLoader) || creatingBlank,
  );

  return (
    <div
      className="relative isolate flex h-full flex-col overflow-hidden bg-bg"
      data-surface="resumes"
      data-hue="indigo"
      aria-label="Résumé Studio"
    >
      {view === 'directory' && !loading ? (
        <JobsPageBar className="relative z-10" onBack={handleBack} backLabel="Résumé Studio" />
      ) : null}

      {isViewOnly ? <ViewOnlyBanner feature="Résumé Studio" featureKey="resumes" floating /> : null}

      <div
        ref={scrollFrameRef}
        className={
          view === 'editor' && showFocused
            ? 'relative z-10 flex min-h-0 flex-1 flex-col overflow-hidden'
            : 'jobs-scroll-frame relative z-10 flex min-h-0 flex-1 flex-col overflow-auto'
        }
        // The résumé being left stays on screen while the next one loads, but is
        // already let go of: edits typed into it now would vanish unasked when the
        // next one lands.
        {...(keepShowing ? { inert: true, 'aria-busy': true } : {})}
      >
        {showLanding ? (
          <div className="border-b border-edge bg-panel px-4 py-1.5 sm:px-6">
            <SectionTabs tabs={JOBS_SECTION_TABS.apply} label="Apply Kit sections" />
          </div>
        ) : (
          <h1 className="sr-only">{headerTitle}</h1>
        )}
        {loading || showOpeningLoader ? (
          <div
            className="flex flex-1 flex-col items-center justify-center gap-3 text-center"
            role="status"
          >
            <div className="resume-loader">
              <Loader2 className="h-6 w-6 animate-spin" aria-hidden />
            </div>
            <p className="text-sm font-medium text-ink2">
              {loading || (hubWaiting && !resumes.length)
                ? 'Loading Résumé Studio…'
                : 'Opening résumé…'}
            </p>
          </div>
        ) : view === 'directory' ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <DirectoryPage
              query={directoryQuery}
              onQueryChange={setDirectoryQuery}
              onOpenStudio={openHub}
              onSelect={(r) => {
                setEditorTab('edit');
                enterFocusedResume(r, 'editor', 'directory', directoryQuery);
              }}
              onCustomize={(r) => {
                enterFocusedResume(r, 'tailor', 'directory', directoryQuery);
              }}
            />
          </div>
        ) : view === 'editor' && showFocused && activeResume ? (
          <ResumeEditor
            key={activeResume.id}
            resume={activeResume}
            readOnly={!canEditResume}
            owned={ownsActiveResume}
            initialTab={editorTab}
            panelRequest={panelRequest}
            switcher={switcher}
            showMatches={canEditResume}
            onBack={handleBack}
            backLabel={fromDirectory ? 'Public résumés' : 'All résumés'}
            {...(isLocalResume ? { persistResume: persistLocalResume } : {})}
            {...(!canEditResume && canCreate ? { onSaveAsCopy: saveAsMyCopy } : {})}
            onBranchSnapshot={
              canCreate && !atResumeLimit
                ? (snapshot) => void branchSnapshotToSlot(snapshot)
                : undefined
            }
            onDirtyChange={handleEditorDirtyChange}
            onDockChange={handleDockChange}
            leaving={keepShowing}
            onSaved={(r) => {
              // The editor reports its own dirty state: edits typed while the save was
              // in flight are still unsaved, and a late save of the résumé switched
              // away from must not clear the one now open.
              refreshHeldResume(r);
              setResumes((prev) => prev.map((s) => (s.id === r.id ? summaryOf(r) : s)));
            }}
          />
        ) : showLanding ? (
          <ResumeHub
            resumes={sortedResumes}
            insights={insights}
            notices={notices}
            recentlyDeleted={
              <RecentlyDeleted
                items={deletedResumes.items}
                retentionDays={deletedResumes.retentionDays}
                atLimit={atResumeLimit}
                restoringId={restoringId}
                error={trashError}
                onRestore={(item) => void restoreDeleted({ id: item.id, title: item.title }, true)}
              />
            }
            fetching={fetching}
            listError={listError}
            onRetry={() => void fetchResumes()}
            uploadInputRef={uploadInputRef}
            canCreate={canCreate}
            canDownloadSource={!useLocalResumes && !isAnonymous}
            canBrowseDirectory={configured && !loading}
            useLocal={useLocalResumes}
            atLimit={atResumeLimit}
            creatingBlank={creatingBlank}
            opening={opening}
            duplicatingId={duplicatingId}
            pasteOpen={pasteOpen}
            onPasteOpenChange={setPasteOpen}
            onUploaded={handleFileUploaded}
            onStartBlank={(bp) => void startBlankResume(bp)}
            onAdd={setAddMode}
            onOpen={(summary, target, panel) => openResume(summary, target, panel)}
            onRename={renameResume}
            onDuplicate={(summary) => void duplicateResume(summary)}
            onDelete={(summary) => {
              setDeleteError('');
              dismissDeleteNotice();
              setDeleteTarget({ id: summary.id, title: summary.title });
            }}
            onDownloadSource={(summary) => void handleDownloadSource(summary)}
            onUpdateFromFile={(summary, file) => void openUpdateFromFile(summary, file)}
            onLoadResume={loadResumeForCompare}
            onOpenSettings={() => openSettings()}
            ensureSignedIn={ensureSignedIn}
            onBrowseDirectory={() => openDirectory()}
          />
        ) : null}
      </div>

      {hasNotices && !showLanding ? <div className="resume-page-notices">{notices}</div> : null}

      <ResumeDeleteDialog
        target={deleteTarget}
        deleting={deleting}
        error={deleteError}
        recoverable={!(deleteTarget && useLocalResumes && isGuestResumeId(deleteTarget.id))}
        onCancel={() => {
          setDeleteTarget(null);
          setDeleteError('');
        }}
        onConfirm={() => void confirmDelete()}
      />
      {canCreate ? (
        <ResumeAddDialog
          mode={addMode}
          onModeChange={setAddMode}
          onClose={() => setAddMode(null)}
          onAdded={handleFileUploaded}
          onOpenSettings={() => openSettings()}
          ensureSignedIn={ensureSignedIn}
          useLocal={useLocalResumes}
          atLimit={atResumeLimit}
        />
      ) : null}
      {updateTarget ? (
        <ResumeUpdateDialog
          open
          onClose={() => setUpdateTarget(null)}
          currentTitle={updateTarget.resume.title}
          currentMapping={updateTarget.resume.mapping}
          initialFile={updateTarget.file ?? null}
          onApplyMerge={(nextMapping, sourceName) =>
            void applyHubUpdateMerge(nextMapping, sourceName)
          }
        />
      ) : null}
    </div>
  );
}
