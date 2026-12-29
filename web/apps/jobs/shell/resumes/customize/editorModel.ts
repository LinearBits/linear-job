import type { ResumeMapping, ResumeSectionId, ResumeTextAlignment } from '../data/resumesApi';
import {
  isResumeTargetLocked,
  isResumeTargetPresent,
  type ResumeEditTarget,
} from './editorModelTargets';

export {
  isResumeSectionHidden,
  isResumeSectionPopulated,
  isResumeTargetDirectlyLocked,
  isResumeTargetLocked,
  resolveSectionOrder,
  resumeTargetKey,
  sectionLabel,
  setResumeTargetLocked,
  type ResumeDropPosition,
  type ResumeEditSelection,
  type ResumeEditTarget,
  type ResumeFieldPath,
  type ResumeTargetBoundary,
  type ResumeTemplateEditor,
} from './editorModelTargets';
export {
  canMoveResumeTarget,
  canReorderResumeTargets,
  moveResumeTarget,
  moveResumeTargetToBoundary,
  reorderResumeTargets,
} from './editorModelReorder';
export {
  addResumeBullet,
  appendResumeSectionContent,
  canRemoveResumeTarget,
  duplicateResumeTarget,
  removeResumeTarget,
  updateResumeField,
} from './editorModelMutations';

const VISUAL_PRESENTATION_KEYS = [
  'accentColor',
  'textColor',
  'headerAlignment',
  'sectionAlignments',
  'sectionBulletStyles',
  'fontFamily',
  'fontScale',
  'lineHeight',
  'pageMargin',
  'sectionSpacing',
  'headingStyle',
] as const;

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
