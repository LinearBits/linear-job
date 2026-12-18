import { useCallback, useDeferredValue, useMemo, useState } from 'react';
import { coachResume } from './coach/resumeCoach';
import {
  RESUME_SECTION_IDS,
  type ResumeDesignRecommendation,
  type ResumeDiffChange,
  type ResumeMapping,
  type ResumeSectionId,
  type TokenSavingsStats,
} from './data/resumesApi';
import { outlineSectionOf, type OutlineSectionId } from './ResumeOutline';
import type { ResumeEditorTab } from './workspace/resumeWorkspaceTypes';

/** A dock panel asked of a studio already on screen; a new `nonce` asks again. */
export interface ResumePanelRequest {
  tab: ResumeEditorTab;
  nonce: number;
}

export type StudioToast = (message: string, tone: 'good' | 'bad' | 'info') => void;

export interface ResumeAiDiffState {
  title: string;
  original: ResumeMapping;
  updated: ResumeMapping;
  changes: ResumeDiffChange[];
  hasPlaceholders: boolean;
  tokenSavings?: TokenSavingsStats | undefined;
  provider?: string | undefined;
  model?: string | undefined;
  design?: ResumeDesignRecommendation | undefined;
}

export const DRAFT_BLOCKS_BASE_EDIT =
  'Apply or close the tailored draft first: this changes your résumé, not the draft on the page.';

export const AI_DRAFT_BLOCK =
  'AI works on your résumé: apply the tailored draft or go back to the résumé first.';

const PAGE_TARGET_KEY = 'jobs.resume.pageTarget.v1.';
const SPELLCHECK_KEY = 'jobs.resume.spellcheck.v1';
const EXPLAIN_KEY = 'jobs.resume.explain.v1';

export function readPageTarget(resumeId: string, fallback: number): number {
  try {
    const raw = Number(window.localStorage.getItem(PAGE_TARGET_KEY + resumeId));
    return raw >= 1 && raw <= 3 ? raw : fallback;
  } catch {
    return fallback;
  }
}

function readExplain(): boolean {
  try {
    return window.localStorage.getItem(EXPLAIN_KEY) !== 'off';
  } catch {
    return true;
  }
}

function readSpellcheck(): boolean {
  try {
    return window.localStorage.getItem(SPELLCHECK_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function useStudioPreferences(resumeId: string, defaultPageTarget: number) {
  const [pageTarget, setPageTargetState] = useState(() =>
    readPageTarget(resumeId, defaultPageTarget),
  );
  const [spellcheck, setSpellcheckState] = useState(readSpellcheck);
  const [explain, setExplainState] = useState(readExplain);

  const setPageTarget = useCallback(
    (count: number) => {
      setPageTargetState(count);
      try {
        window.localStorage.setItem(PAGE_TARGET_KEY + resumeId, String(count));
      } catch {
        // Kept for this visit only.
      }
    },
    [resumeId],
  );

  const setExplain = useCallback((on: boolean) => {
    setExplainState(on);
    try {
      window.localStorage.setItem(EXPLAIN_KEY, on ? 'on' : 'off');
    } catch {
      // This visit only.
    }
  }, []);

  const setSpellcheck = useCallback((on: boolean) => {
    setSpellcheckState(on);
    try {
      window.localStorage.setItem(SPELLCHECK_KEY, on ? 'on' : 'off');
    } catch {
      // This visit only.
    }
  }, []);

  return {
    pageTarget,
    setPageTarget,
    spellcheck,
    setSpellcheck,
    explain,
    setExplain,
  };
}

/** Where on the résumé page to scroll: the first selector found wins. */
export interface PageJump {
  selectors: readonly string[];
  block: ScrollLogicalPosition;
}

export function scrollStage({ selectors, block }: PageJump): void {
  for (const selector of selectors) {
    const node = document.querySelector<HTMLElement>(`.rstudio-stage ${selector}`);
    if (node) {
      node.scrollIntoView?.({ behavior: 'smooth', block });
      return;
    }
  }
}

/** Canvas sections → outline rows. */
export function outlineOfSection(
  section: ResumeSectionId | 'header' | null,
): OutlineSectionId | null {
  if (!section) return null;
  if (section === 'header') return 'contact';
  if (section === 'awards' || section === 'publications' || section === 'languages') return 'more';
  return section;
}

/** The page section the Spotlight lens keeps lit for an outline row. */
export function spotlightOf(id: OutlineSectionId | null): ResumeSectionId | null {
  if (!id || id === 'contact') return null;
  return id === 'more' ? 'awards' : id;
}

/** A page section the File panel's X-ray points at; the header and unplaced lines light nothing. */
export function spotlightFromSource(section: string | null): ResumeSectionId | null {
  return section && (RESUME_SECTION_IDS as readonly string[]).includes(section)
    ? (section as ResumeSectionId)
    : null;
}

/** A design suggestion with something to apply (the rationale alone is not). */
export function suggestsDesign(design: ResumeDesignRecommendation | undefined): boolean {
  return Object.entries(design ?? {}).some(([key, value]) =>
    key === 'rationale' ? false : Array.isArray(value) ? value.length > 0 : Boolean(value),
  );
}

/**
 * Critical + warning coach findings: the Review badge and, per outline section,
 * the notes beside each row (deferred off the keystroke path).
 */
export function useCoachSummary(mapping: ResumeMapping): {
  fixes: number;
  bySection: Partial<Record<string, number>>;
} {
  const deferred = useDeferredValue(mapping);
  return useMemo(() => {
    const { findings } = coachResume(deferred);
    const bySection: Partial<Record<string, number>> = {};
    let fixes = 0;
    for (const finding of findings) {
      if (finding.severity === 'info') continue;
      fixes += 1;
      const section = outlineSectionOf(finding.fieldPath);
      if (section) bySection[section] = (bySection[section] ?? 0) + 1;
    }
    return { fixes, bySection };
  }, [deferred]);
}
