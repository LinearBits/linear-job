import { RESUME_SECTION_IDS, type ResumeMapping, type ResumeSectionId } from '../data/resumesApi';

export type ResumeFieldPath = readonly (string | number)[];

export type ResumeEditTarget =
  | { kind: 'header' }
  | { kind: 'section'; section: ResumeSectionId }
  | {
      kind: 'item';
      section: Exclude<ResumeSectionId, 'summary'>;
      index: number;
    }
  | {
      kind: 'bullet';
      section: 'experience' | 'projects';
      index: number;
      bulletIndex: number;
    };

export interface ResumeEditSelection {
  target: ResumeEditTarget;
  fieldPath?: ResumeFieldPath;
  label: string;
}

export type ResumeTargetBoundary = 'top' | 'bottom';
export type ResumeDropPosition = 'before' | 'after';

export type IndexedResumeEditTarget = Extract<ResumeEditTarget, { kind: 'item' | 'bullet' }>;

/** What an editable résumé template needs from its editor (selection, commits, drag). */
export interface ResumeTemplateEditor {
  selection?: ResumeEditSelection | null;
  onSelect: (selection: ResumeEditSelection) => void;
  onCommit: (path: ResumeFieldPath, value: string) => void;
  /** Several field writes as one edit (e.g. renaming a shared skill category). */
  onCommitMany?: (edits: readonly { path: ResumeFieldPath; value: string }[]) => void;
  isLocked?: (target: ResumeEditTarget) => boolean;
  onDragStart?: (target: ResumeEditTarget) => void;
  onDrop?: (target: ResumeEditTarget, position: 'before' | 'after') => void;
}

export const ITEM_SECTION_IDS = new Set<string>(
  RESUME_SECTION_IDS.filter((section) => section !== 'summary'),
);

export function resumeTargetKey(target: ResumeEditTarget): string {
  if (target.kind === 'header') return 'header';
  if (target.kind === 'section') return `section:${target.section}`;
  if (target.kind === 'item') return `item:${target.section}:${target.index}`;
  return `bullet:${target.section}:${target.index}:${target.bulletIndex}`;
}

export function resolveSectionOrder(order: ResumeSectionId[] | undefined): ResumeSectionId[] {
  const supported = new Set<ResumeSectionId>(RESUME_SECTION_IDS);
  const seen = new Set<ResumeSectionId>();
  const resolved: ResumeSectionId[] = [];
  for (const id of order ?? []) {
    if (!supported.has(id) || seen.has(id)) continue;
    seen.add(id);
    resolved.push(id);
  }
  for (const id of RESUME_SECTION_IDS) {
    if (!seen.has(id)) resolved.push(id);
  }
  return resolved;
}

export function isResumeSectionPopulated(
  mapping: ResumeMapping,
  section: ResumeSectionId,
): boolean {
  if (section === 'summary') return Boolean(mapping.summary?.trim());
  return (mapping[section]?.length ?? 0) > 0;
}

export function isResumeSectionHidden(mapping: ResumeMapping, section: ResumeSectionId): boolean {
  return mapping.presentation?.hiddenSections?.includes(section) ?? false;
}

export function isResumeSectionVisible(mapping: ResumeMapping, section: ResumeSectionId): boolean {
  return isResumeSectionPopulated(mapping, section) && !isResumeSectionHidden(mapping, section);
}

export function sectionLength(
  mapping: ResumeMapping,
  section: Exclude<ResumeSectionId, 'summary'>,
): number {
  if (section === 'certifications') return mapping.certifications?.length ?? 0;
  return mapping[section]?.length ?? 0;
}

export function isResumeTargetPresent(mapping: ResumeMapping, target: ResumeEditTarget): boolean {
  if (target.kind === 'header' || target.kind === 'section') return true;
  if (target.kind === 'item') {
    return target.index >= 0 && target.index < sectionLength(mapping, target.section);
  }
  const entry = mapping[target.section]?.[target.index];
  return Boolean(
    entry &&
    target.index >= 0 &&
    target.bulletIndex >= 0 &&
    target.bulletIndex < (entry.bullets?.length ?? 0),
  );
}

