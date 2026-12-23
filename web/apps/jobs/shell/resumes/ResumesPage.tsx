import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '@/platform/session/authContext';
import { useEntitlements } from '@/hooks/useEntitlements';
import { useAiApplyPlan } from '@jobs/hooks/useAiApplyPlan';
import { useToast } from '@linearbits/shared/ui/toast';
import { ViewOnlyBanner } from '@jobs/shell/components/ViewOnlyBanner';
import { useHubActiveResume } from '@jobs/shell/hub/resume-lab/hubActiveResumeStore';
import { useJobsNavigation } from '@jobs/hooks/useJobsNavigation';
import { useJobsScrollFrame } from '@jobs/hooks/useJobsScrollFrame';
import { DirectoryPage } from './DirectoryPage';
import type { ResumeEditorTab, ResumePanelRequest } from './ResumeEditor';
import { ResumeEditorPanel, ResumeStudioLoader, useResumeEditorPreload } from './ResumeEditorPanel';
import { getResumeResult, type Resume, type ResumeSummary } from './data/resumesApi';
import {
  getGuestResumeAsApi,
  isGuestResumeId,
  localResumeToApi,
  updateGuestResume,
} from '@jobs/store/guestPersistence';
import { ResumeHub, type LibraryView } from './library/ResumeHub';
import {
  ResumeStudioNotices,
  ResumeStudioParserView,
  ResumeStudioSectionTabs,
  type ResumeStudioTabId,
} from './library/ResumeStudioParserView';
import { summaryOf } from './library/resumeSummary';
import { ResumeSwitcher } from './library/ResumeSwitcher';
import { RecentlyDeleted } from './library/RecentlyDeleted';
import { sourceLimitReachedCopy, useResumeSourceLimit } from './library/useResumeSourceLimit';
import { useDeletedResumes } from './library/useDeletedResumes';
import { useResumeCardInsights } from './library/useResumeCardInsights';
import {
  hubResumeFromSearch,
  matchesResumeFromSearch,
  panelFromSearch,
  resumeIdFromSearch,
  type ResumeOpenTarget,
  type ResumeStudioView,
  viewFromSearch,
} from './useResumeStudioRouting';
import { useResumeStudioUrlSync } from './useResumeStudioUrlSync';
import { useResumeListState } from './useResumeListState';
import { useResumeCrudActions } from './useResumeCrudActions';
import { useResumeAutoOpen, useResumeStudioHandlers } from './useResumeStudioHandlers';
import { ResumesPageDialogs, buildResumeSummaryPatch } from './ResumesPageDialogs';
import type { ResumeAddMode } from './workspace/resumeWorkspaceTypes';
import './resumes.css';
import { hasDesignSource } from './source/sourceReport';

const NO_SUMMARIES: readonly ResumeSummary[] = [];

