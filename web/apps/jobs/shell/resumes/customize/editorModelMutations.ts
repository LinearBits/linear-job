import type { ResumeMapping, ResumeSectionId } from '../data/resumesApi';
import {
  ITEM_SECTION_IDS,
  hasLockedResumeDescendant,
  indexAfterInsertion,
  indexAfterRemoval,
  insertAfter,
  isResumeSectionPopulated,
  isResumeTargetLocked,
  isResumeTargetPresent,
  remapBulletLocks,
  remapIndexedResumeLocks,
  remapSectionItemLocks,
  removeAt,
  sectionLength,
  type ResumeEditTarget,
  type ResumeFieldPath,
} from './editorModelTargets';

const UNSAFE_FIELD_SEGMENTS = new Set(['__proto__', 'prototype', 'constructor']);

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