export function sectionLabel(section: ResumeSectionId): string {
  if (section === 'certifications') return 'Certification';
  return section.charAt(0).toUpperCase() + section.slice(1);
}

export function parseIndexedResumeTargetKey(key: string): IndexedResumeEditTarget | undefined {
  const item = /^item:([^:]+):(\d+)$/.exec(key);
  if (item && ITEM_SECTION_IDS.has(item[1]!)) {
    return {
      kind: 'item',
      section: item[1] as Exclude<ResumeSectionId, 'summary'>,
      index: Number(item[2]),
    };
  }
  const bullet = /^bullet:(experience|projects):(\d+):(\d+)$/.exec(key);
  if (!bullet) return undefined;
  return {
    kind: 'bullet',
    section: bullet[1] as 'experience' | 'projects',
    index: Number(bullet[2]),
    bulletIndex: Number(bullet[3]),
  };
}

export function parseResumeTargetKey(key: string): ResumeEditTarget | undefined {
  if (key === 'header') return { kind: 'header' };
  const section = /^section:([^:]+)$/.exec(key);
  if (section && RESUME_SECTION_IDS.includes(section[1] as ResumeSectionId)) {
    return { kind: 'section', section: section[1] as ResumeSectionId };
  }
  return parseIndexedResumeTargetKey(key);
}

export function isResumeTargetDirectlyLocked(
  mapping: ResumeMapping,
  target: ResumeEditTarget,
): boolean {
  return mapping.presentation?.lockedTargets?.includes(resumeTargetKey(target)) ?? false;
}

export function isResumeTargetLocked(mapping: ResumeMapping, target: ResumeEditTarget): boolean {
  if (isResumeTargetDirectlyLocked(mapping, target)) return true;
  if (target.kind === 'item') {
    return isResumeTargetDirectlyLocked(mapping, {
      kind: 'section',
      section: target.section,
    });
  }
  if (target.kind === 'bullet') {
    return (
      isResumeTargetDirectlyLocked(mapping, {
        kind: 'section',
        section: target.section,
      }) ||
      isResumeTargetDirectlyLocked(mapping, {
        kind: 'item',
        section: target.section,
        index: target.index,
      })
    );
  }
  return false;
}

export function setResumeTargetLocked(
  mapping: ResumeMapping,
  target: ResumeEditTarget,
  locked: boolean,
): ResumeMapping {
  const key = resumeTargetKey(target);
  const current = mapping.presentation?.lockedTargets ?? [];
  const isLocked = current.includes(key);
  if (locked && !isResumeTargetPresent(mapping, target)) return mapping;
  if (isLocked === locked) return mapping;
  const lockedTargets = locked
    ? [...current, key]
    : current.filter((candidate) => candidate !== key);
  return {
    ...mapping,
    presentation: {
      ...mapping.presentation,
      lockedTargets: lockedTargets.length > 0 ? lockedTargets : undefined,
    },
  };
}

export function hasLockedResumeDescendant(
  mapping: ResumeMapping,
  target: ResumeEditTarget,
): boolean {
  if (target.kind === 'header' || target.kind === 'bullet') return false;
  return (mapping.presentation?.lockedTargets ?? []).some((key) => {
    const lockedTarget = parseResumeTargetKey(key);
    if (!lockedTarget || !isResumeTargetPresent(mapping, lockedTarget)) return false;
    if (target.kind === 'section') {
      return (
        lockedTarget.kind !== 'header' &&
        lockedTarget.kind !== 'section' &&
        lockedTarget.section === target.section
      );
    }
    return (
      lockedTarget.kind === 'bullet' &&
      lockedTarget.section === target.section &&
      lockedTarget.index === target.index
    );
  });
}

export function remapIndexedResumeLocks(
  source: ResumeMapping,
  result: ResumeMapping,
  remap: (target: IndexedResumeEditTarget) => IndexedResumeEditTarget | null,
): ResumeMapping {
  const current = source.presentation?.lockedTargets;
  if (!current?.length) return result;
  let changed = false;
  const lockedTargets = current.flatMap((key) => {
    const target = parseIndexedResumeTargetKey(key);
    if (!target) return [key];
    const nextTarget = remap(target);
    if (!nextTarget) {
      changed = true;
      return [];
    }
    const nextKey = resumeTargetKey(nextTarget);
    if (nextKey !== key) changed = true;
    return [nextKey];
  });
  if (!changed) return result;
  return {
    ...result,
    presentation: {
      ...result.presentation,
      lockedTargets: lockedTargets.length > 0 ? lockedTargets : undefined,
    },
  };
}

