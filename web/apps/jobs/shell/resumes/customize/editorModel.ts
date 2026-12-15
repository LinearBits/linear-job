import {
  RESUME_SECTION_IDS,
  type ResumeMapping,
  type ResumeSectionId,
  type ResumeTextAlignment,
} from '../data/resumesApi';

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

type IndexedResumeEditTarget = Extract<ResumeEditTarget, { kind: 'item' | 'bullet' }>;

const ITEM_SECTION_IDS = new Set<string>(
  RESUME_SECTION_IDS.filter((section) => section !== 'summary'),
);
const UNSAFE_FIELD_SEGMENTS = new Set(['__proto__', 'prototype', 'constructor']);
const VISUAL_PRESENTATION_KEYS = [
  'accentColor',
  'textColor',
  'headerAlignment',
  'sectionAlignments',
  'fontFamily',
  'fontScale',
  'lineHeight',
  'pageMargin',
  'sectionSpacing',
  'headingStyle',
] as const;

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

function isResumeSectionVisible(mapping: ResumeMapping, section: ResumeSectionId): boolean {
  return isResumeSectionPopulated(mapping, section) && !isResumeSectionHidden(mapping, section);
}

function moveVisibleSection(
  mapping: ResumeMapping,
  section: ResumeSectionId,
  direction: -1 | 1,
): ResumeSectionId[] | null {
  const order = resolveSectionOrder(mapping.presentation?.sectionOrder);
  const visible = order.filter((id) => isResumeSectionVisible(mapping, id));
  const visibleIndex = visible.indexOf(section);
  const movedVisible = moveInArray(visible, visibleIndex, direction);
  if (movedVisible === visible) return null;
  const slots = order
    .map((id, index) => (isResumeSectionVisible(mapping, id) ? index : -1))
    .filter((index) => index >= 0);
  const nextOrder = [...order];
  slots.forEach((slot, index) => {
    nextOrder[slot] = movedVisible[index]!;
  });
  return nextOrder;
}

export function updateResumeField(
  mapping: ResumeMapping,
  path: ResumeFieldPath,
  value: string,
): ResumeMapping {
  if (
    path.length === 0 ||
    path.length > 16 ||
    path.some(
      (segment) =>
        (typeof segment === 'string' && (!segment || UNSAFE_FIELD_SEGMENTS.has(segment))) ||
        (typeof segment === 'number' && (!Number.isSafeInteger(segment) || segment < 0)),
    )
  ) {
    return mapping;
  }
  const rootSegment = path[0];
  let target: ResumeEditTarget | undefined;
  if (rootSegment === 'contact') {
    target = { kind: 'header' };
  } else if (rootSegment === 'summary') {
    target = { kind: 'section', section: 'summary' };
  } else if (typeof rootSegment === 'string' && ITEM_SECTION_IDS.has(rootSegment)) {
    const section = rootSegment as Exclude<ResumeSectionId, 'summary'>;
    const index = path[1];
    if (typeof index === 'number') {
      const bulletIndex = path[3];
      target =
        (section === 'experience' || section === 'projects') &&
        path[2] === 'bullets' &&
        typeof bulletIndex === 'number'
          ? { kind: 'bullet', section, index, bulletIndex }
          : { kind: 'item', section, index };
    } else {
      target = { kind: 'section', section };
    }
  }
  if (target && isResumeTargetLocked(mapping, target)) return mapping;

  const root = { ...mapping } as unknown as Record<string | number, unknown>;
  let source: unknown = mapping;
  let cursor: Record<string | number, unknown> = root;

  for (let index = 0; index < path.length; index += 1) {
    const segment = path[index]!;
    const isLast = index === path.length - 1;
    if (typeof segment === 'number') {
      if (Array.isArray(source)) {
        // The final segment may append at exactly `length` (the template renders a
        // placeholder row past the end); deeper segments must address an existing item.
        if (segment > source.length || (!isLast && segment >= source.length)) return mapping;
      } else if (source === null || source === undefined) {
        if (segment !== 0) return mapping;
      } else {
        return mapping;
      }
    } else if (Array.isArray(source)) {
      return mapping;
    }
    if (index === path.length - 1) {
      const sourceRecord = source as Record<string | number, unknown> | undefined;
      if (sourceRecord?.[segment] === value) return mapping;
      cursor[segment] = value;
      return root as unknown as ResumeMapping;
    }
    if (source !== null && source !== undefined && typeof source !== 'object') {
      return mapping;
    }
    const sourceRecord = source as Record<string | number, unknown> | undefined;
    const sourceChild = sourceRecord?.[segment];
    const nextSegment = path[index + 1];
    const cloned = Array.isArray(sourceChild)
      ? [...sourceChild]
      : sourceChild !== null && typeof sourceChild === 'object'
        ? { ...(sourceChild as Record<string | number, unknown>) }
        : typeof sourceChild === 'string' &&
            path[0] === 'certifications' &&
            typeof segment === 'number'
          ? { name: sourceChild }
          : sourceChild !== null && sourceChild !== undefined
            ? undefined
            : typeof nextSegment === 'number'
              ? []
              : {};
    if (!cloned) return mapping;
    cursor[segment] = cloned;
    cursor = cloned as Record<string | number, unknown>;
    source = sourceChild;
  }
  return mapping;
}

