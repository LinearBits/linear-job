import {
  AlignCenterIcon,
  AlignLeftIcon,
  AlignRightIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  ChevronsDownIcon,
  ChevronsUpIcon,
  CirclePlusIcon,
  CommandIcon,
  CopyPlusIcon,
  FocusIcon,
  Grid2X2Icon,
  Loader2Icon,
  LockIcon,
  LockOpenIcon,
  Maximize2Icon,
  MousePointer2Icon,
  PanelRightOpenIcon,
  Redo2Icon,
  SaveIcon,
  ScanSearchIcon,
  SearchIcon,
  Trash2Icon,
  Undo2Icon,
  XIcon,
  ZoomInIcon,
  ZoomOutIcon,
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
        <button
          tabIndex={!canUndo ? -1 : 0}
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          aria-label="Undo"
        >
          <Undo2Icon />
        </button>
        <button
          tabIndex={!canRedo ? -1 : 0}
          type="button"
          onClick={onRedo}
          disabled={!canRedo}
          aria-label="Redo"
        >
          <Redo2Icon />
        </button>
      </div>

      <div className="resume-canvas-toolbar__group" aria-label="Move selected block">
        <button
          tabIndex={!canMoveUp ? -1 : 0}
          type="button"
          onClick={() => onMove(-1)}
          disabled={!canMoveUp}
          aria-label="Move selected block up"
          title="Move up (Alt+↑)"
        >
          <ArrowUpIcon />
        </button>
        <button
          tabIndex={!canMoveDown ? -1 : 0}
          type="button"
          onClick={() => onMove(1)}
          disabled={!canMoveDown}
          aria-label="Move selected block down"
          title="Move down (Alt+↓)"
        >
          <ArrowDownIcon />
        </button>
        <button
          tabIndex={!selection || selectedLocked ? -1 : 0}
          type="button"
          onClick={() => onMoveToBoundary('top')}
          disabled={!selection || selectedLocked}
          aria-label="Move selected block to top"
          title="Move to top (Alt+Home)"
        >
          <ChevronsUpIcon />
        </button>
        <button
          tabIndex={!selection || selectedLocked ? -1 : 0}
          type="button"
          onClick={() => onMoveToBoundary('bottom')}
          disabled={!selection || selectedLocked}
          aria-label="Move selected block to bottom"
          title="Move to bottom (Alt+End)"
        >
          <ChevronsDownIcon />
        </button>
      </div>

      <div className="resume-canvas-toolbar__group" aria-label="Align selected block">
        {(
          [
            ['left', AlignLeftIcon],
            ['center', AlignCenterIcon],
            ['right', AlignRightIcon],
          ] as const
        ).map(([alignment, Icon]) => (
          <button
            tabIndex={!selection || selectedLocked ? -1 : 0}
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
          tabIndex={0}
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
          <CopyPlusIcon />
        </button>
        <button
          tabIndex={0}
          type="button"
          onClick={onAddBullet}
          disabled={!canAddBullet(selection?.target) || selectedLocked}
          aria-label="Add achievement bullet"
          title="Add bullet (Cmd/Ctrl+Enter)"
        >
          <CirclePlusIcon />
        </button>
        <button
          tabIndex={!selection || (selectedLocked && !selectedDirectlyLocked) ? -1 : 0}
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
          {selectedDirectlyLocked ? <LockOpenIcon /> : <LockIcon />}
        </button>
      </div>

      <button
        tabIndex={!canRemoveSelected ? -1 : 0}
        type="button"
        className="resume-canvas-toolbar__delete"
        onClick={onRemove}
        disabled={!canRemoveSelected}
        aria-label="Delete selected block"
        title="Delete selected block"
      >
        <Trash2Icon />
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
        tabIndex={0}
        type="button"
        className="resume-canvas-selbar__close"
        onClick={onDeselect}
        aria-label="Deselect block"
        title="Deselect (Esc)"
      >
        <XIcon />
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
        <MousePointer2Icon className="h-4 w-4" />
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
          tabIndex={readOnly ? -1 : 0}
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
          tabIndex={0}
          type="button"
          onClick={() => onSetManualZoom(zoom - ZOOM_STEP)}
          disabled={zoom <= ZOOM_MIN}
          aria-label="Zoom out"
        >
          <ZoomOutIcon />
        </button>
        <button
          tabIndex={0}
          type="button"
          className="resume-canvas-toolbar__zoom-value"
          onClick={() => onSetManualZoom(1)}
          aria-label="Reset zoom to 100%"
        >
          {Math.round(zoom * 100)}%
        </button>
        <button
          tabIndex={0}
          type="button"
          onClick={() => onSetManualZoom(zoom + ZOOM_STEP)}
          disabled={zoom >= ZOOM_MAX}
          aria-label="Zoom in"
        >
          <ZoomInIcon />
        </button>
        <button
          tabIndex={0}
          type="button"
          onClick={onFitToWidth}
          aria-label="Fit résumé page to width"
          aria-pressed={fitWidth}
        >
          <Maximize2Icon />
        </button>
        {[0.75, 1, 1.25].map((preset) => (
          <button
            tabIndex={0}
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
          tabIndex={0}
          type="button"
          onClick={onToggleGuides}
          aria-label={showGuides ? 'Hide page guides' : 'Show page guides'}
          aria-pressed={showGuides}
        >
          <Grid2X2Icon />
        </button>
        <button
          tabIndex={0}
          type="button"
          onClick={onToggleXray}
          aria-label={xrayMode ? 'Hide X-Ray lens' : 'Show X-Ray lens'}
          aria-pressed={xrayMode}
          title="X-Ray Diagnostic Lens (Metrics, Action Verbs, Buzzwords & Encyclopedia Skills)"
        >
          <ScanSearchIcon />
        </button>
        <button
          tabIndex={0}
          type="button"
          onClick={onToggleFocus}
          aria-label={focusMode ? 'Exit focus mode' : 'Enter focus mode'}
          aria-pressed={focusMode}
        >
          <FocusIcon />
        </button>
      </div>
      {!readOnly && (
        <>
          <div className="resume-canvas-toolbar__group" aria-label="Studio panels">
            <button
              tabIndex={0}
              type="button"
              onClick={() => onOpenInspector('design')}
              aria-label="Open design controls"
              aria-pressed={inspectorOpen && inspectorTab === 'design'}
            >
              <PanelRightOpenIcon />
            </button>
            <button
              tabIndex={0}
              type="button"
              onClick={onOpenSearch}
              aria-label="Find résumé text"
              aria-pressed={inspectorOpen && inspectorTab === 'review'}
            >
              <SearchIcon />
            </button>
            <button
              tabIndex={0}
              type="button"
              onClick={onOpenCommandPalette}
              aria-label="Open command palette"
              title="Command palette (Cmd/Ctrl+K)"
            >
              <CommandIcon />
            </button>
          </div>

          <div
            className={`resume-canvas-toolbar__save resume-canvas-toolbar__save--${saveState}`}
            role="status"
          >
            {saveState === 'saving' ? <Loader2Icon className="animate-spin" /> : <CheckIcon />}
            <span>{statusCopy(saveState)}</span>
            {onSave && (
              <button
                tabIndex={0}
                type="button"
                onClick={onSave}
                disabled={saveState === 'clean' || saveState === 'saved' || saveState === 'saving'}
              >
                <SaveIcon />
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
      {/* Swatches match the semantic marks on the page. */}
      <span className="inline-flex items-center gap-1.5">
        <span className="h-2.5 w-2.5 rounded-sm bg-[color-mix(in_srgb,var(--good)_22%,transparent)] ring-1 ring-[color-mix(in_srgb,var(--good)_55%,transparent)]" />
        Quantified metrics
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="h-2.5 w-2.5 rounded-sm bg-[color-mix(in_srgb,var(--warn)_22%,transparent)] ring-1 ring-[color-mix(in_srgb,var(--warn)_55%,transparent)]" />
        Weak verbs
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="h-2.5 w-2.5 rounded-sm bg-[color-mix(in_srgb,var(--bad)_22%,transparent)] ring-1 ring-[color-mix(in_srgb,var(--bad)_55%,transparent)]" />
        Buzzwords
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="h-2.5 w-2.5 rounded-sm bg-[color-mix(in_srgb,var(--accent)_22%,transparent)] ring-1 ring-[color-mix(in_srgb,var(--accent)_55%,transparent)]" />
        Skills — hover to inspect
      </span>
    </div>
  );
}
