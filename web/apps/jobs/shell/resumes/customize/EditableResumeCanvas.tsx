import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronsDown,
  ChevronsUp,
  CirclePlus,
  Command,
  CopyPlus,
  Focus,
  Grid2X2,
  Loader2,
  Lock,
  LockOpen,
  Maximize2,
  MousePointer2,
  PanelRightOpen,
  Redo2,
  Save,
  ScanSearch,
  Search,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  type ResumeMapping,
  type ResumePresentation,
  type ResumeSectionId,
  type ResumeTextAlignment,
} from '../data/resumesApi';
import { ResumeTemplate } from '../ResumeTemplate';
import { withTemplate } from '../source/originalTemplate';
import { ResumeEntityPopoverLayer } from '../intel/InteractiveResumePreview';
import {
  addResumeBullet,
  alignResumeTarget,
  alignmentForTarget,
  appendResumeSectionContent,
  canMoveResumeTarget,
  canRemoveResumeTarget,
  canReorderResumeTargets,
  duplicateResumeTarget,
  isResumeTargetDirectlyLocked,
  isResumeTargetLocked,
  moveResumeTarget,
  moveResumeTargetToBoundary,
  removeResumeTarget,
  reorderResumeTargets,
  resetResumeVisualDesign,
  resumeTargetKey,
  setResumeSectionHidden,
  setResumeSectionTitle,
  setResumeTargetLocked,
  updateResumeField,
  type ResumeEditSelection,
  type ResumeEditTarget,
  type ResumeFieldPath,
} from './editorModel';
import {
  ResumeCanvasInspector,
  type ResumeFindMatch as InspectorFindMatch,
  type ResumeInspectorTab,
  type ResumeReviewSummary,
} from './ResumeCanvasInspector';
import { analyzeResume, findResumeMatches } from './resumeEditorInsights';

type ResumeCanvasSaveState = 'clean' | 'dirty' | 'saving' | 'saved' | 'error';

interface EditableResumeCanvasProps {
  mapping: ResumeMapping;
  focus?: string | undefined;
  readOnly?: boolean | undefined;
  resetKey: string;
  saveState?: ResumeCanvasSaveState | undefined;
  saveLabel?: string | undefined;
  initialXrayMode?: boolean | undefined;
  enableEntityPopovers?: boolean | undefined;
  onAddSkill?: ((skillName: string) => void) | undefined;
  onChange: (mapping: ResumeMapping) => void;
  onSave?: (() => void) | undefined;
  /**
   * `studio`: the page sits in the Résumé Studio, which owns the panels,
   * palette, find, view lenses and save status — the canvas keeps only its
   * selection tools and zoom, and fits the page to the column.
   */
  variant?: 'standalone' | 'studio' | undefined;
  /** Studio: the X-Ray lens, driven by the studio's lens bar. */
  xray?: boolean | undefined;
  /** Studio: a panel the canvas would have opened in its own inspector. */
  onOpenPanel?: ((panel: ResumeInspectorTab) => void) | undefined;
  /** Studio: ⌘F opens the studio's find bar. */
  onOpenFind?: (() => void) | undefined;
  /** Studio: the section of the block just selected (`header` for the name block). */
  onSelectSection?: ((section: ResumeSectionId | 'header' | null) => void) | undefined;
  /** Studio: the zoom the studio asks for (its status bar owns the controls). */
  zoomPref?: number | 'fit' | undefined;
  /** Studio: a zoom asked for on the page itself (⌘= / ⌘- / ⌘0 / F). */
  onZoomPrefChange?: ((zoom: number | 'fit') => void) | undefined;
  /** Studio: the scale the page is drawn at. */
  onZoomChange?: ((scale: number) => void) | undefined;
}

const HISTORY_LIMIT = 40;
const ZOOM_MIN = 0.55;
const ZOOM_MAX = 1.35;
const ZOOM_STEP = 0.1;

/** The studio fits the page to a phone column, so it may go smaller than a manual zoom. */
const STUDIO_FIT_MIN = 0.3;

function clampZoom(value: number, min = ZOOM_MIN): number {
  return Math.min(ZOOM_MAX, Math.max(min, Math.round(value * 100) / 100));
}

function sectionForTarget(target: ResumeEditTarget | undefined): ResumeSectionId | undefined {
  return target && target.kind !== 'header' ? target.section : undefined;
}

function canAddBullet(
  target: ResumeEditTarget | undefined,
): target is
  | { kind: 'item'; section: 'experience' | 'projects'; index: number }
  | { kind: 'bullet'; section: 'experience' | 'projects'; index: number; bulletIndex: number } {
  return Boolean(
    target &&
    (target.kind === 'item' || target.kind === 'bullet') &&
    (target.section === 'experience' || target.section === 'projects'),
  );
}

function shiftedTarget(target: ResumeEditTarget, direction: -1 | 1): ResumeEditTarget {
  if (target.kind === 'item') return { ...target, index: target.index + direction };
  if (target.kind === 'bullet') {
    return { ...target, bulletIndex: target.bulletIndex + direction };
  }
  return target;
}

