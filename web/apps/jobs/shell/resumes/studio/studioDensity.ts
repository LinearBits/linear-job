import { useDeferredValue, useMemo } from 'react';
import type { ResumeMapping, ResumePresentation } from '../data/resumesApi';
import {
  auditResumeWithEncyclopedia,
  computeSectionSpaceBudget,
} from '../encyclopedia/encyclopediaEngine';
import { useEncyclopediaCatalog } from '../encyclopedia/encyclopediaLoader';
import type { StudioDensityPreset } from './StudioStatusBar';

export function readStudioDensity(p: ResumePresentation | undefined): StudioDensityPreset {
  if (p?.lineHeight === 'compact' && p?.pageMargin === 'narrow') return 'tight';
  if (p?.lineHeight === 'relaxed' || p?.sectionSpacing === 'airy') return 'airy';
  return 'balanced';
}

export function applyStudioDensity(
  current: ResumePresentation | undefined,
  preset: StudioDensityPreset,
): ResumePresentation {
  const base = current ?? {};
  if (preset === 'tight') {
    return { ...base, lineHeight: 'compact', pageMargin: 'narrow', sectionSpacing: 'tight' };
  }
  if (preset === 'airy') {
    return { ...base, lineHeight: 'relaxed', pageMargin: 'wide', sectionSpacing: 'airy' };
  }
  return { ...base, lineHeight: 'comfortable', pageMargin: 'standard', sectionSpacing: 'standard' };
}

/** Deferred outline space-budget + Encyclopedia skill-audit counters for the studio shell. */
export function useStudioOutlineTelemetry(mapping: ResumeMapping) {
  const deferred = useDeferredValue(mapping);
  const { catalog } = useEncyclopediaCatalog(true);
  const spaceBudget = useMemo(() => computeSectionSpaceBudget(deferred), [deferred]);
  const encAudit = useMemo(
    () => auditResumeWithEncyclopedia(deferred, catalog),
    [catalog, deferred],
  );
  return { spaceBudget, encAudit, encCatalog: catalog };
}