function parseIndexedResumeTargetKey(key: string): IndexedResumeEditTarget | undefined {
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

function parseResumeTargetKey(key: string): ResumeEditTarget | undefined {
  if (key === 'header') return { kind: 'header' };
  const section = /^section:([^:]+)$/.exec(key);
  if (section && RESUME_SECTION_IDS.includes(section[1] as ResumeSectionId)) {
    return { kind: 'section', section: section[1] as ResumeSectionId };
  }
  return parseIndexedResumeTargetKey(key);
}

function hasLockedResumeDescendant(mapping: ResumeMapping, target: ResumeEditTarget): boolean {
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

function remapIndexedResumeLocks(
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

function indexAfterMove(index: number, sourceIndex: number, destinationIndex: number): number {
  if (index === sourceIndex) return destinationIndex;
  if (sourceIndex < destinationIndex && index > sourceIndex && index <= destinationIndex) {
    return index - 1;
  }
  if (sourceIndex > destinationIndex && index >= destinationIndex && index < sourceIndex) {
    return index + 1;
  }
  return index;
}

function indexAfterRemoval(index: number, removedIndex: number): number | null {
  if (index === removedIndex) return null;
  return index > removedIndex ? index - 1 : index;
}

function indexAfterInsertion(index: number, insertionIndex: number): number {
  return index >= insertionIndex ? index + 1 : index;
}

function remapSectionItemLocks(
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

function remapBulletLocks(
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

function moveInArray<T>(items: T[], index: number, direction: -1 | 1): T[] {
  const destination = index + direction;
  if (index < 0 || index >= items.length || destination < 0 || destination >= items.length) {
    return items;
  }
  const next = [...items];
  [next[index], next[destination]] = [next[destination]!, next[index]!];
  return next;
}

function removeAt<T>(items: T[], index: number): T[] {
  if (index < 0 || index >= items.length) return items;
  return items.filter((_, itemIndex) => itemIndex !== index);
}

function insertAfter<T>(items: T[], index: number, item: T): T[] {
  if (index < 0 || index >= items.length) return items;
  const next = [...items];
  next.splice(index + 1, 0, item);
  return next;
}

function moveToBoundaryInArray<T>(items: T[], index: number, boundary: ResumeTargetBoundary): T[] {
  if (index < 0 || index >= items.length) return items;
  const destination = boundary === 'top' ? 0 : items.length - 1;
  if (index === destination) return items;
  const next = [...items];
  const [item] = next.splice(index, 1);
  next.splice(destination, 0, item!);
  return next;
}

function reorderInArray<T>(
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

function reorderDestinationIndex(
  sourceIndex: number,
  targetIndex: number,
  position: ResumeDropPosition,
): number {
  const adjustedTarget = sourceIndex < targetIndex ? targetIndex - 1 : targetIndex;
  return adjustedTarget + (position === 'after' ? 1 : 0);
}

function sectionLength(
  mapping: ResumeMapping,
  section: Exclude<ResumeSectionId, 'summary'>,
): number {
  if (section === 'certifications') return mapping.certifications?.length ?? 0;
  return mapping[section]?.length ?? 0;
}

function moveSectionItem(
  mapping: ResumeMapping,
  section: Exclude<ResumeSectionId, 'summary'>,
  index: number,
  direction: -1 | 1,
): ResumeMapping {
  if (section === 'skills') {
    return { ...mapping, skills: moveInArray(mapping.skills ?? [], index, direction) };
  }
  if (section === 'experience') {
    return {
      ...mapping,
      experience: moveInArray(mapping.experience ?? [], index, direction),
    };
  }
  if (section === 'projects') {
    return { ...mapping, projects: moveInArray(mapping.projects ?? [], index, direction) };
  }
  if (section === 'education') {
    return {
      ...mapping,
      education: moveInArray(mapping.education ?? [], index, direction),
    };
  }
  if (section === 'certifications') {
    return {
      ...mapping,
      certifications: moveInArray(mapping.certifications ?? [], index, direction),
    };
  }
  return {
    ...mapping,
    [section]: moveInArray(mapping[section] ?? [], index, direction),
  };
}

function removeSectionItem(
  mapping: ResumeMapping,
  section: Exclude<ResumeSectionId, 'summary'>,
  index: number,
): ResumeMapping {
  if (section === 'skills') {
    return { ...mapping, skills: removeAt(mapping.skills ?? [], index) };
  }
  if (section === 'experience') {
    return { ...mapping, experience: removeAt(mapping.experience ?? [], index) };
  }
  if (section === 'projects') {
    return { ...mapping, projects: removeAt(mapping.projects ?? [], index) };
  }
  if (section === 'education') {
    return { ...mapping, education: removeAt(mapping.education ?? [], index) };
  }
  if (section === 'certifications') {
    return {
      ...mapping,
      certifications: removeAt(mapping.certifications ?? [], index),
    };
  }
  return { ...mapping, [section]: removeAt(mapping[section] ?? [], index) };
}

export function moveResumeTarget(
  mapping: ResumeMapping,
  target: ResumeEditTarget,
  direction: -1 | 1,
): ResumeMapping {
  if (target.kind === 'header' || isResumeTargetLocked(mapping, target)) return mapping;
  if (target.kind === 'section') {
    const nextOrder = moveVisibleSection(mapping, target.section, direction);
    if (!nextOrder) return mapping;
    return {
      ...mapping,
      presentation: { ...mapping.presentation, sectionOrder: nextOrder },
    };
  }
  if (target.kind === 'bullet') {
    const entries = mapping[target.section] ?? [];
    const entry = entries[target.index];
    if (!entry) return mapping;
    const currentBullets = entry.bullets ?? [];
    const bullets = moveInArray(currentBullets, target.bulletIndex, direction);
    if (bullets === currentBullets) return mapping;
    const nextEntries = [...entries];
    nextEntries[target.index] = { ...entry, bullets };
    const next = { ...mapping, [target.section]: nextEntries };
    return remapBulletLocks(mapping, next, target.section, target.index, (index) =>
      indexAfterMove(index, target.bulletIndex, target.bulletIndex + direction),
    );
  }

  if (!canMoveResumeTarget(mapping, target, direction)) return mapping;
  const next = moveSectionItem(mapping, target.section, target.index, direction);
  return remapSectionItemLocks(mapping, next, target.section, (index) =>
    indexAfterMove(index, target.index, target.index + direction),
  );
}

export function removeResumeTarget(
  mapping: ResumeMapping,
  target: ResumeEditTarget,
): ResumeMapping {
  if (!canRemoveResumeTarget(mapping, target)) return mapping;
  if (target.kind === 'section') {
    const next =
      target.section === 'summary'
        ? { ...mapping, summary: '' }
        : { ...mapping, [target.section]: [] };
    return remapIndexedResumeLocks(mapping, next, (lockedTarget) =>
      lockedTarget.section === target.section ? null : lockedTarget,
    );
  }
  if (target.kind === 'bullet') {
    const entries = mapping[target.section] ?? [];
    const entry = entries[target.index];
    if (!entry) return mapping;
    const currentBullets = entry.bullets ?? [];
    const bullets = removeAt(currentBullets, target.bulletIndex);
    if (bullets === currentBullets) return mapping;
    const nextEntries = [...entries];
    nextEntries[target.index] = { ...entry, bullets };
    const next = { ...mapping, [target.section]: nextEntries };
    return remapBulletLocks(mapping, next, target.section, target.index, (index) =>
      indexAfterRemoval(index, target.bulletIndex),
    );
  }
  if (target.index < 0 || target.index >= sectionLength(mapping, target.section)) return mapping;
  const next = removeSectionItem(mapping, target.section, target.index);
  return remapSectionItemLocks(mapping, next, target.section, (index) =>
    indexAfterRemoval(index, target.index),
  );
}

export function canRemoveResumeTarget(
  mapping: ResumeMapping,
  target: ResumeEditTarget | undefined,
): target is Exclude<ResumeEditTarget, { kind: 'header' }> {
  if (
    !target ||
    target.kind === 'header' ||
    !isResumeTargetPresent(mapping, target) ||
    isResumeTargetLocked(mapping, target) ||
    hasLockedResumeDescendant(mapping, target)
  ) {
    return false;
  }
  return target.kind !== 'section' || isResumeSectionPopulated(mapping, target.section);
}

export function alignmentForTarget(
  mapping: ResumeMapping,
  target: ResumeEditTarget | undefined,
): ResumeTextAlignment | undefined {
  if (!target) return undefined;
  if (target.kind === 'header') return mapping.presentation?.headerAlignment;
  return mapping.presentation?.sectionAlignments?.[target.section];
}

export function alignResumeTarget(
  mapping: ResumeMapping,
  target: ResumeEditTarget,
  alignment: ResumeTextAlignment,
): ResumeMapping {
  if (
    !['left', 'center', 'right'].includes(alignment) ||
    !isResumeTargetPresent(mapping, target) ||
    isResumeTargetLocked(mapping, target) ||
    alignmentForTarget(mapping, target) === alignment
  ) {
    return mapping;
  }
  if (target.kind === 'header') {
    return {
      ...mapping,
      presentation: { ...mapping.presentation, headerAlignment: alignment },
    };
  }
  return {
    ...mapping,
    presentation: {
      ...mapping.presentation,
      sectionAlignments: {
        ...mapping.presentation?.sectionAlignments,
        [target.section]: alignment,
      },
    },
  };
}

export function canMoveResumeTarget(
  mapping: ResumeMapping,
  target: ResumeEditTarget | undefined,
  direction: -1 | 1,
): boolean {
  if (!target || target.kind === 'header') return false;
  if (isResumeTargetLocked(mapping, target)) return false;
  if (target.kind === 'section') {
    const order = resolveSectionOrder(mapping.presentation?.sectionOrder);
    const visible = order.filter((id) => isResumeSectionVisible(mapping, id));
    const index = visible.indexOf(target.section);
    return index >= 0 && index + direction >= 0 && index + direction < visible.length;
  }
  if (target.kind === 'bullet') {
    const entry = mapping[target.section]?.[target.index];
    const length = entry?.bullets?.length ?? 0;
    return Boolean(
      entry &&
      target.bulletIndex >= 0 &&
      target.bulletIndex < length &&
      target.bulletIndex + direction >= 0 &&
      target.bulletIndex + direction < length,
    );
  }
  const length = sectionLength(mapping, target.section);
  return (
    target.index >= 0 &&
    target.index < length &&
    target.index + direction >= 0 &&
    target.index + direction < length
  );
}

export function appendResumeSectionContent(
  mapping: ResumeMapping,
  section: ResumeSectionId,
): ResumeMapping {
  if (isResumeTargetLocked(mapping, { kind: 'section', section })) return mapping;
  if (section === 'summary') {
    const addition = 'Add a concise, impact-focused professional summary.';
    const summary = mapping.summary ?? '';
    return {
      ...mapping,
      summary: summary.trim() ? `${summary.trimEnd()}\n\n${addition}` : addition,
    };
  }
  if (section === 'skills') {
    return {
      ...mapping,
      skills: [...(mapping.skills ?? []), { name: 'New skill', category: '', tags: [], weight: 1 }],
    };
  }
  if (section === 'experience') {
    return {
      ...mapping,
      experience: [
        ...(mapping.experience ?? []),
        { company: 'Company', role: 'Role', start: '', end: '', bullets: [] },
      ],
    };
  }
  if (section === 'projects') {
    return {
      ...mapping,
      projects: [...(mapping.projects ?? []), { name: 'New project', tags: [], bullets: [] }],
    };
  }
  if (section === 'education') {
    return {
      ...mapping,
      education: [
        ...(mapping.education ?? []),
        { school: 'School', degree: 'Degree', start: '', end: '', details: '' },
      ],
    };
  }
  if (section === 'certifications') {
    return {
      ...mapping,
      certifications: [...(mapping.certifications ?? []), { name: 'New certification' }],
    };
  }
  const labels: Record<'awards' | 'publications' | 'languages', string> = {
    awards: 'New award',
    publications: 'New publication',
    languages: 'New language',
  };
  return { ...mapping, [section]: [...(mapping[section] ?? []), labels[section]] };
}

export function addResumeBullet(
  mapping: ResumeMapping,
  section: 'experience' | 'projects',
  index: number,
  text = 'New achievement',
): ResumeMapping {
  const target: ResumeEditTarget = { kind: 'item', section, index };
  if (isResumeTargetLocked(mapping, target)) return mapping;
  const entries = mapping[section] ?? [];
  const entry = entries[index];
  if (!entry || index < 0) return mapping;
  const nextEntries = [...entries];
  nextEntries[index] = {
    ...entry,
    bullets: [...(entry.bullets ?? []), { text, tags: [] }],
  };
  return { ...mapping, [section]: nextEntries };
}

export function duplicateResumeTarget(
  mapping: ResumeMapping,
  target: ResumeEditTarget,
): ResumeMapping {
  if (
    target.kind === 'header' ||
    target.kind === 'section' ||
    isResumeTargetLocked(mapping, target)
  ) {
    return mapping;
  }
  if (target.kind === 'bullet') {
    const entries = mapping[target.section] ?? [];
    const entry = entries[target.index];
    const bullet = entry?.bullets?.[target.bulletIndex];
    if (!entry || !bullet || target.index < 0 || target.bulletIndex < 0) return mapping;
    const bullets = insertAfter(entry.bullets, target.bulletIndex, {
      ...bullet,
      tags: [...(bullet.tags ?? [])],
    });
    if (bullets === entry.bullets) return mapping;
    const nextEntries = [...entries];
    nextEntries[target.index] = { ...entry, bullets };
    const next = { ...mapping, [target.section]: nextEntries };
    return remapBulletLocks(mapping, next, target.section, target.index, (index) =>
      indexAfterInsertion(index, target.bulletIndex + 1),
    );
  }

  const { section, index } = target;
  if (index < 0 || index >= sectionLength(mapping, section)) return mapping;
  let next: ResumeMapping;
  if (section === 'skills') {
    const item = mapping.skills[index]!;
    next = {
      ...mapping,
      skills: insertAfter(mapping.skills, index, {
        ...item,
        tags: [...(item.tags ?? [])],
      }),
    };
  } else if (section === 'experience') {
    const item = mapping.experience[index]!;
    next = {
      ...mapping,
      experience: insertAfter(mapping.experience, index, {
        ...item,
        bullets: (item.bullets ?? []).map((bullet) => ({
          ...bullet,
          tags: [...(bullet.tags ?? [])],
        })),
      }),
    };
  } else if (section === 'projects') {
    const item = mapping.projects[index]!;
    next = {
      ...mapping,
      projects: insertAfter(mapping.projects, index, {
        ...item,
        tags: [...(item.tags ?? [])],
        bullets: (item.bullets ?? []).map((bullet) => ({
          ...bullet,
          tags: [...(bullet.tags ?? [])],
        })),
      }),
    };
  } else if (section === 'education') {
    const item = mapping.education[index]!;
    next = {
      ...mapping,
      education: insertAfter(mapping.education, index, { ...item }),
    };
  } else if (section === 'certifications') {
    const item = mapping.certifications[index]!;
    next = {
      ...mapping,
      certifications: insertAfter(
        mapping.certifications,
        index,
        typeof item === 'string' ? item : { ...item },
      ),
    };
  } else {
    const items = mapping[section] ?? [];
    next = { ...mapping, [section]: insertAfter(items, index, items[index]!) };
  }
  return remapSectionItemLocks(mapping, next, section, (itemIndex) =>
    indexAfterInsertion(itemIndex, index + 1),
  );
}

function moveVisibleSectionToBoundary(
  mapping: ResumeMapping,
  section: ResumeSectionId,
  boundary: ResumeTargetBoundary,
): ResumeSectionId[] | null {
  const order = resolveSectionOrder(mapping.presentation?.sectionOrder);
  const visible = order.filter((id) => isResumeSectionVisible(mapping, id));
  const visibleIndex = visible.indexOf(section);
  const movedVisible = moveToBoundaryInArray(visible, visibleIndex, boundary);
  if (movedVisible === visible) return null;
  const slots = order
    .map((id, index) => (isResumeSectionVisible(mapping, id) ? index : -1))
    .filter((index) => index >= 0);
  const nextOrder = [...order];
  slots.forEach((slot, index) => {
    nextOrder[slot] = movedVisible[index]!;
  });
  return nextOrder;
}

function moveSectionItemToBoundary(
  mapping: ResumeMapping,
  section: Exclude<ResumeSectionId, 'summary'>,
  index: number,
  boundary: ResumeTargetBoundary,
): ResumeMapping {
  if (section === 'skills') {
    return { ...mapping, skills: moveToBoundaryInArray(mapping.skills, index, boundary) };
  }
  if (section === 'experience') {
    return {
      ...mapping,
      experience: moveToBoundaryInArray(mapping.experience, index, boundary),
    };
  }
  if (section === 'projects') {
    return { ...mapping, projects: moveToBoundaryInArray(mapping.projects, index, boundary) };
  }
  if (section === 'education') {
    return {
      ...mapping,
      education: moveToBoundaryInArray(mapping.education, index, boundary),
    };
  }
  if (section === 'certifications') {
    return {
      ...mapping,
      certifications: moveToBoundaryInArray(mapping.certifications, index, boundary),
    };
  }
  return {
    ...mapping,
    [section]: moveToBoundaryInArray(mapping[section] ?? [], index, boundary),
  };
}

export function moveResumeTargetToBoundary(
  mapping: ResumeMapping,
  target: ResumeEditTarget,
  boundary: ResumeTargetBoundary,
): ResumeMapping {
  if (target.kind === 'header' || isResumeTargetLocked(mapping, target)) return mapping;
  if (target.kind === 'section') {
    const sectionOrder = moveVisibleSectionToBoundary(mapping, target.section, boundary);
    if (!sectionOrder) return mapping;
    return {
      ...mapping,
      presentation: { ...mapping.presentation, sectionOrder },
    };
  }
  if (target.kind === 'bullet') {
    const entries = mapping[target.section] ?? [];
    const entry = entries[target.index];
    if (!entry || target.index < 0) return mapping;
    const currentBullets = entry.bullets ?? [];
    const bullets = moveToBoundaryInArray(currentBullets, target.bulletIndex, boundary);
    if (bullets === currentBullets) return mapping;
    const nextEntries = [...entries];
    nextEntries[target.index] = { ...entry, bullets };
    const next = { ...mapping, [target.section]: nextEntries };
    const destination = boundary === 'top' ? 0 : bullets.length - 1;
    return remapBulletLocks(mapping, next, target.section, target.index, (index) =>
      indexAfterMove(index, target.bulletIndex, destination),
    );
  }
  if (target.index < 0 || target.index >= sectionLength(mapping, target.section)) {
    return mapping;
  }
  const next = moveSectionItemToBoundary(mapping, target.section, target.index, boundary);
  if (next[target.section] === mapping[target.section]) return mapping;
  const destination = boundary === 'top' ? 0 : sectionLength(mapping, target.section) - 1;
  return remapSectionItemLocks(mapping, next, target.section, (index) =>
    indexAfterMove(index, target.index, destination),
  );
}

function isResumeTargetPresent(mapping: ResumeMapping, target: ResumeEditTarget): boolean {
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

export function canReorderResumeTargets(
  mapping: ResumeMapping,
  source: ResumeEditTarget | undefined,
  target: ResumeEditTarget | undefined,
): boolean {
  if (
    !source ||
    !target ||
    source.kind === 'header' ||
    target.kind === 'header' ||
    source.kind !== target.kind ||
    resumeTargetKey(source) === resumeTargetKey(target) ||
    !isResumeTargetPresent(mapping, source) ||
    !isResumeTargetPresent(mapping, target) ||
    isResumeTargetLocked(mapping, source) ||
    isResumeTargetLocked(mapping, target)
  ) {
    return false;
  }
  if (source.kind === 'section' && target.kind === 'section') {
    return (
      isResumeSectionVisible(mapping, source.section) &&
      isResumeSectionVisible(mapping, target.section)
    );
  }
  if (source.kind === 'item' && target.kind === 'item') {
    return source.section === target.section;
  }
  return source.kind === 'bullet' && target.kind === 'bullet' && source.section === target.section;
}

function reorderSectionItems(
  mapping: ResumeMapping,
  section: Exclude<ResumeSectionId, 'summary'>,
  sourceIndex: number,
  targetIndex: number,
  position: ResumeDropPosition,
): ResumeMapping {
  if (section === 'skills') {
    return {
      ...mapping,
      skills: reorderInArray(mapping.skills, sourceIndex, targetIndex, position),
    };
  }
  if (section === 'experience') {
    return {
      ...mapping,
      experience: reorderInArray(mapping.experience, sourceIndex, targetIndex, position),
    };
  }
  if (section === 'projects') {
    return {
      ...mapping,
      projects: reorderInArray(mapping.projects, sourceIndex, targetIndex, position),
    };
  }
  if (section === 'education') {
    return {
      ...mapping,
      education: reorderInArray(mapping.education, sourceIndex, targetIndex, position),
    };
  }
  if (section === 'certifications') {
    return {
      ...mapping,
      certifications: reorderInArray(mapping.certifications, sourceIndex, targetIndex, position),
    };
  }
  return {
    ...mapping,
    [section]: reorderInArray(mapping[section] ?? [], sourceIndex, targetIndex, position),
  };
}

export function reorderResumeTargets(
  mapping: ResumeMapping,
  source: ResumeEditTarget,
  target: ResumeEditTarget,
  position: ResumeDropPosition = 'before',
): ResumeMapping {
  if (!canReorderResumeTargets(mapping, source, target)) return mapping;
  if (source.kind === 'section' && target.kind === 'section') {
    const order = resolveSectionOrder(mapping.presentation?.sectionOrder);
    const sectionOrder = reorderInArray(
      order,
      order.indexOf(source.section),
      order.indexOf(target.section),
      position,
    );
    if (sectionOrder === order) return mapping;
    return {
      ...mapping,
      presentation: { ...mapping.presentation, sectionOrder },
    };
  }
  if (source.kind === 'item' && target.kind === 'item') {
    const next = reorderSectionItems(mapping, source.section, source.index, target.index, position);
    if (next[source.section] === mapping[source.section]) return mapping;
    const destination = reorderDestinationIndex(source.index, target.index, position);
    return remapSectionItemLocks(mapping, next, source.section, (index) =>
      indexAfterMove(index, source.index, destination),
    );
  }
  if (source.kind !== 'bullet' || target.kind !== 'bullet') return mapping;
  const entries = mapping[source.section];
  const sourceEntry = entries[source.index]!;
  const targetEntry = entries[target.index]!;
  if (source.index === target.index) {
    const bullets = reorderInArray(
      sourceEntry.bullets,
      source.bulletIndex,
      target.bulletIndex,
      position,
    );
    if (bullets === sourceEntry.bullets) return mapping;
    const nextEntries = [...entries];
    nextEntries[source.index] = { ...sourceEntry, bullets };
    const next = { ...mapping, [source.section]: nextEntries };
    const destination = reorderDestinationIndex(source.bulletIndex, target.bulletIndex, position);
    return remapBulletLocks(mapping, next, source.section, source.index, (index) =>
      indexAfterMove(index, source.bulletIndex, destination),
    );
  }

  const bullet = sourceEntry.bullets[source.bulletIndex]!;
  const sourceBullets = removeAt(sourceEntry.bullets, source.bulletIndex);
  const targetBullets = [...targetEntry.bullets];
  const insertionIndex = target.bulletIndex + (position === 'after' ? 1 : 0);
  targetBullets.splice(insertionIndex, 0, bullet);
  const nextEntries = [...entries];
  nextEntries[source.index] = { ...sourceEntry, bullets: sourceBullets };
  nextEntries[target.index] = { ...targetEntry, bullets: targetBullets };
  const next = { ...mapping, [source.section]: nextEntries };
  return remapIndexedResumeLocks(mapping, next, (lockedTarget) => {
    if (lockedTarget.kind !== 'bullet' || lockedTarget.section !== source.section) {
      return lockedTarget;
    }
    if (lockedTarget.index === source.index) {
      if (lockedTarget.bulletIndex === source.bulletIndex) {
        return {
          ...lockedTarget,
          index: target.index,
          bulletIndex: insertionIndex,
        };
      }
      return {
        ...lockedTarget,
        bulletIndex:
          lockedTarget.bulletIndex > source.bulletIndex
            ? lockedTarget.bulletIndex - 1
            : lockedTarget.bulletIndex,
      };
    }
    if (lockedTarget.index === target.index) {
      return {
        ...lockedTarget,
        bulletIndex:
          lockedTarget.bulletIndex >= insertionIndex
            ? lockedTarget.bulletIndex + 1
            : lockedTarget.bulletIndex,
      };
    }
    return lockedTarget;
  });
}

export function setResumeSectionHidden(
  mapping: ResumeMapping,
  section: ResumeSectionId,
  hidden: boolean,
): ResumeMapping {
  if (hidden && isResumeTargetLocked(mapping, { kind: 'section', section })) {
    return mapping;
  }
  const current = mapping.presentation?.hiddenSections ?? [];
  const isHidden = current.includes(section);
  if (isHidden === hidden) return mapping;
  const hiddenSections = hidden
    ? [...current, section]
    : current.filter((candidate) => candidate !== section);
  return {
    ...mapping,
    presentation: {
      ...mapping.presentation,
      hiddenSections: hiddenSections.length > 0 ? hiddenSections : undefined,
    },
  };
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

export function setResumeSectionTitle(
  mapping: ResumeMapping,
  section: ResumeSectionId,
  title: string,
): ResumeMapping {
  if (isResumeTargetLocked(mapping, { kind: 'section', section })) return mapping;
  const normalized = title.trim();
  if (!normalized) return resetResumeSectionTitle(mapping, section);
  if (mapping.presentation?.sectionTitles?.[section] === normalized) return mapping;
  return {
    ...mapping,
    presentation: {
      ...mapping.presentation,
      sectionTitles: {
        ...mapping.presentation?.sectionTitles,
        [section]: normalized,
      },
    },
  };
}

export function resetResumeSectionTitle(
  mapping: ResumeMapping,
  section: ResumeSectionId,
): ResumeMapping {
  if (
    isResumeTargetLocked(mapping, { kind: 'section', section }) ||
    mapping.presentation?.sectionTitles?.[section] === undefined
  ) {
    return mapping;
  }
  const sectionTitles = { ...mapping.presentation.sectionTitles };
  delete sectionTitles[section];
  return {
    ...mapping,
    presentation: {
      ...mapping.presentation,
      sectionTitles: Object.keys(sectionTitles).length > 0 ? sectionTitles : undefined,
    },
  };
}

export function resetResumeVisualDesign(mapping: ResumeMapping): ResumeMapping {
  const presentation = mapping.presentation;
  const hasVisualOverrides = Boolean(
    mapping.templateId !== undefined ||
    VISUAL_PRESENTATION_KEYS.some((key) => presentation?.[key] !== undefined),
  );
  if (!hasVisualOverrides) return mapping;

  const retainedPresentation = { ...presentation };
  for (const key of VISUAL_PRESENTATION_KEYS) delete retainedPresentation[key];
  const { templateId: _templateId, ...content } = mapping;
  return {
    ...content,
    presentation: Object.keys(retainedPresentation).length > 0 ? retainedPresentation : undefined,
  };
}

export function sectionLabel(section: ResumeSectionId): string {
  if (section === 'certifications') return 'Certification';
  return section.charAt(0).toUpperCase() + section.slice(1);
}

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
