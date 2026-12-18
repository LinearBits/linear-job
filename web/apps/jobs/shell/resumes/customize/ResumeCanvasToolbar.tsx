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
import type { ResumeMapping, ResumeTextAlignment } from '../data/resumesApi';
import type { ResumeEditSelection } from './editorModel';
import type { ResumeInspectorTab } from './ResumeCanvasInspector';
import { BulletBoosterStrip, type SelectedBulletRewriteRequest } from './BulletBoosterStrip';
import {
  ZOOM_MAX,
  ZOOM_MIN,
  ZOOM_STEP,
  canAddBullet,
  statusCopy,
  type ResumeCanvasSaveState,
} from './canvasCommandHelpers';

export interface SelectionToolsProps {
  selection: ResumeEditSelection | null;
  canUndo: boolean;
  canRedo: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  selectedAlignment: ResumeTextAlignment | undefined;
  selectedLocked: boolean;
  selectedDirectlyLocked: boolean;
  canRemoveSelected: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onMove: (direction: -1 | 1) => void;
  onMoveToBoundary: (boundary: 'top' | 'bottom') => void;
  onAlign: (alignment: ResumeTextAlignment) => void;
  onDuplicate: () => void;
  onAddBullet: () => void;
  onToggleLock: () => void;
  onRemove: () => void;
}

export function ResumeCanvasSelectionTools({
  selection,
  canUndo,
  canRedo,
  canMoveUp,
  canMoveDown,
  selectedAlignment,
  selectedLocked,
  selectedDirectlyLocked,
  canRemoveSelected,
  onUndo,
  onRedo,
  onMove,
  onMoveToBoundary,
  onAlign,
  onDuplicate,
  onAddBullet,
  onToggleLock,
  onRemove,
}: SelectionToolsProps) {
  return (
    <>
      <div className="resume-canvas-toolbar__group" aria-label="History">
        <button type="button" onClick={onUndo} disabled={!canUndo} aria-label="Undo">
          <Undo2 />
        </button>
        <button type="button" onClick={onRedo} disabled={!canRedo} aria-label="Redo">
          <Redo2 />
        </button>
      </div>

      <div className="resume-canvas-toolbar__group" aria-label="Move selected block">
        <button
          type="button"
          onClick={() => onMove(-1)}
          disabled={!canMoveUp}
          aria-label="Move selected block up"
          title="Move up (Alt+↑)"
        >
          <ArrowUp />
        </button>
        <button
          type="button"
          onClick={() => onMove(1)}
          disabled={!canMoveDown}
          aria-label="Move selected block down"
          title="Move down (Alt+↓)"
        >
          <ArrowDown />
        </button>
        <button
          type="button"
          onClick={() => onMoveToBoundary('top')}
          disabled={!selection || selectedLocked}
          aria-label="Move selected block to top"
          title="Move to top (Alt+Home)"
        >
          <ChevronsUp />
        </button>
        <button
          type="button"
          onClick={() => onMoveToBoundary('bottom')}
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
            onClick={() => onAlign(alignment)}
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
          onClick={onDuplicate}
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
          onClick={onAddBullet}
          disabled={!canAddBullet(selection?.target) || selectedLocked}
          aria-label="Add achievement bullet"
          title="Add bullet (Cmd/Ctrl+Enter)"
        >
          <CirclePlus />
        </button>
        <button
          type="button"
          onClick={onToggleLock}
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
        onClick={onRemove}
        disabled={!canRemoveSelected}
        aria-label="Delete selected block"
        title="Delete selected block"
      >
        <Trash2 />
      </button>
    </>
  );
}

interface ResumeCanvasStudioSelbarProps {
  mapping: ResumeMapping;
  selection: ResumeEditSelection;
  selectionToolsProps: SelectionToolsProps;
  onDeselect: () => void;
  onApply: (next: ResumeMapping) => void;
  onOpenEncyclopediaSkill?: ((skillId: string) => void) | undefined;
  onAiRewriteBullet?: ((req: SelectedBulletRewriteRequest) => void) | undefined;
}

export function ResumeCanvasStudioSelbar({
  mapping,
  selection,
  selectionToolsProps,
  onDeselect,
  onApply,
  onOpenEncyclopediaSkill,
  onAiRewriteBullet,
}: ResumeCanvasStudioSelbarProps) {
  return (
    <div className="resume-canvas-selbar" role="toolbar" aria-label="Selected block tools">
      <span className="resume-canvas-selbar__label" title={selection.label}>
        {selection.label.replace(/\b\w/g, (c) => c.toUpperCase())}
      </span>
      <ResumeCanvasSelectionTools {...selectionToolsProps} />
      <button
        type="button"
        className="resume-canvas-selbar__close"
        onClick={onDeselect}
        aria-label="Deselect block"
        title="Deselect (Esc)"
      >
        <X />
      </button>
      <BulletBoosterStrip
        mapping={mapping}
        target={selection.target}
        onApply={onApply}
        onOpenEncyclopediaSkill={onOpenEncyclopediaSkill}
        onAiRewriteBullet={onAiRewriteBullet}
      />
    </div>
  );
}