/** The library is the default. A deep link can open an editor, a tool or the public directory. */
export function ResumesPage() {
  const { configured, loading, profile, isAnonymous } = useAuth();
  const { can } = useEntitlements();
  const aiApplyPlan = useAiApplyPlan(can);
  const { push: toast } = useToast();
  const { goHome, openSettings } = useJobsNavigation();
  const [searchParams, setSearchParams] = useSearchParams();
  const storedActiveId = useHubActiveResume();

  const [view, setView] = useState<ResumeStudioView>(() => viewFromSearch(searchParams));
  const [activeResume, setActiveResume] = useState<Resume | null>(null);
  const [openError, setOpenError] = useState('');
  const [opening, setOpening] = useState<{ id: string; target: ResumeOpenTarget } | null>(null);
  const [library, setLibrary] = useState<LibraryView>({
    query: '',
    sortBy: 'recent',
    layout: 'cards',
  });
  const [addMode, setAddMode] = useState<ResumeAddMode | null>(null);
  const [insightsWanted, setInsightsWanted] = useState(false);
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
  const openRequestRef = useRef(0);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  // Where Back from the studio should land (directory keeps its query).
  const returnTargetRef = useRef<'hub' | 'directory'>('hub');
  const returnDirectoryQueryRef = useRef('');
  // Seed a resume we already have (upload / directory) so URL hydration skips a refetch.
  const focusedResumeCacheRef = useRef<Resume | null>(null);
  const activeResumeRef = useRef<Resume | null>(null);
  activeResumeRef.current = activeResume;
  const lastOpenIdRef = useRef<string | null>(null);
  if (activeResume) lastOpenIdRef.current = activeResume.id;
  const viewRef = useRef(view);
  viewRef.current = view;

  const directoryQuery = searchParams.get('q') ?? '';
  const matchesResumeId = matchesResumeFromSearch(searchParams);
  const hubResumeId = hubResumeFromSearch(searchParams);
  const urlResumeId = resumeIdFromSearch(searchParams);
  useResumeEditorPreload(Boolean(urlResumeId || hubResumeId || matchesResumeId || opening));

  const {
    syncResumeSearch,
    pendingLeaveMessage,
    discardPendingChanges,
    confirmDiscard,
    confirmLeave,
    handleEditorDirtyChange,
    refreshHeldResume,
    openDirectory,
    openHub,
    setDirectoryQuery,
    enterFocusedResume,
  } = useResumeStudioHandlers({
    setSearchParams,
    viewRef,
    activeResumeRef,
    editorDirtyRef,
    focusedResumeCacheRef,
    returnTargetRef,
    returnDirectoryQueryRef,
    setActiveResume,
    setOpenError,
    setEditorTab,
  });

  const canWrite = can('resumes');
  const useLocalResumes = isAnonymous;
  const canCreate = useLocalResumes || canWrite;
  const sourceLimit = useResumeSourceLimit(
    !useLocalResumes && profile?.admin_role === 'owner' ? profile.id : null,
  );
  const limitReachedCopy = sourceLimitReachedCopy(sourceLimit);
  const isViewOnly = !canCreate && !loading;
  const deletedResumes = useDeletedResumes(!loading && !useLocalResumes && canWrite);

  const { resumes, setResumes, sortedResumes, listLoaded, fetching, listError, fetchResumes } =
    useResumeListState({ loading, useLocalResumes, activeResume });
  const atResumeLimit = resumes.length >= sourceLimit;

  useEffect(
    () => () => {
      openRequestRef.current += 1;
    },
    [],
  );

  const failedOpenIdsRef = useRef(new Set<string>());
  const searchParamsRef = useRef(searchParams);
  searchParamsRef.current = searchParams;

  const handleUploaded = (resume: Resume, tab: ResumeEditorTab = 'edit') => {
    failedOpenIdsRef.current.delete(resume.id);
    setResumes((prev) => [summaryOf(resume), ...prev.filter((r) => r.id !== resume.id)]);
    setAddMode(null);
    setLibrary((prev) => ({ ...prev, query: '' }));
    setEditorTab(tab);
    enterFocusedResume(resume, 'editor', 'hub');
  };
  const handleFileUploaded = (resume: Resume) =>
    handleUploaded(resume, hasDesignSource(resume) ? 'source' : 'edit');

  const crud = useResumeCrudActions({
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
  });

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

  const openResume = (
    summary: ResumeSummary,
    target: ResumeOpenTarget,
    panel?: ResumeEditorTab,
  ) => {
    const tab: ResumeEditorTab = panel ?? (target === 'tailor' ? 'tailor' : 'edit');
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

  const autoOpeningRef = useRef(false);
  const setOpenErrorFromUrl = useCallback((message: string) => {
    if (!message && autoOpeningRef.current) {
      autoOpeningRef.current = false;
      return;
    }
    setOpenError(message);
  }, []);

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

  const openable = sortedResumes.filter((r) => !failedOpenIdsRef.current.has(r.id));

  useResumeAutoOpen({
    loading,
    listLoaded,
    fetching,
    listError,
    searchParams,
    matchesResumeId,
    hubResumeId,
    sortedResumes,
    storedActiveId,
    failedOpenIdsRef,
    autoOpeningRef,
    returnTargetRef,
    returnDirectoryQueryRef,
    setEditorTab,
    syncResumeSearch,
  });

  const persistLocalResume = useCallback(
    async (patch: { title: string; mapping: Resume['mapping']; isPublic: boolean }) => {
      if (!activeResume || !isGuestResumeId(activeResume.id)) return null;
      const updated = updateGuestResume(activeResume.id, patch);
      return updated ? localResumeToApi(updated) : null;
    },
    [activeResume],
  );

  const isLocalResume = activeResume ? isGuestResumeId(activeResume.id) : false;
  const ownsActiveResume =
    !activeResume?.ownerProfileId || isLocalResume || activeResume.ownerProfileId === profile?.id;
  const canEditResume = canCreate && ownsActiveResume;

  const loadResumeForCompare = useCallback(async (id: string): Promise<Resume | null> => {
    if (isGuestResumeId(id)) return getGuestResumeAsApi(id);
    const res = await getResumeResult(id);
    return res.ok ? res.data : null;
  }, []);

  const insights = useResumeCardInsights(
    view === 'hub' || insightsWanted ? sortedResumes : NO_SUMMARIES,
  );

  const focusedView = view === 'editor';
  const switching = Boolean(activeResume && urlResumeId && activeResume.id !== urlResumeId);
  const keepShowing =
    switching && Boolean(activeResume) && lastShownRef.current === `${view}:${activeResume?.id}`;
  const showFocused = focusedView && Boolean(activeResume) && (!switching || keepShowing);
  const hubWaiting =
    view === 'matches' && (!listLoaded || fetching || (openable.length > 0 && !listError));
  const isParserView = view === 'parser' || view === 'templates';
  const showLanding =
    !loading && !focusedView && view !== 'directory' && !hubWaiting && !isParserView;
  const showOpeningLoader = !loading && ((focusedView && !showFocused) || hubWaiting);

  const activeStudioTab: ResumeStudioTabId =
    view === 'parser' ? 'parser' : view === 'templates' ? 'templates' : 'hub';
  const studioTabs = (
    <ResumeStudioSectionTabs
      activeTab={activeStudioTab}
      onSelectHub={openHub}
      onSelectParserView={(next) => syncResumeSearch({ view: next })}
    />
  );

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

  const fromDirectory = returnTargetRef.current === 'directory';
  const requestDelete = (summary: ResumeSummary) => {
    crud.setDeleteError('');
    crud.dismissDeleteNotice();
    crud.setDeleteTarget({ id: summary.id, title: summary.title });
  };

  const switcher = canCreate ? (
    <ResumeSwitcher
      resumes={sortedResumes}
      insights={insights}
      onRequestInsights={() => setInsightsWanted(true)}
      currentId={activeResume?.id ?? null}
      opening={opening}
      duplicatingId={crud.duplicatingId}
      canCreate={canCreate}
      canDownloadSource={!useLocalResumes && !isAnonymous}
      canBrowseDirectory={configured && !loading}
      canAutoApply={!useLocalResumes && resumes.length > 0}
      aiApplyProLocked={aiApplyPlan === 'locked'}
      atLimit={atResumeLimit}
      sourceLimit={sourceLimit}
      creatingBlank={crud.creatingBlank}
      onOpen={(summary, target) => openResume(summary, target)}
      onPractice={(summary) => openResume(summary, 'editor', 'prepare')}
      onRename={crud.renameResume}
      onDuplicate={(summary) => void crud.duplicateResume(summary)}
      onDelete={requestDelete}
      onDownloadSource={(summary) => void crud.handleDownloadSource(summary)}
      onAdd={setAddMode}
      onStartBlank={() => void crud.startBlankResume()}
      onBrowseDirectory={() => {
        if (confirmDiscard()) openDirectory();
      }}
      onLoadResume={loadResumeForCompare}
    />
  ) : null;

  const notices = (
    <ResumeStudioNotices
      deleteSuccess={crud.deleteSuccess}
      deleteSuccessRef={crud.deleteSuccessRef}
      canUndoDelete={Boolean(crud.deleteUndo)}
      undoBusy={Boolean(crud.deleteUndo && crud.restoringId === crud.deleteUndo.id)}
      onUndoDelete={() => {
        if (crud.deleteUndo) void crud.restoreDeleted(crud.deleteUndo);
      }}
      onDismissDeleteNotice={crud.dismissDeleteNotice}
      openError={openError}
      onDismissOpenError={() => setOpenError('')}
      openingTitle={
        opening && !showOpeningLoader
          ? (resumes.find((summary) => summary.id === opening.id)?.title ?? 'résumé')
          : null
      }
      onCancelOpen={cancelOpen}
      creatingBlankBanner={crud.creatingBlank && !showLanding}
    />
  );
  const hasNotices = Boolean(
    crud.deleteSuccess || openError || (opening && !showOpeningLoader) || crud.creatingBlank,
  );

  return (
    <div
      className="relative isolate flex h-full flex-col overflow-hidden bg-bg"
      data-surface="resumes"
      data-hue="indigo"
      aria-label="Résumé Studio"
    >
      {isViewOnly ? <ViewOnlyBanner feature="Résumé Studio" featureKey="resumes" floating /> : null}

      <div
        ref={scrollFrameRef}
        className={
          view === 'editor' && showFocused
            ? 'relative z-10 flex min-h-0 flex-1 flex-col overflow-hidden'
            : 'jobs-scroll-frame relative z-10 flex min-h-0 flex-1 flex-col overflow-auto'
        }
        {...(keepShowing ? { inert: true, 'aria-busy': true } : {})}
      >
        {showLanding || isParserView ? null : <h1 className="sr-only">{headerTitle}</h1>}
        {loading || showOpeningLoader ? (
          <ResumeStudioLoader
            label={
              loading || (hubWaiting && !resumes.length)
                ? 'Loading Résumé Studio…'
                : 'Opening résumé…'
            }
          />
        ) : view === 'directory' ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <DirectoryPage
              query={directoryQuery}
              onQueryChange={setDirectoryQuery}
              onOpenStudio={handleBack}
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
          <ResumeEditorPanel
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
            {...(!canEditResume && canCreate ? { onSaveAsCopy: crud.saveAsMyCopy } : {})}
            onBranchSnapshot={
              canCreate && !atResumeLimit
                ? (snapshot) => void crud.branchSnapshotToSlot(snapshot)
                : undefined
            }
            onDirtyChange={handleEditorDirtyChange}
            onDockChange={handleDockChange}
            leaving={keepShowing}
            onSaved={(r) => {
              refreshHeldResume(r);
              setResumes((prev) => buildResumeSummaryPatch(prev, r, summaryOf));
            }}
          />
        ) : isParserView ? (
          <ResumeStudioParserView
            mode={view === 'templates' ? 'templates' : 'parser'}
            views={studioTabs}
          />
        ) : showLanding ? (
          <ResumeHub
            resumes={sortedResumes}
            insights={insights}
            views={studioTabs}
            notices={notices}
            recentlyDeleted={
              <RecentlyDeleted
                items={deletedResumes.items}
                retentionDays={deletedResumes.retentionDays}
                atLimit={atResumeLimit}
                sourceLimit={sourceLimit}
                restoringId={crud.restoringId}
                error={crud.trashError}
                onRestore={(item) =>
                  void crud.restoreDeleted({ id: item.id, title: item.title }, true)
                }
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
            sourceLimit={sourceLimit}
            creatingBlank={crud.creatingBlank}
            opening={opening}
            duplicatingId={crud.duplicatingId}
            library={library}
            onLibraryChange={setLibrary}
            onUploaded={handleFileUploaded}
            onStartBlank={(bp) => void crud.startBlankResume(bp)}
            onAdd={setAddMode}
            onOpen={(summary, target, panel) => openResume(summary, target, panel)}
            onRename={crud.renameResume}
            onDuplicate={(summary) => void crud.duplicateResume(summary)}
            onDelete={requestDelete}
            onDownloadSource={(summary) => void crud.handleDownloadSource(summary)}
            onUpdateFromFile={(summary, file) => void crud.openUpdateFromFile(summary, file)}
            onLoadResume={loadResumeForCompare}
            onOpenSettings={() => openSettings()}
            onBrowseDirectory={() => openDirectory()}
          />
        ) : null}
      </div>

      {hasNotices && !showLanding ? <div className="resume-page-notices">{notices}</div> : null}

      <ResumesPageDialogs
        deleteTarget={crud.deleteTarget}
        deleting={crud.deleting}
        deleteError={crud.deleteError}
        useLocalResumes={useLocalResumes}
        onCancelDelete={() => {
          crud.setDeleteTarget(null);
          crud.setDeleteError('');
        }}
        onConfirmDelete={() => void crud.confirmDelete()}
        canCreate={canCreate}
        addMode={addMode}
        onAddModeChange={setAddMode}
        onAdded={handleFileUploaded}
        onStartBlank={(bp) => void crud.startBlankResume(bp)}
        creatingBlank={crud.creatingBlank}
        onOpenSettings={() => openSettings()}
        atResumeLimit={atResumeLimit}
        sourceLimit={sourceLimit}
        updateTarget={crud.updateTarget}
        onCloseUpdate={() => crud.setUpdateTarget(null)}
        onApplyMerge={(nextMapping, sourceName) =>
          void crud.applyHubUpdateMerge(nextMapping, sourceName)
        }
      />
    </div>
  );
}