export function indexAfterMove(
  index: number,
  sourceIndex: number,
  destinationIndex: number,
): number {
  if (index === sourceIndex) return destinationIndex;
  if (sourceIndex < destinationIndex && index > sourceIndex && index <= destinationIndex) {
    return index - 1;
  }
  if (sourceIndex > destinationIndex && index >= destinationIndex && index < sourceIndex) {
    return index + 1;
  }
  return index;
}

export function indexAfterRemoval(index: number, removedIndex: number): number | null {
  if (index === removedIndex) return null;
  return index > removedIndex ? index - 1 : index;
}

export function indexAfterInsertion(index: number, insertionIndex: number): number {
  return index >= insertionIndex ? index + 1 : index;
}

export function remapSectionItemLocks(
  source: ResumeMapping,
  result: ResumeMapping,
  section: Exclude<ResumeSectionId, 'summary'>,
  remapIndex: (index: number) => number | null,
): ResumeMapping {
  return remapIndexedResumeLocks(source, result, (target) => {
    if (target.section !== section) return target;
    const nextIndex = remapIndex(target.index);
    if (nextIndex === null) return null;
    return { ...target, index: nextIndex };
  });
}

export function remapBulletLocks(
  source: ResumeMapping,
  result: ResumeMapping,
  section: 'experience' | 'projects',
  index: number,
  remapIndex: (bulletIndex: number) => number | null,
): ResumeMapping {
  return remapIndexedResumeLocks(source, result, (target) => {
    if (target.kind !== 'bullet' || target.section !== section || target.index !== index) {
      return target;
    }
    const nextIndex = remapIndex(target.bulletIndex);
    if (nextIndex === null) return null;
    return { ...target, bulletIndex: nextIndex };
  });
}

export function moveInArray<T>(items: T[], index: number, direction: -1 | 1): T[] {
  const destination = index + direction;
  if (index < 0 || index >= items.length || destination < 0 || destination >= items.length) {
    return items;
  }
  const next = [...items];
  [next[index], next[destination]] = [next[destination]!, next[index]!];
  return next;
}

export function removeAt<T>(items: T[], index: number): T[] {
  if (index < 0 || index >= items.length) return items;
  return items.filter((_, itemIndex) => itemIndex !== index);
}

export function insertAfter<T>(items: T[], index: number, item: T): T[] {
  if (index < 0 || index >= items.length) return items;
  const next = [...items];
  next.splice(index + 1, 0, item);
  return next;
}

export function moveToBoundaryInArray<T>(
  items: T[],
  index: number,
  boundary: ResumeTargetBoundary,
): T[] {
  if (index < 0 || index >= items.length) return items;
  const destination = boundary === 'top' ? 0 : items.length - 1;
  if (index === destination) return items;
  const next = [...items];
  const [item] = next.splice(index, 1);
  next.splice(destination, 0, item!);
  return next;
}

export function reorderDestinationIndex(
  sourceIndex: number,
  targetIndex: number,
  position: ResumeDropPosition,
): number {
  const adjustedTarget = sourceIndex < targetIndex ? targetIndex - 1 : targetIndex;
  return adjustedTarget + (position === 'after' ? 1 : 0);
}

export function reorderInArray<T>(
  items: T[],
  sourceIndex: number,
  targetIndex: number,
  position: ResumeDropPosition,
): T[] {
  if (
    sourceIndex < 0 ||
    sourceIndex >= items.length ||
    targetIndex < 0 ||
    targetIndex >= items.length ||
    sourceIndex === targetIndex
  ) {
    return items;
  }
  const insertionIndex = reorderDestinationIndex(sourceIndex, targetIndex, position);
  if (insertionIndex === sourceIndex) return items;
  const next = [...items];
  const [item] = next.splice(sourceIndex, 1);
  next.splice(insertionIndex, 0, item!);
  return next;
}