function statusCopy(state: ResumeCanvasSaveState): string {
  if (state === 'dirty') return 'Unsaved changes';
  if (state === 'saving') return 'Saving…';
  if (state === 'saved') return 'Saved';
  if (state === 'error') return 'Save failed';
  return 'Up to date';
}

export function EditableResumeCanvas({
  mapping,
  focus,
  readOnly = false,
  resetKey,
  saveState = 'clean',
  saveLabel = 'Save now',
  initialXrayMode = false,
  enableEntityPopovers = false,
  onAddSkill,
  onChange,
  onSave,
  variant = 'standalone',
  xray,
  onOpenPanel,
  onOpenFind,
  onSelectSection,
  zoomPref,
  onZoomPrefChange,
  onZoomChange,
}: EditableResumeCanvasProps) {
  const studio = variant === 'studio';
  const [selection, setSelection] = useState<ResumeEditSelection | null>(null);
  const [past, setPast] = useState<ResumeMapping[]>([]);
  const [future, setFuture] = useState<ResumeMapping[]>([]);
  // In the studio the zoom asked for holds from the first paint (a remount, say
  // back from the uploaded file, must not refit a zoom the user picked).
  const [zoom, setZoom] = useState(() =>
    studio && typeof zoomPref === 'number' ? clampZoom(zoomPref) : 1,
  );
  const [fitWidth, setFitWidth] = useState(
    () => studio && (zoomPref === undefined || zoomPref === 'fit'),
  );
  const [focusMode, setFocusMode] = useState(false);
  const [showGuides, setShowGuides] = useState(false);
  const [xrayMode, setXrayMode] = useState(Boolean(initialXrayMode));
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<ResumeInspectorTab>('design');
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [commandQuery, setCommandQuery] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [dragTarget, setDragTarget] = useState<ResumeEditTarget | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const searchFocusRef = useRef(false);
  const commandInputRef = useRef<HTMLInputElement>(null);
  const commandDialogRef = useRef<HTMLDivElement>(null);
  const commandReturnFocusRef = useRef<HTMLElement | null>(null);
  const commandShouldRestoreFocusRef = useRef(false);
  const dragTargetRef = useRef<ResumeEditTarget | null>(null);
  const focusAfterMoveRef = useRef<string | null>(null);
  const studioHandlersRef = useRef({
    onOpenPanel,
    onOpenFind,
    onSelectSection,
    onZoomPrefChange,
    onZoomChange,
  });
  studioHandlersRef.current = {
    onOpenPanel,
    onOpenFind,
    onSelectSection,
    onZoomPrefChange,
    onZoomChange,
  };

  // The studio owns the zoom controls: follow what it asks for, report what is drawn.
  useEffect(() => {
    if (!studio || zoomPref === undefined) return;
    if (zoomPref === 'fit') {
      setFitWidth(true);
      return;
    }
    setFitWidth(false);
    setZoom(clampZoom(zoomPref));
  }, [studio, zoomPref]);
  useEffect(() => {
    if (studio) studioHandlersRef.current.onZoomChange?.(zoom);
  }, [studio, zoom]);

  useEffect(() => {
    if (studio) setXrayMode(Boolean(xray));
  }, [studio, xray]);

  useEffect(() => {
    if (!studio) return;
    const target = selection?.target;
    studioHandlersRef.current.onSelectSection?.(
      target ? (target.kind === 'header' ? 'header' : target.section) : null,
    );
  }, [selection, studio]);

  useEffect(() => {
    setSelection(null);
    setPast([]);
    setFuture([]);
    setSearchQuery('');
    setDragTarget(null);
    dragTargetRef.current = null;
    commandShouldRestoreFocusRef.current = false;
    setCommandPaletteOpen(false);
    setCommandQuery('');
  }, [resetKey]);

  useEffect(() => {
    const targetKey = focusAfterMoveRef.current;
    if (!targetKey) return;
    focusAfterMoveRef.current = null;
    rootRef.current?.querySelector<HTMLElement>(`[data-resume-target="${targetKey}"]`)?.focus();
  }, [mapping]);

  useEffect(() => {
    if (!focusMode) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [focusMode]);

  const fitCanvasToWidth = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    // Round the fit down: rounding up (0.9595 → 0.96) left the page a fraction
    // of a pixel too wide, and a horizontal scrollbar under it.
    const fit = (width: number) => Math.floor((width / 816) * 100) / 100;
    if (studio) {
      setZoom(clampZoom(fit(viewport.clientWidth - 48), STUDIO_FIT_MIN));
      return;
    }
    setZoom(clampZoom(fit(Math.max(320, viewport.clientWidth - 48))));
  }, [studio]);

  useEffect(() => {
    if (!fitWidth) return;
    fitCanvasToWidth();
    const viewport = viewportRef.current;
    if (!viewport || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(fitCanvasToWidth);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [fitCanvasToWidth, fitWidth, inspectorOpen]);

  useEffect(() => {
    if (!searchFocusRef.current || !inspectorOpen || inspectorTab !== 'review') return;
    searchFocusRef.current = false;
    requestAnimationFrame(() => {
      rootRef.current?.querySelector<HTMLInputElement>('[aria-label="Find résumé text"]')?.focus();
    });
  }, [inspectorOpen, inspectorTab]);

  useEffect(() => {
    if (!commandPaletteOpen) return;
    setCommandQuery('');
    requestAnimationFrame(() => commandInputRef.current?.focus());
  }, [commandPaletteOpen]);

  useEffect(() => {
    if (commandPaletteOpen || !commandShouldRestoreFocusRef.current) return;
    commandShouldRestoreFocusRef.current = false;
    const returnFocus = commandReturnFocusRef.current;
    requestAnimationFrame(() => returnFocus?.focus());
  }, [commandPaletteOpen]);

  const apply = useCallback(
    (next: ResumeMapping) => {
      if (next === mapping || JSON.stringify(next) === JSON.stringify(mapping)) return;
      setPast((items) => [...items, mapping].slice(-HISTORY_LIMIT));
      setFuture([]);
      onChange(next);
    },
    [mapping, onChange],
  );

  const undo = useCallback(() => {
    const previous = past[past.length - 1];
    if (!previous) return;
    setPast((items) => items.slice(0, -1));
    setFuture((items) => [mapping, ...items].slice(0, HISTORY_LIMIT));
    setSelection(null);
    onChange(previous);
  }, [mapping, onChange, past]);

  const redo = useCallback(() => {
    const next = future[0];
    if (!next) return;
    setFuture((items) => items.slice(1));
    setPast((items) => [...items, mapping].slice(-HISTORY_LIMIT));
    setSelection(null);
    onChange(next);
  }, [future, mapping, onChange]);

  const move = useCallback(
    (direction: -1 | 1) => {
      if (!selection || !canMoveResumeTarget(mapping, selection.target, direction)) return;
      apply(moveResumeTarget(mapping, selection.target, direction));
      const nextTarget = shiftedTarget(selection.target, direction);
      focusAfterMoveRef.current = resumeTargetKey(nextTarget);
      setSelection((current) => (current ? { ...current, target: nextTarget } : current));
    },
    [apply, mapping, selection],
  );

  const remove = useCallback(() => {
    if (!selection || selection.target.kind === 'header') return;
    apply(removeResumeTarget(mapping, selection.target));
    setSelection(null);
  }, [apply, mapping, selection]);

  const align = useCallback(
    (alignment: ResumeTextAlignment) => {
      if (!selection) return;
      apply(alignResumeTarget(mapping, selection.target, alignment));
    },
    [apply, mapping, selection],
  );

  const applyPresentation = useCallback(
    (patch: Partial<ResumePresentation>) => {
      apply({
        ...mapping,
        presentation: { ...mapping.presentation, ...patch },
      });
    },
    [apply, mapping],
  );

  const duplicate = useCallback(() => {
    if (!selection) return;
    const next = duplicateResumeTarget(mapping, selection.target);
    if (next === mapping) return;
    apply(next);
    setSelection(null);
    setAnnouncement(`${selection.label} duplicated`);
  }, [apply, mapping, selection]);

  const addBullet = useCallback(() => {
    const target = selection?.target;
    if (!canAddBullet(target)) return;
    const next = addResumeBullet(mapping, target.section, target.index);
    if (next === mapping) return;
    apply(next);
    setAnnouncement('Achievement bullet added');
  }, [apply, mapping, selection]);

  const addSectionContent = useCallback(
    (section: ResumeSectionId) => {
      const visible = setResumeSectionHidden(mapping, section, false);
      const next = appendResumeSectionContent(visible, section);
      if (next === mapping) return;
      apply(next);
      setAnnouncement(`${section} content added`);
    },
    [apply, mapping],
  );

  const moveToBoundary = useCallback(
    (boundary: 'top' | 'bottom') => {
      if (!selection) return;
      const next = moveResumeTargetToBoundary(mapping, selection.target, boundary);
      if (next === mapping) return;
      apply(next);
      setSelection(null);
      setAnnouncement(`${selection.label} moved to ${boundary}`);
    },
    [apply, mapping, selection],
  );

  const toggleLock = useCallback(() => {
    if (!selection) return;
    const locked = isResumeTargetDirectlyLocked(mapping, selection.target);
    const next = setResumeTargetLocked(mapping, selection.target, !locked);
    if (next === mapping) return;
    apply(next);
    setAnnouncement(`${selection.label} ${locked ? 'unlocked' : 'locked'}`);
  }, [apply, mapping, selection]);

  const dropOnTarget = useCallback(
    (target: ResumeEditTarget, position: 'before' | 'after') => {
      const source = dragTargetRef.current;
      if (!source || !canReorderResumeTargets(mapping, source, target)) {
        dragTargetRef.current = null;
        setDragTarget(null);
        return;
      }
      const next = reorderResumeTargets(mapping, source, target, position);
      dragTargetRef.current = null;
      setDragTarget(null);
      if (next === mapping) return;
      apply(next);
      setSelection(null);
      setAnnouncement('Block reordered');
    },
    [apply, mapping],
  );

  const setManualZoom = useCallback((value: number) => {
    setFitWidth(false);
    setZoom(clampZoom(value));
    studioHandlersRef.current.onZoomPrefChange?.(clampZoom(value));
  }, []);
  const fitToWidth = useCallback(() => {
    setFitWidth(true);
    fitCanvasToWidth();
    studioHandlersRef.current.onZoomPrefChange?.('fit');
  }, [fitCanvasToWidth]);

  const openInspector = useCallback(
    (tab: ResumeInspectorTab) => {
      if (studio) {
        studioHandlersRef.current.onOpenPanel?.(tab);
        return;
      }
      setInspectorTab(tab);
      setInspectorOpen(true);
    },
    [studio],
  );

  const openSearch = useCallback(() => {
    if (studio) {
      studioHandlersRef.current.onOpenFind?.();
      return;
    }
    searchFocusRef.current = true;
    openInspector('review');
  }, [openInspector, studio]);

  const openCommandPalette = useCallback(() => {
    commandReturnFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    commandShouldRestoreFocusRef.current = false;
    setCommandPaletteOpen(true);
  }, []);

  const closeCommandPalette = useCallback(() => {
    commandShouldRestoreFocusRef.current = true;
    setCommandPaletteOpen(false);
  }, []);

  const insights = useMemo(() => analyzeResume(mapping), [mapping]);
  const matches = useMemo(() => findResumeMatches(mapping, searchQuery), [mapping, searchQuery]);
  // One row per field, not per occurrence — repeated hits in the same field
  // would otherwise render as identical rows pointing at the same target.
  const inspectorMatches = useMemo<InspectorFindMatch[]>(() => {
    const byField = new Map<string, InspectorFindMatch>();
    matches.forEach((match) => {
      const key = match.fieldPath.join('.');
      const existing = byField.get(key);
      if (existing) {
        existing.count = (existing.count ?? 1) + 1;
        return;
      }
      byField.set(key, {
        path: match.fieldPath,
        label: match.label,
        preview: match.value.slice(Math.max(0, match.start - 25), match.start + 35),
        start: match.start,
        end: match.end,
        count: 1,
      });
    });
    return [...byField.values()];
  }, [matches]);
  const review = useMemo<ResumeReviewSummary>(
    () => ({
      score: insights.score.overallScore,
      wordCount: insights.counts.wordCount,
      bulletCount: insights.counts.bulletCount,
      populatedSectionCount: insights.counts.sectionCount,
      estimatedPages: insights.pagination.estimatedPageCount,
      issues: insights.issues.map((issue) => issue.message),
      checklist: (insights.score.checks ?? []).map((check) => ({
        id: check.id,
        label: check.label,
        passed: check.status === 'complete',
        detail:
          insights.score.suggestions?.find((suggestion) => suggestion.id === check.id)?.detail ??
          check.detail,
      })),
    }),
    [insights],
  );

  const focusMatch = useCallback((match: InspectorFindMatch) => {
    const field = rootRef.current?.querySelector<HTMLElement>(
      `[data-resume-field="${match.path.join('.')}"]`,
    );
    field?.focus();
    field?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, []);

  const editor = useMemo(
    () =>
      readOnly
        ? undefined
        : {
            selection,
            onSelect: setSelection,
            onCommit: (path: readonly (string | number)[], value: string) =>
              apply(updateResumeField(mapping, path, value)),
            onCommitMany: (edits: readonly { path: ResumeFieldPath; value: string }[]) =>
              apply(
                edits.reduce(
                  (next, edit) => updateResumeField(next, edit.path, edit.value),
                  mapping,
                ),
              ),
            isLocked: (target: ResumeEditTarget) => isResumeTargetLocked(mapping, target),
            onDragStart: (target: ResumeEditTarget) => {
              dragTargetRef.current = target;
              setDragTarget(target);
            },
            onDrop: dropOnTarget,
          },
    [apply, dropOnTarget, mapping, readOnly, selection],
  );

  const selectedAlignment = alignmentForTarget(mapping, selection?.target);
  const canMoveUp = canMoveResumeTarget(mapping, selection?.target, -1);
  const canMoveDown = canMoveResumeTarget(mapping, selection?.target, 1);
  const selectedLocked = selection ? isResumeTargetLocked(mapping, selection.target) : false;
  const canRemoveSelected = canRemoveResumeTarget(mapping, selection?.target);
  const selectedDirectlyLocked = selection
    ? isResumeTargetDirectlyLocked(mapping, selection.target)
    : false;
  const selectedSection = sectionForTarget(selection?.target);

  const hideSelectedSection = useCallback(() => {
    if (!selectedSection) return;
    const next = setResumeSectionHidden(mapping, selectedSection, true);
    if (next === mapping) return;
    apply(next);
    setSelection(null);
    setAnnouncement(`${selectedSection} hidden`);
  }, [apply, mapping, selectedSection]);

  const resetDesign = useCallback(() => {
    const next = resetResumeVisualDesign(mapping);
    if (next === mapping) return;
    apply(next);
    setAnnouncement('Visual design reset');
  }, [apply, mapping]);

  const commands = useMemo(
    () => [
      {
        id: 'undo',
        label: 'Undo last change',
        shortcut: '⌘ Z',
        enabled: past.length > 0,
        run: undo,
      },
      {
        id: 'redo',
        label: 'Redo last change',
        shortcut: '⇧ ⌘ Z',
        enabled: future.length > 0,
        run: redo,
      },
      {
        id: 'duplicate',
        label: 'Duplicate selected block',
        shortcut: '⌘ D',
        enabled:
          Boolean(selection) &&
          selection?.target.kind !== 'header' &&
          selection?.target.kind !== 'section' &&
          !selectedLocked,
        run: duplicate,
      },
      {
        id: 'bullet',
        label: 'Add achievement bullet',
        shortcut: '⌘ ↵',
        enabled: canAddBullet(selection?.target) && !selectedLocked,
        run: addBullet,
      },
      {
        id: 'top',
        label: 'Move selected block to top',
        shortcut: '⌥ Home',
        enabled: Boolean(selection) && !selectedLocked,
        run: () => moveToBoundary('top'),
      },
      {
        id: 'bottom',
        label: 'Move selected block to bottom',
        shortcut: '⌥ End',
        enabled: Boolean(selection) && !selectedLocked,
        run: () => moveToBoundary('bottom'),
      },
      {
        id: 'lock',
        label: selectedDirectlyLocked ? 'Unlock selected block' : 'Lock selected block',
        shortcut: '⇧ ⌘ L',
        enabled: Boolean(selection) && (!selectedLocked || selectedDirectlyLocked),
        run: toggleLock,
      },
      {
        id: 'hide',
        label: 'Hide selected section',
        shortcut: '⇧ ⌘ H',
        enabled: Boolean(selectedSection) && !selectedLocked,
        run: hideSelectedSection,
      },
      {
        id: 'design',
        label: 'Open design controls',
        shortcut: 'D',
        enabled: true,
        run: () => openInspector('design'),
      },
      {
        id: 'sections',
        label: 'Open section manager',
        shortcut: 'S',
        enabled: true,
        run: () => openInspector('sections'),
      },
      {
        id: 'review',
        label: 'Open strength review',
        shortcut: 'R',
        enabled: true,
        run: () => openInspector('review'),
      },
      {
        id: 'find',
        label: 'Find résumé text',
        shortcut: '⌘ F',
        enabled: true,
        run: openSearch,
      },
      {
        id: 'fit',
        label: 'Fit page to width',
        shortcut: 'F',
        enabled: true,
        run: () => {
          setFitWidth(true);
          fitCanvasToWidth();
        },
      },
      {
        id: 'guides',
        label: showGuides ? 'Hide page guides' : 'Show page guides',
        shortcut: 'G',
        enabled: true,
        run: () => setShowGuides((value) => !value),
      },
      {
        id: 'xray',
        label: xrayMode ? 'Hide X-Ray lens' : 'Show X-Ray lens',
        shortcut: 'X',
        enabled: true,
        run: () => setXrayMode((value) => !value),
      },
      {
        id: 'focus',
        label: focusMode ? 'Exit focus mode' : 'Enter focus mode',
        shortcut: '⇧ F',
        enabled: true,
        run: () => setFocusMode((value) => !value),
      },
      {
        id: 'reset-design',
        label: 'Reset visual design',
        shortcut: '',
        enabled: true,
        run: resetDesign,
      },
    ],
    [
      addBullet,
      duplicate,
      fitCanvasToWidth,
      focusMode,
      future.length,
      hideSelectedSection,
      moveToBoundary,
      openInspector,
      openSearch,
      past.length,
      redo,
      resetDesign,
      selectedDirectlyLocked,
      selectedLocked,
      selectedSection,
      selection,
      showGuides,
      toggleLock,
      undo,
      xrayMode,
    ],
  );
  const filteredCommands = useMemo(() => {
    const query = commandQuery.trim().toLowerCase();
    return query
      ? commands.filter((command) => command.label.toLowerCase().includes(query))
      : commands;
  }, [commandQuery, commands]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const element = event.target as HTMLElement;
    const mod = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();

    if (!readOnly && !studio && mod && key === 'k') {
      event.preventDefault();
      openCommandPalette();
      return;
    }
    if (!readOnly && mod && key === 'f') {
      event.preventDefault();
      openSearch();
      return;
    }
    if (mod && key === '0') {
      event.preventDefault();
      setManualZoom(1);
      return;
    }
    if (mod && (key === '=' || key === '+')) {
      event.preventDefault();
      setManualZoom(zoom + ZOOM_STEP);
      return;
    }
    if (mod && key === '-') {
      event.preventDefault();
      setManualZoom(zoom - ZOOM_STEP);
      return;
    }
    if (
      element.isContentEditable ||
      ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(element.tagName)
    ) {
      return;
    }
    if (!readOnly && !mod && !event.altKey && event.shiftKey && key === 'f') {
      event.preventDefault();
      setFocusMode((value) => !value);
      return;
    }
    if (!readOnly && !mod && !event.altKey && !event.shiftKey) {
      if (key === 'd') {
        event.preventDefault();
        openInspector('design');
        return;
      }
      if (key === 's') {
        event.preventDefault();
        openInspector('sections');
        return;
      }
      if (key === 'r') {
        event.preventDefault();
        openInspector('review');
        return;
      }
      if (key === 'f') {
        event.preventDefault();
        fitToWidth();
        return;
      }
      if (key === 'g') {
        event.preventDefault();
        setShowGuides((value) => !value);
        return;
      }
    }
    if (!readOnly && mod && key === 'z') {
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
      return;
    }
    if (!readOnly && mod && key === 'd') {
      event.preventDefault();
      duplicate();
      return;
    }
    if (!readOnly && mod && event.key === 'Enter') {
      event.preventDefault();
      addBullet();
      return;
    }
    if (!readOnly && mod && event.shiftKey && key === 'l') {
      event.preventDefault();
      toggleLock();
      return;
    }
    if (!readOnly && mod && event.shiftKey && key === 'h') {
      event.preventDefault();
      hideSelectedSection();
      return;
    }
    if (!readOnly && event.altKey && event.key === 'Home') {
      event.preventDefault();
      moveToBoundary('top');
      return;
    }
    if (!readOnly && event.altKey && event.key === 'End') {
      event.preventDefault();
      moveToBoundary('bottom');
      return;
    }
    if (!readOnly && event.altKey && event.key === 'ArrowUp') {
      event.preventDefault();
      move(-1);
      return;
    }
    if (!readOnly && event.altKey && event.key === 'ArrowDown') {
      event.preventDefault();
      move(1);
      return;
    }
    if (!readOnly && (event.key === 'Delete' || event.key === 'Backspace') && canRemoveSelected) {
      event.preventDefault();
      remove();
      return;
    }
    if (event.key === 'Escape') {
      if (commandPaletteOpen) closeCommandPalette();
      else if (focusMode) setFocusMode(false);
      else setSelection(null);
    }
  };

  const selectionTools = (
    <>
      <div className="resume-canvas-toolbar__group" aria-label="History">
        <button type="button" onClick={undo} disabled={past.length === 0} aria-label="Undo">
          <Undo2 />
        </button>
        <button type="button" onClick={redo} disabled={future.length === 0} aria-label="Redo">
          <Redo2 />
        </button>
      </div>

      <div className="resume-canvas-toolbar__group" aria-label="Move selected block">
        <button
          type="button"
          onClick={() => move(-1)}
          disabled={!canMoveUp}
          aria-label="Move selected block up"
          title="Move up (Alt+↑)"
        >
          <ArrowUp />
        </button>
        <button
          type="button"
          onClick={() => move(1)}
          disabled={!canMoveDown}
          aria-label="Move selected block down"
          title="Move down (Alt+↓)"
        >
          <ArrowDown />
        </button>
        <button
          type="button"
          onClick={() => moveToBoundary('top')}
          disabled={!selection || selectedLocked}
          aria-label="Move selected block to top"
          title="Move to top (Alt+Home)"
        >
          <ChevronsUp />
        </button>
        <button
          type="button"
          onClick={() => moveToBoundary('bottom')}
          disabled={!selection || selectedLocked}
          aria-label="Move selected block to bottom"
          title="Move to bottom (Alt+End)"
        >
          <ChevronsDown />
        </button>
      </div>

      <div className="resume-canvas-toolbar__group" aria-label="Align selected block">
        {(
          [
            ['left', AlignLeft],
            ['center', AlignCenter],
            ['right', AlignRight],
          ] as const
        ).map(([alignment, Icon]) => (
          <button
            key={alignment}
            type="button"
            onClick={() => align(alignment)}
            disabled={!selection || selectedLocked}
            aria-label={`Align selected block ${alignment}`}
            aria-pressed={selectedAlignment === alignment}
          >
            <Icon />
          </button>
        ))}
      </div>

      <div className="resume-canvas-toolbar__group" aria-label="Selected block actions">
        <button
          type="button"
          onClick={duplicate}
          disabled={
            !selection ||
            selection.target.kind === 'header' ||
            selection.target.kind === 'section' ||
            selectedLocked
          }
          aria-label="Duplicate selected block"
          title="Duplicate (Cmd/Ctrl+D)"
        >
          <CopyPlus />
        </button>
        <button
          type="button"
          onClick={addBullet}
          disabled={!canAddBullet(selection?.target) || selectedLocked}
          aria-label="Add achievement bullet"
          title="Add bullet (Cmd/Ctrl+Enter)"
        >
          <CirclePlus />
        </button>
        <button
          type="button"
          onClick={toggleLock}
          disabled={!selection || (selectedLocked && !selectedDirectlyLocked)}
          aria-label={selectedDirectlyLocked ? 'Unlock selected block' : 'Lock selected block'}
          aria-pressed={selectedLocked}
          title={
            selectedLocked && !selectedDirectlyLocked
              ? 'Locked by its parent block'
              : selectedDirectlyLocked
                ? 'Unlock selected block'
                : 'Lock selected block'
          }
        >
          {selectedDirectlyLocked ? <LockOpen /> : <Lock />}
        </button>
      </div>

      <button
        type="button"
        className="resume-canvas-toolbar__delete"
        onClick={remove}
        disabled={!canRemoveSelected}
        aria-label="Delete selected block"
        title="Delete selected block"
      >
        <Trash2 />
      </button>
    </>
  );

  return (
    <div
      ref={rootRef}
      className={`resume-canvas flex min-h-0 flex-1 flex-col${focusMode ? ' resume-canvas--focus' : ''}`}
      data-variant={variant}
      onKeyDown={handleKeyDown}
    >
      {studio ? (
        // The studio's page: block tools float in only while a block is selected.
        !readOnly && selection ? (
          <div className="resume-canvas-selbar" role="toolbar" aria-label="Selected block tools">
            <span className="resume-canvas-selbar__label" title={selection.label}>
              {selection.label}
            </span>
            {selectionTools}
            <button
              type="button"
              className="resume-canvas-selbar__close"
              onClick={() => setSelection(null)}
              aria-label="Deselect block"
              title="Deselect (Esc)"
            >
              <X />
            </button>
          </div>
        ) : null
      ) : (
        <div className="resume-canvas-toolbar" role="toolbar" aria-label="Résumé canvas tools">
          <div className="resume-canvas-toolbar__context">
            <MousePointer2 className="h-4 w-4" />
            <div>
              <strong>{selection?.label ?? (readOnly ? 'Preview' : 'Select something')}</strong>
              <span>
                {readOnly
                  ? 'This résumé is read only'
                  : selection
                    ? 'Edit the text directly on the page'
                    : 'Click text to edit; click a block to arrange it'}
              </span>
            </div>
            <button
              type="button"
              className="resume-canvas-toolbar__score"
              onClick={() => openInspector('review')}
              disabled={readOnly}
              aria-label={`Open strength review, score ${review.score}`}
            >
              <strong>{review.score}</strong>
              <span>Strength</span>
            </button>
          </div>

          {!readOnly && selectionTools}

          <div className="resume-canvas-toolbar__group" aria-label="Canvas zoom">
            <button
              type="button"
              onClick={() => setManualZoom(zoom - ZOOM_STEP)}
              disabled={zoom <= ZOOM_MIN}
              aria-label="Zoom out"
            >
              <ZoomOut />
            </button>
            <button
              type="button"
              className="resume-canvas-toolbar__zoom-value"
              onClick={() => setManualZoom(1)}
              aria-label="Reset zoom to 100%"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => setManualZoom(zoom + ZOOM_STEP)}
              disabled={zoom >= ZOOM_MAX}
              aria-label="Zoom in"
            >
              <ZoomIn />
            </button>
            <button
              type="button"
              onClick={fitToWidth}
              aria-label="Fit résumé page to width"
              aria-pressed={fitWidth}
            >
              <Maximize2 />
            </button>
            {[0.75, 1, 1.25].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setManualZoom(preset)}
                aria-pressed={!fitWidth && Math.abs(zoom - preset) < 0.03}
                aria-label={`Set zoom to ${Math.round(preset * 100)}%`}
                className="resume-canvas-toolbar__zoom-preset"
              >
                {Math.round(preset * 100)}%
              </button>
            ))}
          </div>

          <div className="resume-canvas-toolbar__group" aria-label="Canvas view">
            <button
              type="button"
              onClick={() => setShowGuides((value) => !value)}
              aria-label={showGuides ? 'Hide page guides' : 'Show page guides'}
              aria-pressed={showGuides}
            >
              <Grid2X2 />
            </button>
            <button
              type="button"
              onClick={() => setXrayMode((value) => !value)}
              aria-label={xrayMode ? 'Hide X-Ray lens' : 'Show X-Ray lens'}
              aria-pressed={xrayMode}
              title="X-Ray Diagnostic Lens (Metrics, Action Verbs, Buzzwords & Encyclopedia Skills)"
            >
              <ScanSearch />
            </button>
            <button
              type="button"
              onClick={() => setFocusMode((value) => !value)}
              aria-label={focusMode ? 'Exit focus mode' : 'Enter focus mode'}
              aria-pressed={focusMode}
            >
              <Focus />
            </button>
          </div>
          {!readOnly && (
            <>
              <div className="resume-canvas-toolbar__group" aria-label="Studio panels">
                <button
                  type="button"
                  onClick={() => openInspector('design')}
                  aria-label="Open design controls"
                  aria-pressed={inspectorOpen && inspectorTab === 'design'}
                >
                  <PanelRightOpen />
                </button>
                <button
                  type="button"
                  onClick={openSearch}
                  aria-label="Find résumé text"
                  aria-pressed={inspectorOpen && inspectorTab === 'review'}
                >
                  <Search />
                </button>
                <button
                  type="button"
                  onClick={openCommandPalette}
                  aria-label="Open command palette"
                  title="Command palette (Cmd/Ctrl+K)"
                >
                  <Command />
                </button>
              </div>

              <div
                className={`resume-canvas-toolbar__save resume-canvas-toolbar__save--${saveState}`}
                role="status"
              >
                {saveState === 'saving' ? <Loader2 className="animate-spin" /> : <Check />}
                <span>{statusCopy(saveState)}</span>
                {onSave && (
                  <button
                    type="button"
                    onClick={onSave}
                    disabled={
                      saveState === 'clean' || saveState === 'saved' || saveState === 'saving'
                    }
                  >
                    <Save />
                    {saveLabel}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      )}

      <div
        className="resume-canvas__workspace"
        data-dragging={dragTarget ? resumeTargetKey(dragTarget) : undefined}
        onDragEnd={() => {
          dragTargetRef.current = null;
          setDragTarget(null);
        }}
      >
        <div
          ref={viewportRef}
          className="resume-canvas__viewport"
          data-guides={showGuides || undefined}
          // A click on the desk around the page lets the selected block go.
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setSelection(null);
          }}
        >
          {xrayMode && (
            <div
              className="mx-auto mb-2 flex max-w-[816px] flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-[var(--jobs-hairline)] bg-[var(--surface)] px-3 py-1.5 text-[length:var(--fs-2xs)] text-ink2"
              role="region"
              aria-label="X-Ray diagnostic legend"
            >
              <span className="font-medium text-ink">X-Ray</span>
              {/* Swatches match the marks on the page. */}
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-emerald-100 ring-1 ring-emerald-300" />
                Quantified metrics
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-amber-100 ring-1 ring-amber-300" />
                Weak verbs
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-rose-100 ring-1 ring-rose-300" />
                Buzzwords
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-teal-100 ring-1 ring-teal-300" />
                Skills — hover to inspect
              </span>
            </div>
          )}
          <div
            className="resume-canvas__document"
            style={
              {
                '--resume-canvas-zoom': zoom,
              } as CSSProperties
            }
          >
            {xrayMode || enableEntityPopovers ? (
              <ResumeEntityPopoverLayer
                mapping={mapping}
                onAddSkill={onAddSkill}
                allowClickThrough
                prefetchOnMount={false}
              >
                <ResumeTemplate
                  mapping={mapping}
                  focus={focus}
                  editor={editor}
                  interactive={!readOnly}
                  xrayMode={xrayMode}
                />
              </ResumeEntityPopoverLayer>
            ) : (
              <ResumeTemplate mapping={mapping} focus={focus} editor={editor} xrayMode={xrayMode} />
            )}
          </div>
        </div>

        {inspectorOpen && !readOnly && !studio && (
          <ResumeCanvasInspector
            mapping={mapping}
            tab={inspectorTab}
            review={review}
            searchQuery={searchQuery}
            searchMatches={inspectorMatches}
            onTabChange={setInspectorTab}
            onClose={() => setInspectorOpen(false)}
            onPresentationChange={applyPresentation}
            onResetDesign={resetDesign}
            onAddSectionContent={addSectionContent}
            onSectionVisibilityChange={(section, visible) =>
              apply(setResumeSectionHidden(mapping, section, !visible))
            }
            onSectionTitleChange={(section, title) =>
              apply(setResumeSectionTitle(mapping, section, title))
            }
            onSearchChange={setSearchQuery}
            onFocusMatch={focusMatch}
            onTemplateChange={(templateId) => apply(withTemplate(mapping, templateId))}
          />
        )}
      </div>

      {commandPaletteOpen && !readOnly && !studio && (
        <div
          className="resume-command-palette"
          role="presentation"
          onMouseDown={(event) => {
            if (event.currentTarget === event.target) closeCommandPalette();
          }}
        >
          <div
            ref={commandDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Résumé editor commands"
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                closeCommandPalette();
                return;
              }
              if (event.key !== 'Tab') return;
              const focusable = Array.from(
                commandDialogRef.current?.querySelectorAll<HTMLElement>(
                  'input, button:not(:disabled)',
                ) ?? [],
              );
              if (focusable.length === 0) return;
              const first = focusable[0]!;
              const last = focusable[focusable.length - 1]!;
              if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last.focus();
              } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
              }
            }}
          >
            <label>
              <Command />
              <input
                ref={commandInputRef}
                type="search"
                value={commandQuery}
                onChange={(event) => setCommandQuery(event.target.value)}
                placeholder="Type a command"
                aria-label="Search résumé editor commands"
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return;
                  if (event.key === 'Escape') {
                    event.stopPropagation();
                    closeCommandPalette();
                  }
                  if (event.key === 'Enter') {
                    const first = filteredCommands.find((command) => command.enabled);
                    if (!first) return;
                    event.preventDefault();
                    first.run();
                    closeCommandPalette();
                  }
                }}
              />
              <kbd>esc</kbd>
            </label>
            <div>
              {filteredCommands.map((command) => (
                <button
                  key={command.id}
                  type="button"
                  disabled={!command.enabled}
                  onClick={() => {
                    command.run();
                    closeCommandPalette();
                  }}
                >
                  <span>{command.label}</span>
                  {command.shortcut && <kbd>{command.shortcut}</kbd>}
                </button>
              ))}
              {filteredCommands.length === 0 && <p>No matching commands</p>}
            </div>
          </div>
        </div>
      )}

      <div className="sr-only" aria-live="polite">
        {announcement}
      </div>
    </div>
  );
}
