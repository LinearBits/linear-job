import {
  Suspense,
  lazy,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Check,
  Copy,
  FileScan,
  FileUp,
  History,
  Languages,
  Link2,
  Loader2,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { isLocalId } from '@jobs/lib/persistence/localId';
import { ResumeShareDialog } from './share/ResumeShareDialog';
import { ResumeTranslateDialog } from './share/ResumeTranslateDialog';
import { relativeTime } from '@linearbits/shared/ui/relativeTime';
import { cn } from '@/lib/utils/cn';
import { useMediaQuery } from '@/lib/utils/useMediaQuery';
import { useToast } from '@linearbits/shared/ui/toast';
import { useJobsStudioOptional } from '@jobs/shell/studio/JobsStudioContext';
import { coachResume, type CoachFinding } from './coach/resumeCoach';
import {
  RESUME_SECTION_IDS,
  downloadResumeSource,
  editResume,
  type Resume,
  type ResumeSourceLayout,
  type ResumeDesignRecommendation,
  type ResumeDiffChange,
  type ResumeMapping,
  type ResumePresentation,
  type ResumeSectionId,
  type TokenSavingsStats,
} from './data/resumesApi';
import {
  canMoveResumeTarget,
  moveResumeTarget,
  resetResumeVisualDesign,
  setResumeSectionHidden,
} from './customize/editorModel';
import { isOpenAIKeyError } from './formatResumeAiError';
import { ResumeAiStudioBar, type ResumeAiDiffResult } from './ai/ResumeAiStudioBar';
import { draftExportFor, type ServerExportFormat } from './export/draftExport';
import { ResumeExportDialog } from './export/ResumeExportDialog';
import { estimateResumePages } from './customize/resumeEditorInsights';
import { ResumeHistoryPanel } from './history/ResumeHistoryPanel';
import { useResumeHistory } from './history/useResumeHistory';
import { parseStatusLabel, parseStatusTone } from './library/resumeSummary';
import { ResumeUpdateDialog } from './library/ResumeUpdateDialog';
import { useResumeMatches } from './matches/useResumeMatches';
import { ResumeMatchesPanel } from './matches/ResumeMatchesPanel';
import { MeaningPanel } from './meaning/MeaningPanel';
import { EncyclopediaPanel } from './encyclopedia/EncyclopediaPanel';
import { useCanvasBulletRewrite, useStudioExtraCommands } from './studio/useResumeStudioHelpers';
import { parseNotices, unresolvedNoticeCount } from './parseDiagnostics';
import { ResumeEditorActionBar } from './ResumeEditorActionBar';
import { ResumeEditorForm } from './ResumeEditorForm';
import {
  ResumeSectionJump,
  ResumeOutline,
  outlinePageSections,
  outlineSectionOf,
  type OutlineSectionId,
} from './ResumeOutline';
import { ResumeParseStrip, parseStripSummary } from './ResumeParseStrip';
import { useResumeEditorState } from './useResumeEditorState';
import { resumePartPlainText, resumePlainText } from './export/resumePlainText';
import { FindReplaceBar } from './workspace/FindReplaceBar';
import {
  ResumeCommandPalette,
  ResumeShortcutSheet,
} from './workspace/ResumeCommandPalette';
import { ResumePopover } from './workspace/ResumePopover';
import { ResumeDesignPanel } from './workspace/ResumeStudioPanels';
import { useResumeCommands } from './workspace/useResumeCommands';
import { useResumeShortcuts } from './workspace/useResumeShortcuts';
import { flashResumeField } from './workspace/ResumeWorkspaceUi';
import type { ResumeEditorTab } from './workspace/resumeWorkspaceTypes';
import { ResumeAIDiffModal } from './ai/ResumeAIDiffModal';
import { ConnectAIProviderDialog } from './ai/ConnectAIProviderDialog';
import { usePlaceholderExportGuard } from './ai/PlaceholderWarningDialog';
import { ReviewPanel } from './studio/ReviewPanel';
import { StudioDock, dockRailTabs, studioPanels } from './studio/StudioDock';
import { SourcePanel } from './source/SourcePanel';
import {
  OriginalFileView,
  ResumeViewSwitch,
  hasOriginalFile,
  useResumePageView,
} from './source/OriginalFileView';
import {
  ParseProposalBanner,
  ParseProposalDialog,
  useParseProposalReview,
} from './proposal/ParseProposalReview';
import { ORIGINAL_TEMPLATE_ID, restoreOriginalLook, withTemplate } from './source/originalTemplate';
import { StudioStrength, TargetJobPill, VariantSwitcher } from './studio/StudioSignals';
import {
  StageLensControls,
  StageZoomControls,
  StudioStage,
  type StageLens,
  type StageZoom,
} from './studio/StudioStage';
import { StudioStatusBar } from './studio/StudioStatusBar';
import { TailorPanel } from './studio/TailorPanel';
import { resumeStats, tighterPresentation } from './studio/resumeFixers';
import { keywordCoverage, targetLabel } from './studio/targetJob';
import {
  applyStudioDensity,
  readStudioDensity,
  useStudioOutlineTelemetry,
} from './studio/studioDensity';
import {
  useAutosave,
  useReadAloud,
  useResumeAiRoute,
  useVectorIndex,
} from './studio/useStudioServices';
import { useStudioTailor } from './studio/useStudioTailor';
import { useTargetJob } from './studio/useTargetJob';
import { ResumeEditorAlert } from './ResumeEditorAlert';
import { useReportUnsavedEdits } from '@jobs/hooks/useUnsavedEdits';
import './studio/studio.css';
import './studio/studio-compact.css';

const PrepareWithLinearBitsPanel = lazy(() =>
  import('./prepare/PrepareWithLinearBits').then((module) => ({
    default: module.PrepareWithLinearBitsPanel,
  })),
);

export type { ResumeEditorTab } from './workspace/resumeWorkspaceTypes';

/** A dock panel asked of a studio already on screen; a new `nonce` asks again. */
export interface ResumePanelRequest {
  tab: ResumeEditorTab;
  nonce: number;
}

const PAGE_TARGET_KEY = 'jobs.resume.pageTarget.v1.';

function readPageTarget(resumeId: string, fallback: number): number {
  try {
    const raw = Number(window.localStorage.getItem(PAGE_TARGET_KEY + resumeId));
    return raw >= 1 && raw <= 3 ? raw : fallback;
  } catch {
    return fallback;
  }
}

/** Where on the résumé page to scroll: the first selector found wins. */
interface PageJump {
  selectors: readonly string[];
  block: ScrollLogicalPosition;
}

function scrollStage({ selectors, block }: PageJump): void {
  for (const selector of selectors) {
    const node = document.querySelector<HTMLElement>(`.rstudio-stage ${selector}`);
    if (node) {
      node.scrollIntoView?.({ behavior: 'smooth', block });
      return;
    }
  }
}

/** Canvas sections → outline rows. */
function outlineOfSection(section: ResumeSectionId | 'header' | null): OutlineSectionId | null {
  if (!section) return null;
  if (section === 'header') return 'contact';
  if (section === 'awards' || section === 'publications' || section === 'languages') return 'more';
  return section;
}

const DRAFT_BLOCKS_BASE_EDIT =
  'Apply or close the tailored draft first: this changes your résumé, not the draft on the page.';

const AI_DRAFT_BLOCK =
  'AI works on your résumé: apply the tailored draft or go back to the résumé first.';
const SPELLCHECK_KEY = 'jobs.resume.spellcheck.v1';
const EXPLAIN_KEY = 'jobs.resume.explain.v1';

function readExplain(): boolean {
  try {
    return window.localStorage.getItem(EXPLAIN_KEY) !== 'off';
  } catch {
    return true;
  }
}

function readSpellcheck(): boolean {
  try {
    return window.localStorage.getItem(SPELLCHECK_KEY) !== 'off';
  } catch {
    return true;
  }
}

/** The page section the Spotlight lens keeps lit for an outline row. */
function spotlightOf(id: OutlineSectionId | null): ResumeSectionId | null {
  if (!id || id === 'contact') return null;
  return id === 'more' ? 'awards' : id;
}

/** A page section the File panel's X-ray points at; the header and unplaced lines light nothing. */
function spotlightFromSource(section: string | null): ResumeSectionId | null {
  return section && (RESUME_SECTION_IDS as readonly string[]).includes(section)
    ? (section as ResumeSectionId)
    : null;
}

/** A design suggestion with something to apply (the rationale alone is not). */
function suggestsDesign(design: ResumeDesignRecommendation | undefined): boolean {
  return Object.entries(design ?? {}).some(([key, value]) =>
    key === 'rationale' ? false : Array.isArray(value) ? value.length > 0 : Boolean(value),
  );
}

/**
 * The Résumé Studio — one page for editing and tailoring. The résumé itself
 * fills the centre and is edited in place; the outline sits on the left, the
 * tools dock on the right (Edit · Improve · Tailor · Prepare · Design ·
 * History), one command bar on top and a status bar below. Tailoring never
 * leaves the page: drafts and variants preview in the centre.
 */
export function ResumeEditor({
  resume,
  readOnly = false,
  initialTab = 'edit',
  panelRequest = null,
  switcher,
  showMatches = false,
  onBack,
  backLabel = 'Résumés',
  onSaved,
  onSaveAsCopy,
  onBranchSnapshot,
  onDirtyChange,
  persistResume,
  owned = false,
  leaving = false,
  onDockChange,
}: {
  resume: Resume;
  readOnly?: boolean;
  /** The viewer owns this résumé, so read-only means their plan, not someone else's file. */
  owned?: boolean;
  initialTab?: ResumeEditorTab;
  /** Opens a dock panel after mount (the switcher's Practice on the open résumé). */
  panelRequest?: ResumePanelRequest | null;
  /** The résumé switcher (library popover), shown beside the title. */
  switcher?: ReactNode;
  showMatches?: boolean;
  /** Only given when the résumé was opened from somewhere to return to. */
  onBack?: () => void;
  backLabel?: string;
  onSaved: (r: Resume) => void;
  onSaveAsCopy?: () => Promise<{ ok: boolean; error?: string }>;
  /** Branches a snapshot into a new résumé slot when `< 4` slots exist. */
  onBranchSnapshot?: ((snapshot: { title: string; mapping: ResumeMapping }) => void) | undefined;
  onDirtyChange?: (dirty: boolean) => void;
  /**
   * The page is switching to another résumé and this one is on its way out (its
   * unsaved edits were discarded at the prompt): nothing may save it any more.
   */
  leaving?: boolean;
  /** The open dock panel changed (null: closed), so the page can keep it in the URL. */
  onDockChange?: ((tab: ResumeEditorTab | null, resumeId: string) => void) | undefined;
  persistResume?: (patch: {
    title: string;
    mapping: ResumeMapping;
    isPublic: boolean;
  }) => Promise<Resume | null>;
}) {
  const state = useResumeEditorState({
    resume,
    readOnly,
    onSaved,
    onSaveAsCopy,
    persistResume,
  });
  const {
    mapping,
    setMapping,
    title,
    setTitle,
    isPublic,
    setIsPublic,
    isDirty,
    copying,
    copyError,
    saveError,
    exportError,
    storageNotice,
    openSettings,
    openStorageSettings,
    showParseNotice,
    editorFormRef,
    handleSaveAsCopy,
    onSaveAsCopy: canSaveAsCopy,
  } = state;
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
  const [pageTarget, setPageTargetState] = useState(() =>
    readPageTarget(resume.id, (resume.mapping.experience ?? []).length > 3 ? 2 : 1),
  );
  const [shrinking, setShrinking] = useState(false);
  const [aiDiff, setAiDiff] = useState<{
    title: string;
    original: ResumeMapping;
    updated: ResumeMapping;
    changes: ResumeDiffChange[];
    hasPlaceholders: boolean;
    tokenSavings?: TokenSavingsStats | undefined;
    provider?: string | undefined;
    model?: string | undefined;
    design?: ResumeDesignRecommendation | undefined;
  } | null>(null);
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
  const [spellcheck, setSpellcheckState] = useState(readSpellcheck);
  const [explain, setExplainState] = useState(readExplain);
  const setExplain = useCallback((on: boolean) => {
    setExplainState(on);
    try {
      window.localStorage.setItem(EXPLAIN_KEY, on ? 'on' : 'off');
    } catch {
      // This visit only.
    }
  }, []);
  const setSpellcheck = useCallback((on: boolean) => {
    setSpellcheckState(on);
    try {
      window.localStorage.setItem(SPELLCHECK_KEY, on ? 'on' : 'off');
    } catch {
      // This visit only.
    }
  }, []);

  const setPageTarget = useCallback(
    (count: number) => {
      setPageTargetState(count);
      try {
        window.localStorage.setItem(PAGE_TARGET_KEY + resume.id, String(count));
      } catch {
        // Kept for this visit only.
      }
    },
    [resume.id],
  );

  // Shrink to fit: one presentation step per measured render until it fits.
  const shrinkToFit = useCallback(() => {
    if (readOnly || tailor.draft) return;
    // It measures the editable page after every step.
    showEditable();
    history.takeSnapshot('Before shrink to fit');
    setShrinking(true);
  }, [history, readOnly, showEditable, tailor.draft]);
  useEffect(() => {
    if (!shrinking) return;
    if (pages <= pageTarget + 0.02) {
      setShrinking(false);
      toast(`Fits on ${pageTarget} ${pageTarget === 1 ? 'page' : 'pages'}.`, 'good');
      return;
    }
    const next = tighterPresentation(mapping.presentation);
    if (!next) {
      setShrinking(false);
      toast(
        'As tight as it goes without cutting words — try Review’s fixes or AI “Cut to 1 page”.',
        'info',
      );
      return;
    }
    // Wait for the page to re-measure after the previous step before taking another.
    const timer = window.setTimeout(() => {
      setMapping((m) => ({ ...m, presentation: next }));
    }, 160);
    return () => window.clearTimeout(timer);
  }, [mapping.presentation, pageTarget, pages, setMapping, shrinking, toast]);

  const handleAiDiffReady = useCallback(
    (res: ResumeAiDiffResult, actionName: string) => {
      // Older servers send `null` for "no changes".
      const changes = res.changes ?? [];
      const design = 'design' in res && suggestsDesign(res.design) ? res.design : undefined;
      if (changes.length === 0 && !design) {
        toast(`${actionName}: AI found nothing to change.`, 'info');
        return;
      }
      setAiDiff({
        title: actionName,
        original: res.original,
        updated: res.mapping,
        changes,
        hasPlaceholders: res.hasPlaceholders,
        tokenSavings: res.tokenSavings,
        provider: res.provider,
        model: res.model,
        design,
      });
    },
    [toast],
  );

  const handleAiFixFinding = useCallback(
    async (finding: CoachFinding) => {
      if (readOnly) return;
      // Without a key the request can only be refused: offer the key first.
      if (aiRoute && !aiRoute.available) {
        showConnectAi();
        return;
      }
      if (!(await flushBeforeAi())) return;
      const instruction = `Fix this résumé issue (${finding.title}): ${finding.detail}${
        finding.excerpt ? ` Excerpt: "${finding.excerpt}"` : ''
      }`;
      toast('Rewriting the matching chunks with AI…', 'info');
      try {
        const res = await editResume(resume.id, instruction, {
          scope: 'auto',
          ...(target.target.role ? { targetRole: target.target.role } : {}),
        });
        if (!res.ok) {
          if (isOpenAIKeyError(res.error)) showConnectAi();
          else toast(res.error, 'bad');
          return;
        }
        handleAiDiffReady(res.data, `AI fix: ${finding.title}`);
      } catch {
        toast('Unable to reach the AI provider.', 'bad');
      }
    },
    [
      aiRoute,
      flushBeforeAi,
      handleAiDiffReady,
      readOnly,
      resume.id,
      showConnectAi,
      target.target.role,
      toast,
    ],
  );

  const handleApplyAiDiff = useCallback(
    (merged: ResumeMapping, acceptedCount: number) => {
      history.takeSnapshot(`Before AI (${acceptedCount} changes)`, 'ai');
      setAiDiff(null);
      const applied = `Applied ${acceptedCount} AI changes. The previous version is in History.`;
      void state.saveMapping(merged).then((saved) => saved && toast(applied, 'good'));
    },
    [history, state, toast],
  );

  const updatePresentation = useCallback(
    (patch: Partial<ResumePresentation>) => {
      editShown((m) => ({ ...m, presentation: { ...(m.presentation ?? {}), ...patch } }));
    },
    [editShown],
  );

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

  const revealReview = useCallback(() => {
    openDock('edit');
    setReviewOpen(true);
    window.requestAnimationFrame(() => {
      const review = editorFormRef.current?.querySelector<HTMLElement>('[data-resume-review]');
      review?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
      review?.focus({ preventScroll: true });
    });
  }, [editorFormRef, openDock]);

  // A jump asked for while the uploaded file is on show: the editable (or
  // rebuilt) page replaces it first, and the scroll runs once that page is in.
  const [pageJump, setPageJump] = useState<PageJump | null>(null);
  const scrollPageTo = useCallback(
    (jump: PageJump) => {
      if (!showFile) {
        scrollStage(jump);
        return;
      }
      setPageView('edit');
      setPageJump(jump);
    },
    [setPageView, showFile],
  );
  useEffect(() => {
    if (!pageJump || showFile) return;
    const frame = window.requestAnimationFrame(() => {
      setPageJump(null);
      scrollStage(pageJump);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [pageJump, showFile]);

  /** Scrolls the page to a field (or section) and, when editable, flashes it in the Edit dock. */
  const jumpToField = useCallback(
    (fieldPath: string) => {
      const section = fieldPath.split('.', 1)[0] ?? '';
      scrollPageTo({
        // The rebuilt (read-only) page marks sections, not fields.
        selectors: [
          `[data-resume-field="${CSS.escape(fieldPath)}"]`,
          ...((RESUME_SECTION_IDS as readonly string[]).includes(section)
            ? [`[data-resume-section-id="${section}"]`]
            : []),
        ],
        block: 'center',
      });
      if (readOnly) return;
      openDock('edit');
      window.requestAnimationFrame(() => flashResumeField(editorFormRef.current, fieldPath));
    },
    [editorFormRef, openDock, readOnly, scrollPageTo],
  );

  const selectSection = useCallback(
    (id: OutlineSectionId) => {
      setSelectedSection(id);
      const pageSection =
        id === 'contact' ? null : id === 'more' ? 'awards' : (id as ResumeSectionId);
      scrollPageTo({
        selectors: [pageSection ? `[data-resume-section-id="${pageSection}"]` : '.resume-template'],
        block: 'start',
      });
      if (readOnly) return;
      openDock('edit');
      window.requestAnimationFrame(() => {
        const node = editorFormRef.current?.querySelector<HTMLElement>(
          `[data-rail-section="${id}"]`,
        );
        node?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
        node?.focus({ preventScroll: true });
      });
    },
    [editorFormRef, openDock, readOnly, scrollPageTo],
  );

  // Back to the look measured off the uploaded file, keeping section order,
  // titles and hidden sections (they are about content, not design).
  const restoreOriginal = useCallback(
    (layout: ResumeSourceLayout | null) => {
      editShown((m) => ({
        ...m,
        templateId: ORIGINAL_TEMPLATE_ID,
        presentation: restoreOriginalLook(m.presentation, layout?.presentation, layout?.style),
      }));
      toast('Back to your original look.', 'good');
    },
    [editShown, toast],
  );

  // A line chosen on the X-ray opens its section on the page and in Edit.
  const selectSourceSection = useCallback(
    (section: string) => {
      if (section === 'other') return;
      const id: OutlineSectionId =
        section === 'header'
          ? 'contact'
          : section === 'awards' || section === 'publications' || section === 'languages'
            ? 'more'
            : (section as OutlineSectionId);
      selectSection(id);
    },
    [selectSection],
  );

  const downloadOriginal = useCallback(() => {
    void downloadResumeSource(resume.id, resume.originalFilename).then((res) => {
      if (!res.ok) toast(res.error || 'Could not download the original file.', 'bad');
    });
  }, [resume.id, resume.originalFilename, toast]);

  const addSkills = useCallback(
    (names: string[]) => {
      editShown((current) => {
        const have = new Set(current.skills.map((skill) => skill.name.trim().toLowerCase()));
        const added = names
          .filter((name) => !have.has(name.toLowerCase()))
          .map((name) => ({ name, category: '', tags: [], weight: 1 }));
        return added.length ? { ...current, skills: [...current.skills, ...added] } : current;
      });
      toast(`Added ${names.length === 1 ? names[0] : `${names.length} skills`} to Skills.`, 'good');
    },
    [editShown, toast],
  );

  // Outline row actions: they act on what the page shows (a draft, when open).
  const moveSection = useCallback(
    (section: ResumeSectionId, direction: -1 | 1) =>
      editShown((m) => moveResumeTarget(m, { kind: 'section', section }, direction)),
    [editShown],
  );
  const canMoveSection = useCallback(
    (section: ResumeSectionId, direction: -1 | 1) =>
      canMoveResumeTarget(shownMapping, { kind: 'section', section }, direction),
    [shownMapping],
  );
  const copySection = useCallback(
    (id: OutlineSectionId) => {
      const text = resumePartPlainText(shownMapping, outlinePageSections(id));
      if (!text) {
        toast('Nothing to copy in that section yet.', 'info');
        return;
      }
      if (!navigator.clipboard?.writeText) {
        toast('Copying isn’t available in this browser.', 'bad');
        return;
      }
      void navigator.clipboard.writeText(text).then(
        () => toast('Section copied as plain text.', 'good'),
        () => toast('Could not copy — try again.', 'bad'),
      );
    },
    [shownMapping, toast],
  );
  const showAllSections = useCallback(
    () =>
      editShown((m) => ({ ...m, presentation: { ...(m.presentation ?? {}), hiddenSections: [] } })),
    [editShown],
  );

  // Next fix: steps through the coach's open fixes in page order, one per press.
  const fixCursor = useRef(0);
  const nextFix = useCallback(() => {
    const fixes = coachResume(shownMapping).findings.filter(
      (finding) => finding.severity !== 'info' && finding.fieldPath,
    );
    if (fixes.length === 0) {
      toast('No fixes left on this résumé.', 'good');
      return;
    }
    const index = fixCursor.current % fixes.length;
    fixCursor.current = index + 1;
    const finding = fixes[index]!;
    jumpToField(finding.fieldPath!);
    toast(`Fix ${index + 1} of ${fixes.length}: ${finding.title}`, 'info');
  }, [jumpToField, shownMapping, toast]);

  // Only requests made after mount: one from before belongs to another résumé.
  const handledPanelRequest = useRef(panelRequest?.nonce);
  useEffect(() => {
    if (!panelRequest || panelRequest.nonce === handledPanelRequest.current) return;
    handledPanelRequest.current = panelRequest.nonce;
    openDock(panelRequest.tab);
  }, [openDock, panelRequest]);

  const takeSnapshot = useCallback(() => {
    history.takeSnapshot('Snapshot');
    toast('Snapshot saved to History.', 'good');
  }, [history, toast]);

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
    shrinkToFit,
    autosave,
    setAutosave,
    coachFixes: coach.fixes,
    nextFix,
    shownMapping,
    showAllSections,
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

  const exportGuard = usePlaceholderExportGuard(mapping);
  const serverExport = (format: ServerExportFormat, opts?: { stem?: string; redactContact?: boolean; storageFormat?: 'docx' | 'pdf' }): Promise<void> | void => {
    if (draftExport?.exportVariant) return draftExport.exportVariant(format, opts);
    if (draftExport) { toast(draftExport.blockedReason, 'info'); return; }
    if (format === 'storage') {
      return state.handleStorageExport(
        opts?.storageFormat,
        opts?.redactContact !== undefined ? { redactContact: opts.redactContact } : undefined,
      );
    }
    exportGuard.guard(() => void (format === 'pdf' ? state.handleExport(opts?.stem, opts) : state.handleExportDocx(opts?.stem, opts)));
  };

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
    jumpToField,
    focusMode,
    toggleFocusMode: () => setFocusMode((value) => !value),
    openFind,
    openShortcuts,
    extraCommands,
    guardExport: exportGuard.guard,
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
          snapshot: takeSnapshot,
        }),
    exportPdf: () => void serverExport('pdf'),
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

  const parseSummary = parseStripSummary(state);
  const needsAiKeyToBuildEditable =
    !readOnly &&
    !state.isGuest &&
    resume.parseMode === 'basic' &&
    resume.parseStatus === 'needs_review' &&
    Boolean(aiRoute && !aiRoute.available);
  const criticalParse =
    showParseNotice &&
    (parseSummary.tone === 'bad' ||
      state.processRefreshPending ||
      (!showFile && needsAiKeyToBuildEditable));

  // The draft's status is one chip in the command bar; its popover holds what
  // to do about it (connect a key, review fields, re-parse) and the File panel.
  const fileDetails = dockTabs.includes('source') ? () => openDock('source') : undefined;
  const staticStatus = parseStatusLabel(resume);
  const statusPill = showParseNotice ? (
    <ResumePopover
      label="Draft status"
      width={440}
      align="left"
      trigger={(props) => (
        <button
          {...props}
          className="resume-status-pill"
          data-tone={parseSummary.tone}
          data-critical={criticalParse ? '' : undefined}
          aria-label={`Draft status: ${parseSummary.badge}`}
          title="What to check in this draft"
        >
          <span aria-hidden className="resume-status-pill__dot" />
          <span className="resume-status-pill__label">{parseSummary.badge}</span>
        </button>
      )}
    >
      {(close) => (
        <ResumeParseStrip
          variant="panel"
          state={state}
          outstandingNotes={outstandingNotes}
          aiAvailable={aiRoute?.available}
          onConnectAi={
            readOnly || state.isGuest
              ? undefined
              : () => {
                  close(false);
                  showConnectAi();
                }
          }
          onReviewFields={() => {
            close(false);
            revealReview();
          }}
          onOpenCoach={() => {
            close(false);
            openDock('review');
          }}
          onOpenFile={
            fileDetails
              ? () => {
                  close(false);
                  fileDetails();
                }
              : undefined
          }
          onDismissed={() => {
            close(false);
            // The pill unmounts with the status; keep focus in the command row.
            requestAnimationFrame(() =>
              document
                .querySelector<HTMLElement>(
                  '.rstudio .resume-cmd__signals button, .rstudio .resume-cmd input',
                )
                ?.focus(),
            );
          }}
        />
      )}
    </ResumePopover>
  ) : staticStatus === 'Ready' || staticStatus === 'AI structured' ? null : (
    // Dismissed: a plain label while the draft still is what it is.
    <span className="resume-status-pill" data-tone={parseStatusTone(resume)} data-static="">
      <span aria-hidden className="resume-status-pill__dot" />
      <span className="resume-status-pill__label">{staticStatus}</span>
    </span>
  );

  // While a tailored draft is on the page its ribbon leads; the file is a click away after.
  const viewSwitch =
    hasFile && !tailor.draft ? (
      <ResumeViewSwitch
        view={showFile ? 'file' : 'edit'}
        onChange={setPageView}
        readOnly={readOnly}
      />
    ) : null;

  const readOnlyNote = readOnly
    ? owned
      ? 'Your plan doesn’t include résumé editing — changes can’t be saved.'
      : resume.isPublic
        ? 'You’re viewing a public résumé — changes can’t be saved here.'
        : 'You’re viewing someone else’s résumé — changes can’t be saved here.'
    : undefined;

  const match = shownTarget.keywords.length > 0 ? shownTarget.coverage.score : null;

  // Polish, Ask and Redesign live in the Improve panel, beside the quick fixes
  // and the coach — not behind a separate menu.
  const aiTools = readOnly ? null : (
    <ResumeAiStudioBar
      resumeId={resume.id}
      readOnly={readOnly}
      route={state.isGuest ? null : aiRoute}
      targetRole={target.target.role}
      jobDescription={target.target.description}
      onDiffReady={handleAiDiffReady}
      onAiNotConfigured={showConnectAi}
      onError={(msg) => toast(msg, 'bad')}
      beforeRun={flushBeforeAi}
      blockedReason={
        state.isGuest
          ? 'Sign in to polish, ask about or redesign your résumé with AI.'
          : draftOpen
            ? AI_DRAFT_BLOCK
            : ''
      }
    />
  );

  const dockPanel = (() => {
    switch (dock) {
      case 'edit':
        return tailor.draft ? (
          <div className="rstudio-dock-note">
            <Sparkles className="h-4 w-4" aria-hidden />
            <p>
              You’re previewing <strong>{tailor.draft.label}</strong>. Edit it on the page, or apply
              or close it to edit your résumé’s fields.
            </p>
          </div>
        ) : (
          <ResumeEditorForm
            state={state}
            reviewOpen={reviewOpen}
            onReviewOpenChange={setReviewOpen}
          />
        );
      case 'meaning':
        return (
          <MeaningPanel
            resumeId={resume.id}
            mapping={shownMapping}
            readOnly={readOnly}
            isGuest={state.isGuest}
            targetRole={target.target.role}
            aiRoute={aiRoute}
            onChangeMapping={editShown}
            onAddSkill={readOnly ? undefined : (skill) => addSkills([skill])}
            onJump={jumpToField}
            onOpenPrepare={() => openDock('prepare')}
            onAiNotConfigured={showConnectAi}
            onToast={(message) => toast(message, 'good')}
            beforeRun={flushBeforeAi}
            blockedReason={draftOpen ? AI_DRAFT_BLOCK : ''}
          />
        );
      case 'tailor':
        return (
          <TailorPanel
            resumeId={resume.id}
            mapping={shownMapping}
            readOnly={readOnly}
            isGuest={state.isGuest}
            target={shownTarget}
            tailor={tailor}
            aiRoute={aiRoute}
            onAddSkills={addSkills}
            onConnectAi={showConnectAi}
            onInspectSkill={openEncyclopediaSkill}
            beforeAi={flushBeforeAi}
          />
        );
      case 'encyclopedia':
        return (
          <EncyclopediaPanel
            key={encSkillId ?? 'browse'}
            mapping={shownMapping}
            readOnly={readOnly}
            missingTargetKeywords={shownTarget.coverage.missing}
            onAddSkills={readOnly ? undefined : addSkills}
            onChangeMapping={readOnly ? undefined : editShown}
            onJump={jumpToField}
            initialSkillId={encSkillId}
          />
        );
      case 'review':
        return (
          <ReviewPanel
            mapping={shownMapping}
            readOnly={readOnly}
            setMapping={editShown}
            onJump={jumpToField}
            onAddSkills={readOnly ? undefined : addSkills}
            onAiFixFinding={readOnly || draftOpen ? undefined : (finding) => void handleAiFixFinding(finding)}
            onToast={(message) => toast(message, 'good')}
            onOpenEncyclopedia={() => openDock('encyclopedia')}
            ai={aiTools}
            pages={pages}
            pageTarget={pageTarget}
          />
        );
      case 'source':
        return (
          <SourcePanel
            resume={resume}
            mapping={shownMapping}
            isGuest={state.isGuest}
            readOnly={readOnly}
            vector={vector.status}
            onRestoreOriginal={readOnly ? undefined : restoreOriginal}
            onHoverSection={setSourceSpot}
            onSelectSection={selectSourceSection}
            onDownloadOriginal={state.isGuest ? undefined : downloadOriginal}
            onUpdateFromFile={readOnly ? undefined : () => setUpdateOpen(true)}
            updateFromFileBlocked={baseEditBlocked}
          />
        );
      case 'design':
        return (
          <ResumeDesignPanel
            mapping={shownMapping}
            pages={pages}
            pageTarget={pageTarget}
            onPageTargetChange={setPageTarget}
            onShrinkToFit={readOnly ? undefined : shrinkToFit}
            shrinking={shrinking}
            onTemplateChange={(templateId) => editShown((m) => withTemplate(m, templateId))}
            onPresentationChange={updatePresentation}
            onResetDesign={readOnly ? undefined : () => editShown(resetResumeVisualDesign)}
            onRestoreOriginal={readOnly ? undefined : () => restoreOriginal(null)}
            onOpenSource={dockTabs.includes('source') ? () => openDock('source') : undefined}
            staff={Boolean(aiRoute?.staff)}
          />
        );
      case 'history':
        return (
          <ResumeHistoryPanel
            history={history}
            title={title}
            mapping={mapping}
            readOnly={readOnly}
            restoreBlocked={baseEditBlocked}
            canBranch={Boolean(onBranchSnapshot)}
            onBranchToSlot={
              onBranchSnapshot
                ? (snap) =>
                    onBranchSnapshot({
                      title: `${snap.title} (${snap.label})`,
                      mapping: snap.mapping,
                    })
                : undefined
            }
          />
        );
      case 'matches':
        return (
          <ResumeMatchesPanel
            matches={matches}
            skills={mapping.skills ?? []}
            onConnectAi={showConnectAi}
            onSave={flushBeforeAi}
            resumeId={resume.id}
            title={title || resume.title}
            isAnonymous={state.isGuest || isLocalId(resume.id)}
            canWrite={!readOnly}
            onOpenTailored={() => openDock('tailor')}
          />
        );
      case 'prepare':
        return (
          <Suspense
            fallback={
              <p className="resume-prepare__loading" role="status">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                Loading practice tools…
              </p>
            }
          >
            <PrepareWithLinearBitsPanel
              mapping={mapping}
              resumeId={resume.id}
              initialTarget={target.target}
              canUseAi={Boolean(aiRoute?.available) && !state.isGuest && !readOnly}
            />
          </Suspense>
        );
      default:
        return null;
    }
  })();

  return (
    <div
      className="rstudio"
      data-hue="indigo"
      data-focus={focusMode ? '' : undefined}
      data-dock={dock ? 'open' : 'closed'}
    >
      <ResumeEditorActionBar
        state={state}
        shownMapping={shownMapping}
        onBack={onBack}
        backLabel={backLabel}
        switcher={switcher}
        readOnlyNote={readOnlyNote}
        readOnlyActions={
          readOnly && canSaveAsCopy ? (
            <button
              type="button"
              onClick={() => void handleSaveAsCopy()}
              disabled={copying}
              className="jobs-btn-hue"
            >
              {copying ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden />
              )}
              {copying ? 'Copying…' : 'Save as my copy'}
            </button>
          ) : null
        }
        signals={
          <>
            {viewSwitch}
            {statusPill}
            {!readOnly && (
              <StudioStrength mapping={shownMapping} onOpen={() => openDock('review')} />
            )}
            {target.isSet ? (
              <TargetJobPill
                label={targetLabel(target.target)}
                matchScore={match}
                active={dock === 'tailor' || dock === 'matches'}
                onOpen={() => openDock('tailor')}
              />
            ) : null}
            <VariantSwitcher
              variants={tailor.variants}
              draft={tailor.draft}
              onOpen={tailor.openVariant}
              onBase={tailor.closeDraft}
            />
          </>
        }
        guardExport={exportGuard.guard}
        draftExport={draftExport}
        onDownloadOriginal={hasFile ? downloadOriginal : undefined}
        onOpenExportStudio={() => setExportOpen(true)}
        moreItems={[
          ...(fileDetails
            ? [
                {
                  id: 'file-details',
                  icon: FileScan,
                  label: 'How we read your file',
                  onSelect: fileDetails,
                },
              ]
            : []),
          ...(!readOnly
            ? [
                {
                  id: 'update-from-file',
                  icon: FileUp,
                  label: 'Update from file…',
                  disabled: Boolean(baseEditBlocked),
                  title: baseEditBlocked,
                  onSelect: () => setUpdateOpen(true),
                },
              ]
            : []),
          ...(readAloud.supported
            ? [
                {
                  id: 'read-aloud',
                  icon: readAloud.speaking ? VolumeX : Volume2,
                  label: readAloud.speaking ? 'Stop reading' : 'Read aloud',
                  onSelect: toggleReadAloud,
                },
              ]
            : []),
          ...(readOnly || state.isGuest || isLocalId(resume.id)
            ? []
            : [
                {
                  id: 'share-link',
                  icon: Link2,
                  label: 'Share link…',
                  onSelect: () => void flushBeforeAi().then((ok) => ok && setShareOpen(true)),
                },
                {
                  id: 'translate',
                  icon: Languages,
                  label: 'Translate…',
                  onSelect: () => void flushBeforeAi().then((ok) => ok && setTranslateOpen(true)),
                },
              ]),
        ]}
        focusMode={focusMode}
        onToggleFocusMode={() => setFocusMode((value) => !value)}
        onOpenPalette={() => setPaletteOpen(true)}
        onOpenFind={() => (findOpen ? setFindOpen(false) : openFind())}
        findOpen={findOpen}
        onSnapshot={readOnly ? undefined : takeSnapshot}
        onOpenShortcuts={openShortcuts}
      />

      <div className="resume-editor-notices">
        {history.pendingDraft ? (
          <div className="resume-draft-banner" role="status">
            <History className="h-4 w-4 shrink-0 text-ink3" aria-hidden />
            <p>
              You have unsaved changes from {relativeTime(history.pendingDraft.savedAt)}.
              {history.draftIsStale ? ' The saved résumé has changed since then.' : ''}
            </p>
            <button
              type="button"
              className="jobs-btn-hue"
              onClick={history.recoverDraft}
              disabled={Boolean(baseEditBlocked)}
              title={baseEditBlocked}
            >
              Restore changes
            </button>
            <button type="button" className="jobs-btn-soft" onClick={history.discardDraft}>
              Discard
            </button>
          </div>
        ) : null}
        {proposalReview.proposal ? (
          <ParseProposalBanner
            proposal={proposalReview.proposal}
            onReview={() => proposalReview.setOpen(true)}
          />
        ) : null}
        <ResumeEditorAlert
          copyError={copyError}
          saveError={saveError}
          exportError={exportError}
          saveConflict={state.saveConflict}
          dirty={isDirty}
          busy={state.busy}
          onRetrySave={() => void state.save()}
          onReload={() => void state.reloadFromServer()}
          onKeepMine={() => void state.overwriteServer()}
          onOpenStorageSettings={() => openStorageSettings()}
        />
        <div
          role="status"
          aria-live="polite"
          className={cn(storageNotice && 'resume-editor-success')}
        >
          {storageNotice ? (
            <>
              <Check className="h-4 w-4 shrink-0" aria-hidden />
              <p className="min-w-0 flex-1">{storageNotice}</p>
            </>
          ) : null}
        </div>
      </div>

      {findOpen ? (
        <FindReplaceBar
          mapping={shownMapping}
          readOnly={readOnly}
          onChange={editShown}
          onJump={jumpToField}
          onClose={() => setFindOpen(false)}
          onReplaced={(count) =>
            toast(
              count ? `Replaced ${count} match${count === 1 ? '' : 'es'}.` : 'Nothing to replace.',
              count ? 'good' : 'info',
            )
          }
        />
      ) : null}

      <div className="rstudio-body">
        {!focusMode && !showFile ? (
          <div className="rstudio-rail">
            <ResumeOutline
              rail
              formRef={editorFormRef}
              spyKey={dock === 'edit' && !tailor.draft}
              mapping={shownMapping}
              current={selectedSection}
              onSelect={selectSection}
              onToggleHidden={
                readOnly
                  ? undefined
                  : (section, hidden) =>
                      editShown((m) => setResumeSectionHidden(m, section, hidden))
              }
              issues={coach.bySection}
              coachFixes={coach.fixes}
              onOpenCoach={() => openDock('review')}
              onNextFix={nextFix}
              onMove={readOnly ? undefined : moveSection}
              canMove={canMoveSection}
              onCopy={copySection}
              onShowAll={readOnly ? undefined : showAllSections}
              pinToggleNonce={railPinNonce}
              spaceBudget={spaceBudget}
              unbackedSkillCount={encAudit.unbackedSkills.length}
              onOpenEncyclopedia={() => openDock('encyclopedia')}
            />
          </div>
        ) : null}

        <main className="rstudio-center" inert={narrow && Boolean(dock) && !focusMode}>
          {showFile ? (
            <OriginalFileView resume={resume} onDownload={downloadOriginal} />
          ) : (
            <StudioStage
              mapping={mapping}
              title={title || resume.title}
              readOnly={readOnly}
              resetKey={resume.id}
              draft={tailor.draft}
              draftBusy={tailor.busy !== null}
              canSaveDraft={tailor.canSaveVariants}
              keywords={stageKeywords}
              onChange={setMapping}
              onDraftChange={tailor.editDraft}
              onApplyDraft={tailor.applyDraft}
              onSaveDraft={() => void tailor.saveDraft()}
              onDiscardDraft={tailor.closeDraft}
              onRegenerateFresh={() =>
                void tailor.runAi(
                  true,
                  false,
                  tailor.draft?.tokenSavings?.tailorDepth === 'full' ? 'full' : 'lean',
                )
              }
              onAddSkill={readOnly ? undefined : (skill) => addSkills([skill])}
              onOpenPanel={(panel) => openDock(panel === 'review' ? 'review' : 'design')}
              onOpenMeaning={() => openDock('meaning')}
              onOpenEncyclopediaSkill={openEncyclopediaSkill}
              onAiRewriteBullet={readOnly || state.isGuest ? undefined : (req) => void handleCanvasRewriteBullet(req)}
              onOpenFind={openFind}
              onSelectSection={(section) => setSelectedSection(outlineOfSection(section))}
              onPagesChange={setPages}
              shrinking={shrinking}
              spotlight={spotlightFromSource(sourceSpot) ?? spotlightOf(selectedSection)}
              spellcheck={spellcheck}
              explain={explain}
              lens={lens}
              onLensChange={setLens}
              pageBreaks={pageBreaks}
              guides={guides}
              zoom={zoom}
              onZoomChange={setZoom}
              onZoomMeasured={setZoomScale}
            />
          )}
        </main>

        {!focusMode ? (
          <StudioDock
            tabs={dockTabs}
            active={dock}
            onChange={changeDock}
            overlay={narrow}
            headerAction={
              narrow && dock === 'edit' && !tailor.draft ? (
                <ResumeSectionJump onSelect={selectSection} />
              ) : null
            }
            badges={{
              review: coach.fixes || undefined,
              tailor: match !== null ? `${match}%` : undefined,
              encyclopedia:
                encAudit.implicitSkills.length + encAudit.unbackedSkills.length || undefined,
              history: history.snapshots.length || undefined,
            }}
          >
            {dockPanel}
          </StudioDock>
        ) : null}
      </div>

      <StudioStatusBar
        stats={stats}
        pages={pages}
        pageTarget={pageTarget}
        onShrinkToFit={readOnly || tailor.draft || showFile ? undefined : shrinkToFit}
        shrinking={shrinking}
        density={readStudioDensity(shownMapping.presentation)}
        onDensityChange={
          readOnly || showFile
            ? undefined
            : (preset) =>
                editShown((m) => ({
                  ...m,
                  presentation: applyStudioDensity(m.presentation, preset),
                }))
        }
        savedTokensTotal={tailor.tokenLedger.totalSaved}
        lastCacheHit={Boolean(tailor.draft?.cached)}
        onOpenTokenBreakdown={() => openDock('tailor')}
        lenses={
          showFile ? null : (
            <StageLensControls
              lens={lens}
              onLensChange={setLens}
              pageBreaks={pageBreaks}
              onPageBreaksChange={setPageBreaks}
              guides={guides}
              onGuidesChange={setGuides}
              keywords={stageKeywords}
            />
          )
        }
        zoom={
          showFile || readOnly || lens === 'ats' ? null : (
            <StageZoomControls zoom={zoom} scale={zoomScale} onZoomChange={setZoom} />
          )
        }
        vector={vector.status}
        vectorSyncing={vector.syncing}
        onReindex={
          readOnly || state.isGuest
            ? undefined
            : () =>
                void vector.reindex().then((ok) => {
                  toast(
                    ok ? 'Re-indexed in the vector store.' : 'Could not re-index — try again.',
                    ok ? 'good' : 'bad',
                  );
                })
        }
        aiRoute={state.isGuest ? null : aiRoute}
        onConnectAi={showConnectAi}
        autosave={autosave}
        onAutosaveChange={readOnly ? undefined : setAutosave}
        spellcheck={spellcheck}
        onSpellcheckChange={readOnly ? undefined : setSpellcheck}
        explain={explain}
        onExplainChange={setExplain}
        saveState={
          state.busy
            ? 'saving'
            : isDirty
              ? saveError
                ? 'failed'
                : 'dirty'
              : state.savedFlash
                ? 'saved'
                : 'clean'
        }
        readOnly={readOnly}
      />
      {shareOpen ? (
        <ResumeShareDialog resumeId={resume.id} onClose={() => setShareOpen(false)} />
      ) : null}
      {translateOpen ? (
        <ResumeTranslateDialog
          resumeId={resume.id}
          resumeTitle={resume.title}
          onClose={() => setTranslateOpen(false)}
        />
      ) : null}
      <ResumeExportDialog
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        title={title || resume.title}
        mapping={shownMapping}
        pages={pages}
        pageTarget={pageTarget}
        isDirty={isDirty}
        isGuest={state.isGuest}
        readOnly={readOnly}
        exporting={state.exporting}
        exportingDocx={state.exportingDocx}
        storageExporting={state.storageExporting}
        onSave={state.save}
        onExportPdf={(stem, opts) => serverExport('pdf', { stem, ...opts })}
        onExportDocx={(stem, opts) => serverExport('docx', { stem, ...opts })}
        onExportStorage={(storageFormat, opts) => serverExport('storage', { storageFormat, ...opts })}
        serverExportBlocked={draftExport?.blockedReason}
        onOpenShare={
          !readOnly && !state.isGuest && !isLocalId(resume.id)
            ? () => void flushBeforeAi().then((ok) => ok && setShareOpen(true))
            : undefined
        }
        onOpenTranslate={
          !readOnly && !state.isGuest && !isLocalId(resume.id)
            ? () => void flushBeforeAi().then((ok) => ok && setTranslateOpen(true))
            : undefined
        }
      />
      {!readOnly ? (
        <ResumeUpdateDialog
          open={updateOpen}
          onOpenSettings={openSettings}
          onClose={() => setUpdateOpen(false)}
          currentTitle={title || resume.title}
          currentMapping={mapping}
          onApplyMerge={(nextMapping, sourceName) => {
            history.takeSnapshot(`Before importing ${sourceName}`, 'import');
            setMapping(nextMapping);
            toast(`Merged sections from ${sourceName}. Previous version saved in History.`, 'good');
          }}
        />
      ) : null}
      <ResumeCommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        commands={commands}
      />
      <ResumeShortcutSheet open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      {proposalReview.proposal && proposalReview.open ? (
        <ParseProposalDialog
          key={proposalReview.proposal.createdAt}
          open
          onClose={() => proposalReview.setOpen(false)}
          proposal={proposalReview.proposal}
          current={mapping}
          filename={resume.originalFilename}
          busy={proposalReview.busy}
          blockedReason={baseEditBlocked}
          unsavedEdits={isDirty}
          onAccept={(next) => void proposalReview.accept(next)}
          onDismiss={() => void proposalReview.dismiss()}
        />
      ) : null}

      {aiDiff ? (
        <ResumeAIDiffModal
          open
          title={aiDiff.title}
          original={aiDiff.original}
          base={mapping}
          updated={aiDiff.updated}
          changes={aiDiff.changes}
          hasPlaceholders={aiDiff.hasPlaceholders}
          tokenSavings={aiDiff.tokenSavings}
          provider={aiDiff.provider}
          model={aiDiff.model}
          design={aiDiff.design}
          onClose={() => setAiDiff(null)}
          onApply={handleApplyAiDiff}
        />
      ) : null}

      <ConnectAIProviderDialog
        open={connectAiOpen}
        onClose={() => {
          setConnectAiOpen(false);
          refreshAiRoute();
        }}
        onOpenSettings={() => openSettings()}
        onConnected={(label) => {
          refreshAiRoute();
          if (
            resume.parseMode === 'basic' &&
            resume.parseStatus === 'needs_review' &&
            !isDirty &&
            state.canProcessResume
          ) {
            toast(`${label} connected — generating your editable version…`, 'good');
            void state.handleProcessResume();
            return;
          }
          toast(`${label} connected — AI tools are ready.`, 'good');
        }}
      />
      {exportGuard.dialog}
    </div>
  );
}

/**
 * Critical + warning coach findings: the Review badge and, per outline section,
 * the notes beside each row (deferred off the keystroke path).
 */
function useCoachSummary(mapping: ResumeMapping): {
  fixes: number;
  bySection: Partial<Record<string, number>>;
} {
  const deferred = useDeferredValue(mapping);
  return useMemo(() => {
    const { findings } = coachResume(deferred);
    const bySection: Partial<Record<string, number>> = {};
    let fixes = 0;
    for (const finding of findings) {
      if (finding.severity === 'info') continue;
      fixes += 1;
      const section = outlineSectionOf(finding.fieldPath);
      if (section) bySection[section] = (bySection[section] ?? 0) + 1;
    }
    return { fixes, bySection };
  }, [deferred]);
}
