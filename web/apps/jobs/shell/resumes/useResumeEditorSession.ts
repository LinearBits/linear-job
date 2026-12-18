import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useMediaQuery } from '@/lib/utils/useMediaQuery';
import { useToast } from '@linearbits/shared/ui/toast';
import { useReportUnsavedEdits } from '@jobs/hooks/useUnsavedEdits';
import { useJobsStudioOptional } from '@jobs/shell/studio/JobsStudioContext';
import type { Resume, ResumeMapping } from './data/resumesApi';
import { estimateResumePages } from './customize/resumeEditorInsights';
import { draftExportFor } from './export/draftExport';
import { resumePlainText } from './export/resumePlainText';
import { useResumeHistory } from './history/useResumeHistory';
import { useResumeMatches } from './matches/useResumeMatches';
import { parseNotices, unresolvedNoticeCount } from './parseDiagnostics';
import { useParseProposalReview } from './proposal/ParseProposalReview';
import type { OutlineSectionId } from './ResumeOutline';
import { hasOriginalFile, useResumePageView } from './source/OriginalFileView';
import { dockRailTabs, studioPanels } from './studio/StudioDock';
import type { StageLens, StageZoom } from './studio/StudioStage';
import { resumeStats } from './studio/resumeFixers';
import { useStudioOutlineTelemetry } from './studio/studioDensity';
import { keywordCoverage } from './studio/targetJob';
import { useCanvasBulletRewrite, useStudioExtraCommands } from './studio/useResumeStudioHelpers';
import {
  useAutosave,
  useReadAloud,
  useResumeAiRoute,
  useVectorIndex,
} from './studio/useStudioServices';
import { useStudioTailor } from './studio/useStudioTailor';
import { useTargetJob } from './studio/useTargetJob';
import { useResumeEditorState } from './useResumeEditorState';
import { useResumeEditorWorkflows } from './useResumeEditorWorkflows';
import {
  DRAFT_BLOCKS_BASE_EDIT,
  useCoachSummary,
  useStudioPreferences,
  type ResumePanelRequest,
} from './resumeEditorStudioUtils';
import type { ResumeEditorTab } from './workspace/resumeWorkspaceTypes';
import { useResumeCommands } from './workspace/useResumeCommands';
import { useResumeShortcuts } from './workspace/useResumeShortcuts';

export interface UseResumeEditorSessionArgs {
  resume: Resume;
  readOnly: boolean;
  owned: boolean;
  initialTab: ResumeEditorTab;
  panelRequest: ResumePanelRequest | null;
  showMatches: boolean;
  onBack?: (() => void) | undefined;
  backLabel: string;
  onSaved: (r: Resume) => void;
  onSaveAsCopy?: (() => Promise<{ ok: boolean; error?: string }>) | undefined;
  onDirtyChange?: ((dirty: boolean) => void) | undefined;
  leaving: boolean;
  onDockChange?: ((tab: ResumeEditorTab | null, resumeId: string) => void) | undefined;
  persistResume?:
    | ((patch: {
        title: string;
        mapping: ResumeMapping;
        isPublic: boolean;
      }) => Promise<Resume | null>)
    | undefined;
}

