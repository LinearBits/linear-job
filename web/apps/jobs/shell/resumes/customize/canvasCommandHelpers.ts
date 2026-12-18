import type { KeyboardEvent } from 'react';
import type { ResumeSectionId } from '../data/resumesApi';
import type { ResumeEditSelection, ResumeEditTarget } from './editorModel';
import type {
  ResumeFindMatch as InspectorFindMatch,
  ResumeInspectorTab,
  ResumeReviewSummary,
} from './ResumeCanvasInspector';
import type {
  ResumeEditorInsights,
  ResumeFindMatch as InsightFindMatch,
} from './resumeEditorInsights';

export type ResumeCanvasSaveState = 'clean' | 'dirty' | 'saving' | 'saved' | 'error';

export interface ResumeCanvasCommand {
  id: string;
  label: string;
  shortcut: string;
  enabled: boolean;
  run: () => void;
}

export const HISTORY_LIMIT = 40;
export const ZOOM_MIN = 0.55;
export const ZOOM_MAX = 1.35;
export const ZOOM_STEP = 0.1;

/** The studio fits the page to a phone column, so it may go smaller than a manual zoom. */
export const STUDIO_FIT_MIN = 0.3;

export function clampZoom(value: number, min = ZOOM_MIN): number {
  return Math.min(ZOOM_MAX, Math.max(min, Math.round(value * 100) / 100));
}

export function sectionForTarget(
  target: ResumeEditTarget | undefined,
): ResumeSectionId | undefined {
  return target && target.kind !== 'header' ? target.section : undefined;
}