interface ResumeCanvasToolbarProps {
  readOnly: boolean;
  selection: ResumeEditSelection | null;
  reviewScore: number;
  selectionToolsProps: SelectionToolsProps;
  zoom: number;
  fitWidth: boolean;
  showGuides: boolean;
  xrayMode: boolean;
  focusMode: boolean;
  inspectorOpen: boolean;
  inspectorTab: ResumeInspectorTab;
  saveState: ResumeCanvasSaveState;
  saveLabel: string;
  onSave?: (() => void) | undefined;
  onSetManualZoom: (value: number) => void;
  onFitToWidth: () => void;
  onToggleGuides: () => void;
  onToggleXray: () => void;
  onToggleFocus: () => void;
  onOpenInspector: (tab: ResumeInspectorTab) => void;
  onOpenSearch: () => void;
  onOpenCommandPalette: () => void;
}

export function ResumeCanvasToolbar({
  readOnly,
  selection,
  reviewScore,
  selectionToolsProps,
  zoom,
  fitWidth,
  showGuides,
  xrayMode,
  focusMode,
  inspectorOpen,
  inspectorTab,
  saveState,
  saveLabel,
  onSave,
  onSetManualZoom,
  onFitToWidth,
  onToggleGuides,
  onToggleXray,
  onToggleFocus,
  onOpenInspector,
  onOpenSearch,
  onOpenCommandPalette,
}: ResumeCanvasToolbarProps) {
  return (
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
          onClick={() => onOpenInspector('review')}
          disabled={readOnly}
          aria-label={`Open strength review, score ${reviewScore}`}
        >
          <strong>{reviewScore}</strong>
          <span>Strength</span>
        </button>
      </div>

      {!readOnly && <ResumeCanvasSelectionTools {...selectionToolsProps} />}

      <div className="resume-canvas-toolbar__group" aria-label="Canvas zoom">
        <button
          type="button"
          onClick={() => onSetManualZoom(zoom - ZOOM_STEP)}
          disabled={zoom <= ZOOM_MIN}
          aria-label="Zoom out"
        >
          <ZoomOut />
        </button>
        <button
          type="button"
          className="resume-canvas-toolbar__zoom-value"
          onClick={() => onSetManualZoom(1)}
          aria-label="Reset zoom to 100%"
        >
          {Math.round(zoom * 100)}%
        </button>
        <button
          type="button"
          onClick={() => onSetManualZoom(zoom + ZOOM_STEP)}
          disabled={zoom >= ZOOM_MAX}
          aria-label="Zoom in"
        >
          <ZoomIn />
        </button>
        <button
          type="button"
          onClick={onFitToWidth}
          aria-label="Fit résumé page to width"
          aria-pressed={fitWidth}
        >
          <Maximize2 />
        </button>
        {[0.75, 1, 1.25].map((preset) => (
          <button
            key={preset}
            type="button"
            onClick={() => onSetManualZoom(preset)}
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
          onClick={onToggleGuides}
          aria-label={showGuides ? 'Hide page guides' : 'Show page guides'}
          aria-pressed={showGuides}
        >
          <Grid2X2 />
        </button>
        <button
          type="button"
          onClick={onToggleXray}
          aria-label={xrayMode ? 'Hide X-Ray lens' : 'Show X-Ray lens'}
          aria-pressed={xrayMode}
          title="X-Ray Diagnostic Lens (Metrics, Action Verbs, Buzzwords & Encyclopedia Skills)"
        >
          <ScanSearch />
        </button>
        <button
          type="button"
          onClick={onToggleFocus}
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
              onClick={() => onOpenInspector('design')}
              aria-label="Open design controls"
              aria-pressed={inspectorOpen && inspectorTab === 'design'}
            >
              <PanelRightOpen />
            </button>
            <button
              type="button"
              onClick={onOpenSearch}
              aria-label="Find résumé text"
              aria-pressed={inspectorOpen && inspectorTab === 'review'}
            >
              <Search />
            </button>
            <button
              type="button"
              onClick={onOpenCommandPalette}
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
                disabled={saveState === 'clean' || saveState === 'saved' || saveState === 'saving'}
              >
                <Save />
                {saveLabel}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export function ResumeCanvasXrayLegend() {
  return (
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
  );
}
