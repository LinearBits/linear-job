import type { ResumeMapping, ResumeSectionId } from '../data/resumesApi';
import {
  indexAfterMove,
  isResumeSectionVisible,
  isResumeTargetLocked,
  isResumeTargetPresent,
  moveInArray,
  moveToBoundaryInArray,
  remapBulletLocks,
  remapIndexedResumeLocks,
  remapSectionItemLocks,
  removeAt,
  reorderDestinationIndex,
  reorderInArray,
  resolveSectionOrder,
  resumeTargetKey,
  sectionLength,
  type ResumeDropPosition,
  type ResumeEditTarget,
  type ResumeTargetBoundary,
} from './editorModelTargets';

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