export function canAddBullet(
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

export function shiftedTarget(target: ResumeEditTarget, direction: -1 | 1): ResumeEditTarget {
  if (target.kind === 'item') return { ...target, index: target.index + direction };
  if (target.kind === 'bullet') {
    return { ...target, bulletIndex: target.bulletIndex + direction };
  }
  return target;
}

export function statusCopy(state: ResumeCanvasSaveState): string {
  if (state === 'dirty') return 'Unsaved changes';
  if (state === 'saving') return 'Saving…';
  if (state === 'saved') return 'Saved';
  if (state === 'error') return 'Save failed';
  return 'Up to date';
}

// One row per field, not per occurrence — repeated hits in the same field
// would otherwise render as identical rows pointing at the same target.
export function buildInspectorMatches(matches: readonly InsightFindMatch[]): InspectorFindMatch[] {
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
}

export function buildReviewSummary(insights: ResumeEditorInsights): ResumeReviewSummary {
  return {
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
  };
}

export interface BuildCanvasCommandsArgs {
  pastLength: number;
  futureLength: number;
  selection: ResumeEditSelection | null;
  selectedLocked: boolean;
  selectedDirectlyLocked: boolean;
  selectedSection: ResumeSectionId | undefined;
  showGuides: boolean;
  xrayMode: boolean;
  focusMode: boolean;
  undo: () => void;
  redo: () => void;
  duplicate: () => void;
  addBullet: () => void;
  moveToBoundary: (boundary: 'top' | 'bottom') => void;
  toggleLock: () => void;
  hideSelectedSection: () => void;
  openInspector: (tab: ResumeInspectorTab) => void;
  openSearch: () => void;
  onFitWidth: () => void;
  onToggleGuides: () => void;
  onToggleXray: () => void;
  onToggleFocus: () => void;
  resetDesign: () => void;
}

export function buildCanvasCommands({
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
  onFitWidth,
  onToggleGuides,
  onToggleXray,
  onToggleFocus,
  resetDesign,
}: BuildCanvasCommandsArgs): ResumeCanvasCommand[] {
  return [
    {
      id: 'undo',
      label: 'Undo last change',
      shortcut: '⌘ Z',
      enabled: pastLength > 0,
      run: undo,
    },
    {
      id: 'redo',
      label: 'Redo last change',
      shortcut: '⇧ ⌘ Z',
      enabled: futureLength > 0,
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
      run: onFitWidth,
    },
    {
      id: 'guides',
      label: showGuides ? 'Hide page guides' : 'Show page guides',
      shortcut: 'G',
      enabled: true,
      run: onToggleGuides,
    },
    {
      id: 'xray',
      label: xrayMode ? 'Hide X-Ray lens' : 'Show X-Ray lens',
      shortcut: 'X',
      enabled: true,
      run: onToggleXray,
    },
    {
      id: 'focus',
      label: focusMode ? 'Exit focus mode' : 'Enter focus mode',
      shortcut: '⇧ F',
      enabled: true,
      run: onToggleFocus,
    },
    {
      id: 'reset-design',
      label: 'Reset visual design',
      shortcut: '',
      enabled: true,
      run: resetDesign,
    },
  ];
}

export interface CanvasKeyDownArgs {
  readOnly: boolean;
  studio: boolean;
  zoom: number;
  canRemoveSelected: boolean;
  commandPaletteOpen: boolean;
  focusMode: boolean;
  openCommandPalette: () => void;
  closeCommandPalette: () => void;
  openSearch: () => void;
  setManualZoom: (value: number) => void;
  toggleFocusMode: () => void;
  exitFocusMode: () => void;
  openInspector: (tab: ResumeInspectorTab) => void;
  fitToWidth: () => void;
  toggleGuides: () => void;
  undo: () => void;
  redo: () => void;
  duplicate: () => void;
  addBullet: () => void;
  toggleLock: () => void;
  hideSelectedSection: () => void;
  moveToBoundary: (boundary: 'top' | 'bottom') => void;
  move: (direction: -1 | 1) => void;
  remove: () => void;
  clearSelection: () => void;
}

export function handleCanvasKeyDown(
  event: KeyboardEvent<HTMLDivElement>,
  args: CanvasKeyDownArgs,
): void {
  const element = event.target as HTMLElement;
  const mod = event.metaKey || event.ctrlKey;
  const key = event.key.toLowerCase();

  if (!args.readOnly && !args.studio && mod && key === 'k') {
    event.preventDefault();
    args.openCommandPalette();
    return;
  }
  if (!args.readOnly && mod && key === 'f') {
    event.preventDefault();
    args.openSearch();
    return;
  }
  if (mod && key === '0') {
    event.preventDefault();
    args.setManualZoom(1);
    return;
  }
  if (mod && (key === '=' || key === '+')) {
    event.preventDefault();
    args.setManualZoom(args.zoom + ZOOM_STEP);
    return;
  }
  if (mod && key === '-') {
    event.preventDefault();
    args.setManualZoom(args.zoom - ZOOM_STEP);
    return;
  }
  if (
    element.isContentEditable ||
    ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(element.tagName)
  ) {
    return;
  }
  if (!args.readOnly && !mod && !event.altKey && event.shiftKey && key === 'f') {
    event.preventDefault();
    args.toggleFocusMode();
    return;
  }
  if (!args.readOnly && !mod && !event.altKey && !event.shiftKey) {
    if (key === 'd') {
      event.preventDefault();
      args.openInspector('design');
      return;
    }
    if (key === 's') {
      event.preventDefault();
      args.openInspector('sections');
      return;
    }
    if (key === 'r') {
      event.preventDefault();
      args.openInspector('review');
      return;
    }
    if (key === 'f') {
      event.preventDefault();
      args.fitToWidth();
      return;
    }
    if (key === 'g') {
      event.preventDefault();
      args.toggleGuides();
      return;
    }
  }
  if (!args.readOnly && mod && key === 'z') {
    event.preventDefault();
    if (event.shiftKey) args.redo();
    else args.undo();
    return;
  }
  if (!args.readOnly && mod && key === 'd') {
    event.preventDefault();
    args.duplicate();
    return;
  }
  if (!args.readOnly && mod && event.key === 'Enter') {
    event.preventDefault();
    args.addBullet();
    return;
  }
  if (!args.readOnly && mod && event.shiftKey && key === 'l') {
    event.preventDefault();
    args.toggleLock();
    return;
  }
  if (!args.readOnly && mod && event.shiftKey && key === 'h') {
    event.preventDefault();
    args.hideSelectedSection();
    return;
  }
  if (!args.readOnly && event.altKey && event.key === 'Home') {
    event.preventDefault();
    args.moveToBoundary('top');
    return;
  }
  if (!args.readOnly && event.altKey && event.key === 'End') {
    event.preventDefault();
    args.moveToBoundary('bottom');
    return;
  }
  if (!args.readOnly && event.altKey && event.key === 'ArrowUp') {
    event.preventDefault();
    args.move(-1);
    return;
  }
  if (!args.readOnly && event.altKey && event.key === 'ArrowDown') {
    event.preventDefault();
    args.move(1);
    return;
  }
  if (
    !args.readOnly &&
    (event.key === 'Delete' || event.key === 'Backspace') &&
    args.canRemoveSelected
  ) {
    event.preventDefault();
    args.remove();
    return;
  }
  if (event.key === 'Escape') {
    if (args.commandPaletteOpen) args.closeCommandPalette();
    else if (args.focusMode) args.exitFocusMode();
    else args.clearSelection();
  }
}
