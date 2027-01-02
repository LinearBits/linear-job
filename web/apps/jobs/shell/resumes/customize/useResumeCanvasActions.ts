import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type {
  ResumeMapping,
  ResumePresentation,
  ResumeSectionId,
  ResumeTextAlignment,
} from '../data/resumesApi';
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
  setResumeTargetLocked,
  updateResumeField,
  type ResumeEditSelection,
  type ResumeEditTarget,
  type ResumeFieldPath,
} from './editorModel';
import {
  HISTORY_LIMIT,
  canAddBullet,
  sectionForTarget,
  shiftedTarget,
} from './canvasCommandHelpers';
import type { SelectionToolsProps } from './ResumeCanvasToolbar';

interface UseResumeCanvasActionsArgs {
  mapping: ResumeMapping;
  readOnly: boolean;
  resetKey: string;
  onChange: (mapping: ResumeMapping) => void;
  rootRef: RefObject<HTMLDivElement | null>;
}

export function useResumeCanvasActions({
  mapping,
  readOnly,
  resetKey,
  onChange,
  rootRef,
}: UseResumeCanvasActionsArgs) {
  const [selection, setSelection] = useState<ResumeEditSelection | null>(null);
  const [past, setPast] = useState<ResumeMapping[]>([]);
  const [future, setFuture] = useState<ResumeMapping[]>([]);
  const [dragTarget, setDragTarget] = useState<ResumeEditTarget | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const dragTargetRef = useRef<ResumeEditTarget | null>(null);
  const focusAfterMoveRef = useRef<string | null>(null);
  const lastMappingRef = useRef(mapping);
  const internalChangeRef = useRef(false);

  useEffect(() => {
    setSelection(null);
    setPast([]);
    setFuture([]);
    setDragTarget(null);
    dragTargetRef.current = null;
    lastMappingRef.current = mapping;
    internalChangeRef.current = false;
  }, [resetKey]);

  useEffect(() => {
    if (internalChangeRef.current) {
      internalChangeRef.current = false;
      lastMappingRef.current = mapping;
      return;
    }
    const previous = lastMappingRef.current;
    if (previous !== mapping) {
      lastMappingRef.current = mapping;
      setPast((items) => [...items, previous].slice(-HISTORY_LIMIT));
      setFuture([]);
    }
  }, [mapping]);

  useEffect(() => {
    const targetKey = focusAfterMoveRef.current;
    if (!targetKey) return;
    focusAfterMoveRef.current = null;
    rootRef.current?.querySelector<HTMLElement>(`[data-resume-target="${targetKey}"]`)?.focus();
  }, [mapping, rootRef]);

  const apply = useCallback(
    (next: ResumeMapping) => {
      if (next === mapping || JSON.stringify(next) === JSON.stringify(mapping)) return;
      internalChangeRef.current = true;
      setPast((items) => [...items, mapping].slice(-HISTORY_LIMIT));
      setFuture([]);
      onChange(next);
    },
    [mapping, onChange],
  );

  const undo = useCallback(() => {
    const previous = past[past.length - 1];
    if (!previous) return;
    internalChangeRef.current = true;
    setPast((items) => items.slice(0, -1));
    setFuture((items) => [mapping, ...items].slice(0, HISTORY_LIMIT));
    setSelection(null);
    onChange(previous);
  }, [mapping, onChange, past]);

  const redo = useCallback(() => {
    const next = future[0];
    if (!next) return;
    internalChangeRef.current = true;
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

  const clearDragTarget = useCallback(() => {
    dragTargetRef.current = null;
    setDragTarget(null);
  }, []);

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

  const selectionToolsProps: SelectionToolsProps = {
    selection,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    canMoveUp,
    canMoveDown,
    selectedAlignment,
    selectedLocked,
    selectedDirectlyLocked,
    canRemoveSelected,
    onUndo: undo,
    onRedo: redo,
    onMove: move,
    onMoveToBoundary: moveToBoundary,
    onAlign: align,
    onDuplicate: duplicate,
    onAddBullet: addBullet,
    onToggleLock: toggleLock,
    onRemove: remove,
  };

  return {
    selection,
    setSelection,
    pastLength: past.length,
    futureLength: future.length,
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
  };
}