export function useResumeEditorSession({
  resume,
  readOnly,
  owned,
  initialTab,
  panelRequest,
  showMatches,
  onBack,
  backLabel,
  onSaved,
  onSaveAsCopy,
  onDirtyChange,
  leaving,
  onDockChange,
  persistResume,
}: UseResumeEditorSessionArgs) {
  const state = useResumeEditorState({
    resume,
    readOnly,
    onSaved,
    onSaveAsCopy,
    persistResume,
  });
  const { mapping, setMapping, title, setTitle, isPublic, setIsPublic, isDirty } = state;
  const { push: toast } = useToast();
  const narrow = useMediaQuery('(max-width: 1023px)');
  // An uploaded file shows as itself first; the editable version is a click away.
  const hasFile = hasOriginalFile(resume, { isGuest: state.isGuest, owner: owned || !readOnly });
  const [pageView, setPageView] = useResumePageView(resume.id);
  /** Edit, Design, Find and outline jumps work on the page: they bring the editable version. */
  const showEditable = useCallback(() => {
    if (hasFile && pageView === 'file') setPageView('edit');
  }, [hasFile, pageView, setPageView]);

  const dockTabs = useMemo(
    () => studioPanels({ readOnly, owned, showMatches }),
    [owned, readOnly, showMatches],
  );
  const railTabs = useMemo(() => dockRailTabs(dockTabs), [dockTabs]);
  // On phones the sheet is too small to type on. Open the fields with Preview one tap away.
  const [dock, setDock] = useState<ResumeEditorTab | null>(() => {
    if (!dockTabs.includes(initialTab)) return null;
    if (initialTab !== 'edit') return initialTab;
    // The uploaded file is on show: Edit waits until the editable version is asked for.
    if (hasFile && pageView === 'file') return null;
    return typeof window !== 'undefined' && (window.innerWidth < 640 || window.innerWidth >= 1680)
      ? 'edit'
      : null;
  });
  useEffect(() => {
    onDockChange?.(dock, resume.id);
  }, [dock, onDockChange, resume.id]);
  const [focusMode, setFocusMode] = useState(false);
  const [railPinNonce, setRailPinNonce] = useState(0);
  const [encSkillId, setEncSkillId] = useState<string | null>(null);
  const lastOpenDockRef = useRef<ResumeEditorTab>('edit');
  useEffect(() => {
    if (dock) lastOpenDockRef.current = dock;
  }, [dock]);

  // The page's view (the status bar's lenses and zoom).
  const [lens, setLens] = useState<StageLens | null>(null);
  const [pageBreaks, setPageBreaks] = useState(true);
  const [guides, setGuides] = useState(false);
  const [zoom, setZoom] = useState<StageZoom>('fit');
  const [zoomScale, setZoomScale] = useState(1);
  const [findOpen, setFindOpen] = useState(false);
  const openFind = useCallback(() => {
    showEditable();
    setFindOpen(true);
  }, [showEditable]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [translateOpen, setTranslateOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [updateOpen, setUpdateOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  // Inside Jobs the shortcuts live in one sheet for every page (its `?` is global);
  // a bare studio (tests, embeds) keeps its own résumé sheet.
  const requestStudioShortcuts = useJobsStudioOptional()?.requestOpenShortcuts;
  const openShortcuts = useCallback(() => {
    if (requestStudioShortcuts) requestStudioShortcuts();
    else setShortcutsOpen(true);
  }, [requestStudioShortcuts]);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [selectedSection, setSelectedSection] = useState<OutlineSectionId | null>(null);
  // The section a line of the File panel's X-ray points at, lit on the page.
  const [sourceSpot, setSourceSpot] = useState<string | null>(null);
  // The page measures itself only while the editable view is mounted. Opening on
  // "Your file" left a hard-coded 1 page in the status bar and the export check,
  // so until a measurement lands the count comes from the layout estimate.
  const [measuredPages, setPages] = useState<number | null>(null);
  const estimatedPages = useMemo(
    () => Math.max(1, Math.round(estimateResumePages(mapping).pageUtilization * 10) / 10),
    [mapping],
  );
  const pages = measuredPages ?? estimatedPages;
  const { pageTarget, setPageTarget, spellcheck, setSpellcheck, explain, setExplain } =
    useStudioPreferences(resume.id, (resume.mapping.experience ?? []).length > 3 ? 2 : 1);
  const [connectAiOpen, setConnectAiOpen] = useState(false);
  const showConnectAi = useCallback(() => setConnectAiOpen(true), []);
  const matchingId = showMatches && !readOnly && !state.isGuest ? resume.id : null;
  const matches = useResumeMatches(
    matchingId,
    `${resume.mappingVersion ?? ''}:${resume.updatedAt}`,
    isDirty,
  );
  const applyVersion = useCallback(
    (next: { title: string; mapping: ResumeMapping; isPublic?: boolean | undefined }) => {
      setTitle(next.title);
      setMapping(next.mapping);
      if (typeof next.isPublic === 'boolean') setIsPublic(next.isPublic);
    },
    [setIsPublic, setMapping, setTitle],
  );
  const history = useResumeHistory({
    resume,
    title,
    mapping,
    isPublic,
    isDirty,
    enabled: !readOnly && !leaving,
    apply: applyVersion,
    onError: (message) => toast(message, 'bad'),
  });

  // AI reads the saved résumé, so flush pending edits first.
  const flushBeforeAi = useCallback(async () => {
    if (!isDirty) return true;
    if (state.busy) {
      toast('Saving your edits — try AI again in a moment.', 'info');
      return false;
    }
    const saved = await state.save();
    if (!saved) toast('Save your edits first: AI works from the saved résumé.', 'bad');
    return saved;
  }, [isDirty, state, toast]);

  const target = useTargetJob(resume.id, mapping);
  const tailor = useStudioTailor({
    resumeId: resume.id,
    title: title || resume.title,
    mapping,
    canSaveVariants: !readOnly && !state.isGuest,
    target,
    setMapping,
    takeSnapshot: history.takeSnapshot,
    onAiNotConfigured: showConnectAi,
    beforeAi: flushBeforeAi,
  });
  const { ensureVariants, editDraft } = tailor;
  useEffect(() => {
    ensureVariants();
  }, [ensureVariants]);

  // While a tailored draft or variant is on the page, every tool edits that
  // draft: writing the hidden base résumé would vanish on Apply.
  const draftOpen = tailor.draft !== null;
  const shownMapping = tailor.draft?.mapping ?? mapping;
  // History restore and file updates replace the résumé, not the draft: off
  // while a draft is on the page, or Apply would silently throw them away.
  const baseEditBlocked = draftOpen ? DRAFT_BLOCKS_BASE_EDIT : undefined;
  // PDF/Word/storage render the saved résumé: a draft exports only as a saved variant.
  const draftExport = useMemo(
    () => draftExportFor(tailor.draft, tailor.variants, tailor.exportVariant),
    [tailor.draft, tailor.exportVariant, tailor.variants],
  );
  const editShown = useCallback(
    (update: ResumeMapping | ((current: ResumeMapping) => ResumeMapping)) => {
      if (draftOpen) editDraft(update);
      else setMapping(update);
    },
    [draftOpen, editDraft, setMapping],
  );
  // Leaving with an unsaved draft asks too, not only with unsaved résumé edits.
  const unsavedWork = isDirty || tailor.unsaved;
  useEffect(() => {
    onDirtyChange?.(unsavedWork);
  }, [onDirtyChange, unsavedWork]);
  // The palette, header links and Back ask before unmounting these edits.
  useReportUnsavedEdits(unsavedWork || draftOpen);
  useEffect(() => {
    if (!tailor.unsaved) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [tailor.unsaved]);
  // A tailored draft previews on the page, so the page shows it rather than the file.
  const showFile = hasFile && pageView === 'file' && !tailor.draft;
  const proposalReview = useParseProposalReview({ resume, state, toast });
  const shownTarget = useMemo(
    () =>
      tailor.draft && target.keywords.length > 0
        ? { ...target, coverage: keywordCoverage(tailor.draft.mapping, target.keywords) }
        : target,
    [tailor.draft, target],
  );
  const stageKeywords = useMemo(
    () => target.keywords.map((keyword) => keyword.label),
    [target.keywords],
  );

  const { route: aiRoute, refresh: refreshAiRoute } = useResumeAiRoute();
  const vector = useVectorIndex(resume.id, !readOnly && !state.isGuest, resume.updatedAt);
  // Never autosave over a re-parse in flight: its result waits for the edits to be reverted.
  const { autosave, setAutosave } = useAutosave({
    enabled:
      !readOnly &&
      !leaving &&
      !tailor.draft &&
      resume.parseStatus !== 'processing' &&
      !state.processBusy &&
      !state.processRefreshPending &&
      !state.saveConflict,
    dirty: isDirty,
    busy: state.busy,
    revision: state.editRevision,
    save: () => void state.save(),
  });
  const readAloud = useReadAloud();

  const outstandingNotes = useMemo(
    () => unresolvedNoticeCount(parseNotices(resume.parseDiagnostics, mapping)),
    [resume.parseDiagnostics, mapping],
  );

  const openDock = useCallback(
    (next: ResumeEditorTab) => {
      if (!dockTabs.includes(next)) return;
      if (next === 'edit' || next === 'design') showEditable();
      setFocusMode(false);
      setDock(next);
    },
    [dockTabs, showEditable],
  );
  const changeDock = useCallback(
    (next: ResumeEditorTab | null) => {
      if (next === 'edit' || next === 'design') showEditable();
      setDock(next);
    },
    [showEditable],
  );

  const workflows = useResumeEditorWorkflows({
    resume,
    readOnly,
    state,
    history,
    tailor,
    target,
    aiRoute,
    showFile,
    showEditable,
    setPageView,
    openDock,
    setReviewOpen,
    setSelectedSection,
    showConnectAi,
    flushBeforeAi,
    pages,
    pageTarget,
    draftExport,
    shownMapping,
    editShown,
    toast,
  });

  // Only requests made after mount: one from before belongs to another résumé.
  const handledPanelRequest = useRef(panelRequest?.nonce);
  useEffect(() => {
    if (!panelRequest || panelRequest.nonce === handledPanelRequest.current) return;
    handledPanelRequest.current = panelRequest.nonce;
    openDock(panelRequest.tab);
  }, [openDock, panelRequest]);

  const statsMapping = useDeferredValue(shownMapping);
  const stats = useMemo(
    () => resumeStats(resumePlainText(statsMapping), statsMapping),
    [statsMapping],
  );

  const toggleReadAloud = useCallback(() => {
    if (readAloud.speaking) readAloud.stop();
    else readAloud.speak(resumePlainText(shownMapping));
  }, [readAloud, shownMapping]);

  const coach = useCoachSummary(shownMapping);
  const { spaceBudget, encAudit, encCatalog } = useStudioOutlineTelemetry(shownMapping);
  const openEncyclopediaSkill = useCallback(
    (skillId: string) => {
      setEncSkillId(skillId);
      openDock('encyclopedia');
    },
    [openDock],
  );
  const handleCanvasRewriteBullet = useCanvasBulletRewrite({
    resumeId: resume.id,
    readOnly,
    aiRoute,
    shownMapping,
    target,
    flushBeforeAi,
    showConnectAi,
    editShown,
    toast,
  });

  const extraCommands = useStudioExtraCommands({
    readOnly,
    target,
    tailor,
    aiRoute,
    showConnectAi,
    pages,
    pageTarget,
    shrinkToFit: workflows.shrinkToFit,
    autosave,
    setAutosave,
    coachFixes: coach.fixes,
    nextFix: workflows.nextFix,
    shownMapping,
    showAllSections: workflows.showAllSections,
    aliasCount: encAudit.aliasNormalizations.length,
    encCatalog,
    editShown,
    toast,
    spellcheck,
    setSpellcheck,
    readAloud,
    toggleReadAloud,
    toggleLeftRail: () => setRailPinNonce((n) => n + 1),
    toggleRightDock: () => changeDock(dock ? null : lastOpenDockRef.current),
  });

  const commands = useResumeCommands({
    enabled: paletteOpen,
    state,
    history,
    onBack,
    backLabel,
    readOnly,
    openSideTab: openDock,
    sideTabs: dockTabs,
    shortcutTabs: railTabs,
    jumpToField: workflows.jumpToField,
    focusMode,
    toggleFocusMode: () => setFocusMode((value) => !value),
    openFind,
    openShortcuts,
    extraCommands,
    guardExport: workflows.exportGuard.guard,
    draftExport,
  });

  useResumeShortcuts({
    palette: () => setPaletteOpen(true),
    ...(readOnly
      ? {}
      : {
          save: () => {
            if (state.busy) return;
            if (tailor.unsaved) {
              toast('The tailored draft isn’t kept yet: apply it or save it as a variant.', 'info');
            }
            void state.save();
          },
          snapshot: workflows.takeSnapshot,
        }),
    exportPdf: () => void workflows.serverExport('pdf'),
    find: openFind,
    focusMode: () => setFocusMode((value) => !value),
    sideTab: (index) => {
      const next = railTabs[index];
      if (next) openDock(next);
    },
    toggleLeftRail: () => setRailPinNonce((n) => n + 1),
    toggleRightDock: () => changeDock(dock ? null : lastOpenDockRef.current),
    help: requestStudioShortcuts ? undefined : () => setShortcutsOpen(true),
  });

  return {
    state,
    toast,
    narrow,
    dockState: {
      dock,
      dockTabs,
      openDock,
      changeDock,
      reviewOpen,
      setReviewOpen,
      railPinNonce,
      encSkillId,
      openEncyclopediaSkill,
    },
    view: {
      hasFile,
      setPageView,
      showFile,
      focusMode,
      setFocusMode,
      lens,
      setLens,
      pageBreaks,
      setPageBreaks,
      guides,
      setGuides,
      zoom,
      setZoom,
      zoomScale,
      setZoomScale,
      findOpen,
      setFindOpen,
      openFind,
      selectedSection,
      setSelectedSection,
      sourceSpot,
      setSourceSpot,
      pages,
      setPages,
    },
    dialogs: {
      paletteOpen,
      setPaletteOpen,
      shareOpen,
      setShareOpen,
      translateOpen,
      setTranslateOpen,
      exportOpen,
      setExportOpen,
      updateOpen,
      setUpdateOpen,
      shortcutsOpen,
      setShortcutsOpen,
      openShortcuts,
      connectAiOpen,
      setConnectAiOpen,
      showConnectAi,
    },
    prefs: {
      pageTarget,
      setPageTarget,
      spellcheck,
      setSpellcheck,
      explain,
      setExplain,
      autosave,
      setAutosave,
    },
    services: {
      aiRoute,
      refreshAiRoute,
      vector,
      readAloud,
      toggleReadAloud,
      flushBeforeAi,
      handleCanvasRewriteBullet,
    },
    matches,
    history,
    target,
    tailor,
    draftOpen,
    shownMapping,
    baseEditBlocked,
    draftExport,
    editShown,
    proposalReview,
    shownTarget,
    stageKeywords,
    outstandingNotes,
    workflows,
    stats,
    coach,
    spaceBudget,
    encAudit,
    commands,
  };
}
