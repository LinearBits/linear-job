import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';
import type { ResumeMapping, ResumeSectionId } from '../data/resumesApi';
import { ResumeTemplate } from '../ResumeTemplate';
import { withTemplate } from '../source/originalTemplate';
import { ResumeEntityPopoverLayer } from '../intel/InteractiveResumePreview';
import { resumeTargetKey, setResumeSectionHidden, setResumeSectionTitle } from './editorModel';
import {
  ResumeCanvasInspector,
  type ResumeFindMatch as InspectorFindMatch,
  type ResumeInspectorTab,
} from './ResumeCanvasInspector';
import { analyzeResume, findResumeMatches } from './resumeEditorInsights';
import type { SelectedBulletRewriteRequest } from './BulletBoosterStrip';
import {
  STUDIO_FIT_MIN,
  buildCanvasCommands,
  buildInspectorMatches,
  buildReviewSummary,
  clampZoom,
  handleCanvasKeyDown,
  type ResumeCanvasSaveState,
} from './canvasCommandHelpers';
import {
  ResumeCanvasStudioSelbar,
  ResumeCanvasToolbar,
  ResumeCanvasXrayLegend,
} from './ResumeCanvasToolbar';
import { ResumeCommandPalette } from './ResumeCommandPalette';
import { useResumeCanvasActions } from './useResumeCanvasActions';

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
  variant?: 'standalone' | 'studio' | undefined;
  xray?: boolean | undefined;
  onOpenPanel?: ((panel: ResumeInspectorTab) => void) | undefined;
  onOpenFind?: (() => void) | undefined;
  onSelectSection?: ((section: ResumeSectionId | 'header' | null) => void) | undefined;
  zoomPref?: number | 'fit' | undefined;
  onZoomPrefChange?: ((zoom: number | 'fit') => void) | undefined;
  onZoomChange?: ((scale: number) => void) | undefined;
  onOpenEncyclopediaSkill?: ((skillId: string) => void) | undefined;
  onAiRewriteBullet?: ((req: SelectedBulletRewriteRequest) => void) | undefined;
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
  onOpenEncyclopediaSkill,
  onAiRewriteBullet,
}: EditableResumeCanvasProps) {
  const studio = variant === 'studio';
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
  const [searchQuery, setSearchQuery] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const searchFocusRef = useRef(false);
  const commandReturnFocusRef = useRef<HTMLElement | null>(null);
  const commandShouldRestoreFocusRef = useRef(false);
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

  const actions = useResumeCanvasActions({
    mapping,
    readOnly,
    resetKey,
    onChange,
    rootRef,
  });
  const {
    selection,
    setSelection,
    pastLength,
    futureLength,
    dragTarget,
    clearDragTarget,
    announcement,
    apply,
    undo,
    redo,
    move,
    remove,
    applyPresentation,
    duplicate,
    addBullet,
    addSectionContent,
    moveToBoundary,
    toggleLock,
    hideSelectedSection,
    resetDesign,
    editor,
    selectedLocked,
    canRemoveSelected,
    selectedDirectlyLocked,
    selectedSection,
    selectionToolsProps,
  } = actions;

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
    setSearchQuery('');
    commandShouldRestoreFocusRef.current = false;
    setCommandPaletteOpen(false);
  }, [resetKey]);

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
    if (commandPaletteOpen || !commandShouldRestoreFocusRef.current) return;
    commandShouldRestoreFocusRef.current = false;
    const returnFocus = commandReturnFocusRef.current;
    requestAnimationFrame(() => returnFocus?.focus());
  }, [commandPaletteOpen]);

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
  const inspectorMatches = useMemo(() => buildInspectorMatches(matches), [matches]);
  const review = useMemo(() => buildReviewSummary(insights), [insights]);

  const focusMatch = useCallback((match: InspectorFindMatch) => {
    const field = rootRef.current?.querySelector<HTMLElement>(
      `[data-resume-field="${match.path.join('.')}"]`,
    );
    field?.focus();
    field?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, []);

  const commands = useMemo(
    () =>
      buildCanvasCommands({
        pastLength,
        futureLength,
        selection,
        selectedLocked,
        selectedDirectlyLocked,
        selectedSection,
        showGuides,
        xrayMode,
        focusMode,
        undo,
        redo,
        duplicate,
        addBullet,
        moveToBoundary,
        toggleLock,
        hideSelectedSection,
        openInspector,
        openSearch,
        onFitWidth: () => {
          setFitWidth(true);
          fitCanvasToWidth();
        },
        onToggleGuides: () => setShowGuides((value) => !value),
        onToggleXray: () => setXrayMode((value) => !value),
        onToggleFocus: () => setFocusMode((value) => !value),
        resetDesign,
      }),
    [
      addBullet,
      duplicate,
      fitCanvasToWidth,
      focusMode,
      futureLength,
      hideSelectedSection,
      moveToBoundary,
      openInspector,
      openSearch,
      pastLength,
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

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) =>
    handleCanvasKeyDown(event, {
      readOnly,
      studio,
      zoom,
      canRemoveSelected,
      commandPaletteOpen,
      focusMode,
      openCommandPalette,
      closeCommandPalette,
      openSearch,
      setManualZoom,
      toggleFocusMode: () => setFocusMode((value) => !value),
      exitFocusMode: () => setFocusMode(false),
      openInspector,
      fitToWidth,
      toggleGuides: () => setShowGuides((value) => !value),
      undo,
      redo,
      duplicate,
      addBullet,
      toggleLock,
      hideSelectedSection,
      moveToBoundary,
      move,
      remove,
      clearSelection: () => setSelection(null),
    });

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
          <ResumeCanvasStudioSelbar
            mapping={mapping}
            selection={selection}
            selectionToolsProps={selectionToolsProps}
            onDeselect={() => setSelection(null)}
            onApply={apply}
            onOpenEncyclopediaSkill={onOpenEncyclopediaSkill}
            onAiRewriteBullet={onAiRewriteBullet}
          />
        ) : null
      ) : (
        <ResumeCanvasToolbar
          readOnly={readOnly}
          selection={selection}
          reviewScore={review.score}
          selectionToolsProps={selectionToolsProps}
          zoom={zoom}
          fitWidth={fitWidth}
          showGuides={showGuides}
          xrayMode={xrayMode}
          focusMode={focusMode}
          inspectorOpen={inspectorOpen}
          inspectorTab={inspectorTab}
          saveState={saveState}
          saveLabel={saveLabel}
          onSave={onSave}
          onSetManualZoom={setManualZoom}
          onFitToWidth={fitToWidth}
          onToggleGuides={() => setShowGuides((value) => !value)}
          onToggleXray={() => setXrayMode((value) => !value)}
          onToggleFocus={() => setFocusMode((value) => !value)}
          onOpenInspector={openInspector}
          onOpenSearch={openSearch}
          onOpenCommandPalette={openCommandPalette}
        />
      )}

      <div
        className="resume-canvas__workspace"
        data-dragging={dragTarget ? resumeTargetKey(dragTarget) : undefined}
        onDragEnd={clearDragTarget}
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
          {xrayMode && <ResumeCanvasXrayLegend />}
          <div
            className="resume-canvas__document"
            style={{ '--resume-canvas-zoom': zoom } as CSSProperties}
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
        <ResumeCommandPalette commands={commands} onClose={closeCommandPalette} />
      )}

      <div className="sr-only" aria-live="polite">
        {announcement}
      </div>
    </div>
  );
}
