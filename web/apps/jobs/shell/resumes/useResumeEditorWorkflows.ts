import { useCallback, useEffect, useRef, useState } from 'react';
import { coachResume, type CoachFinding } from './coach/resumeCoach';
import {
  RESUME_SECTION_IDS,
  downloadResumeSource,
  editResume,
  type Resume,
  type ResumeAiRoute,
  type ResumeMapping,
  type ResumePresentation,
  type ResumeSectionId,
  type ResumeSourceLayout,
} from './data/resumesApi';
import { canMoveResumeTarget, moveResumeTarget } from './customize/editorModel';
import { isOpenAIKeyError } from './formatResumeAiError';
import type { ResumeAiDiffResult } from './ai/ResumeAiStudioBar';
import { usePlaceholderExportGuard } from './ai/PlaceholderWarningDialog';
import type { DraftExport, ServerExportFormat } from './export/draftExport';
import { resumePartPlainText } from './export/resumePlainText';
import type { ResumeHistoryState } from './history/useResumeHistory';
import { outlinePageSections, type OutlineSectionId } from './ResumeOutline';
import { ORIGINAL_TEMPLATE_ID, restoreOriginalLook } from './source/originalTemplate';
import type { ResumePageView } from './source/OriginalFileView';
import { tighterPresentation } from './studio/resumeFixers';
import type { StudioTailorState } from './studio/useStudioTailor';
import type { TargetJobState } from './studio/useTargetJob';
import type { ResumeEditorState } from './useResumeEditorState';
import { flashResumeField } from './workspace/ResumeWorkspaceUi';
import type { ResumeEditorTab } from './workspace/resumeWorkspaceTypes';
import {
  scrollStage,
  suggestsDesign,
  type PageJump,
  type ResumeAiDiffState,
  type StudioToast,
} from './resumeEditorStudioUtils';

export interface UseResumeEditorWorkflowsArgs {
  resume: Resume;
  readOnly: boolean;
  state: ResumeEditorState;
  history: ResumeHistoryState;
  tailor: StudioTailorState;
  target: TargetJobState;
  aiRoute: ResumeAiRoute | null;
  showFile: boolean;
  showEditable: () => void;
  setPageView: (view: ResumePageView) => void;
  openDock: (tab: ResumeEditorTab) => void;
  setReviewOpen: (open: boolean) => void;
  setSelectedSection: (section: OutlineSectionId | null) => void;
  showConnectAi: () => void;
  flushBeforeAi: () => Promise<boolean>;
  pages: number;
  pageTarget: number;
  draftExport: DraftExport | null;
  shownMapping: ResumeMapping;
  editShown: (update: ResumeMapping | ((current: ResumeMapping) => ResumeMapping)) => void;
  toast: StudioToast;
}

export function useResumeEditorWorkflows({
  resume,
  readOnly,
  state,
  history,
  tailor,
  target,
  aiRoute,
  showFile,
  showEditable,
  setPageView,
  openDock,
  setReviewOpen,
  setSelectedSection,
  showConnectAi,
  flushBeforeAi,
  pages,
  pageTarget,
  draftExport,
  shownMapping,
  editShown,
  toast,
}: UseResumeEditorWorkflowsArgs) {
  const { mapping, setMapping, editorFormRef } = state;
  const [shrinking, setShrinking] = useState(false);
  const [aiDiff, setAiDiff] = useState<ResumeAiDiffState | null>(null);

  // Shrink to fit: one presentation step per measured render until it fits.
  const shrinkToFit = useCallback(() => {
    if (readOnly || tailor.draft) return;
    // It measures the editable page after every step.
    showEditable();
    history.takeSnapshot('Before shrink to fit');
    setShrinking(true);
  }, [history, readOnly, showEditable, tailor.draft]);

  useEffect(() => {
    if (!shrinking) return;
    if (pages <= pageTarget + 0.02) {
      setShrinking(false);
      toast(`Fits on ${pageTarget} ${pageTarget === 1 ? 'page' : 'pages'}.`, 'good');
      return;
    }
    const next = tighterPresentation(mapping.presentation);
    if (!next) {
      setShrinking(false);
      toast(
        'As tight as it goes without cutting words — try Review’s fixes or AI “Cut to 1 page”.',
        'info',
      );
      return;
    }
    // Wait for the page to re-measure after the previous step before taking another.
    const timer = window.setTimeout(() => {
      setMapping((m) => ({ ...m, presentation: next }));
    }, 160);
    return () => window.clearTimeout(timer);
  }, [mapping.presentation, pageTarget, pages, setMapping, shrinking, toast]);

  const handleAiDiffReady = useCallback(
    (res: ResumeAiDiffResult, actionName: string) => {
      // Older servers send `null` for "no changes".
      const changes = res.changes ?? [];
      const design = 'design' in res && suggestsDesign(res.design) ? res.design : undefined;
      if (changes.length === 0 && !design) {
        toast(`${actionName}: AI found nothing to change.`, 'info');
        return;
      }
      setAiDiff({
        title: actionName,
        original: res.original,
        updated: res.mapping,
        changes,
        hasPlaceholders: res.hasPlaceholders,
        tokenSavings: res.tokenSavings,
        provider: res.provider,
        model: res.model,
        design,
      });
    },
    [toast],
  );

  const handleAiFixFinding = useCallback(
    async (finding: CoachFinding) => {
      if (readOnly) return;
      // Without a key the request can only be refused: offer the key first.
      if (aiRoute && !aiRoute.available) {
        showConnectAi();
        return;
      }
      if (!(await flushBeforeAi())) return;
      const instruction = `Fix this résumé issue (${finding.title}): ${finding.detail}${
        finding.excerpt ? ` Excerpt: "${finding.excerpt}"` : ''
      }`;
      toast('Rewriting the matching chunks with AI…', 'info');
      try {
        const res = await editResume(resume.id, instruction, {
          scope: 'auto',
          ...(target.target.role ? { targetRole: target.target.role } : {}),
        });
        if (!res.ok) {
          if (isOpenAIKeyError(res.error)) showConnectAi();
          else toast(res.error, 'bad');
          return;
        }
        handleAiDiffReady(res.data, `AI fix: ${finding.title}`);
      } catch {
        toast('Unable to reach the AI provider.', 'bad');
      }
    },
    [
      aiRoute,
      flushBeforeAi,
      handleAiDiffReady,
      readOnly,
      resume.id,
      showConnectAi,
      target.target.role,
      toast,
    ],
  );

  const handleApplyAiDiff = useCallback(
    (merged: ResumeMapping, acceptedCount: number) => {
      history.takeSnapshot(`Before AI (${acceptedCount} changes)`, 'ai');
      setAiDiff(null);
      const applied = `Applied ${acceptedCount} AI changes. The previous version is in History.`;
      void state.saveMapping(merged).then((saved) => saved && toast(applied, 'good'));
    },
    [history, state, toast],
  );

  const updatePresentation = useCallback(
    (patch: Partial<ResumePresentation>) => {
      editShown((m) => ({ ...m, presentation: { ...(m.presentation ?? {}), ...patch } }));
    },
    [editShown],
  );

  const revealReview = useCallback(() => {
    openDock('edit');
    setReviewOpen(true);
    window.requestAnimationFrame(() => {
      const review = editorFormRef.current?.querySelector<HTMLElement>('[data-resume-review]');
      review?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
      review?.focus({ preventScroll: true });
    });
  }, [editorFormRef, openDock, setReviewOpen]);

  // A jump asked for while the uploaded file is on show: the editable (or
  // rebuilt) page replaces it first, and the scroll runs once that page is in.
  const [pageJump, setPageJump] = useState<PageJump | null>(null);
  const scrollPageTo = useCallback(
    (jump: PageJump) => {
      if (!showFile) {
        scrollStage(jump);
        return;
      }
      setPageView('edit');
      setPageJump(jump);
    },
    [setPageView, showFile],
  );
  useEffect(() => {
    if (!pageJump || showFile) return;
    const frame = window.requestAnimationFrame(() => {
      setPageJump(null);
      scrollStage(pageJump);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [pageJump, showFile]);

  /** Scrolls the page to a field (or section) and, when editable, flashes it in the Edit dock. */
  const jumpToField = useCallback(
    (fieldPath: string) => {
      const section = fieldPath.split('.', 1)[0] ?? '';
      scrollPageTo({
        // The rebuilt (read-only) page marks sections, not fields.
        selectors: [
          `[data-resume-field="${CSS.escape(fieldPath)}"]`,
          ...((RESUME_SECTION_IDS as readonly string[]).includes(section)
            ? [`[data-resume-section-id="${section}"]`]
            : []),
        ],
        block: 'center',
      });
      if (readOnly) return;
      openDock('edit');
      window.requestAnimationFrame(() => flashResumeField(editorFormRef.current, fieldPath));
    },
    [editorFormRef, openDock, readOnly, scrollPageTo],
  );

  const selectSection = useCallback(
    (id: OutlineSectionId) => {
      setSelectedSection(id);
      const pageSection =
        id === 'contact' ? null : id === 'more' ? 'awards' : (id as ResumeSectionId);
      scrollPageTo({
        selectors: [pageSection ? `[data-resume-section-id="${pageSection}"]` : '.resume-template'],
        block: 'start',
      });
      if (readOnly) return;
      openDock('edit');
      window.requestAnimationFrame(() => {
        const node = editorFormRef.current?.querySelector<HTMLElement>(
          `[data-rail-section="${id}"]`,
        );
        node?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
        node?.focus({ preventScroll: true });
      });
    },
    [editorFormRef, openDock, readOnly, scrollPageTo, setSelectedSection],
  );

  // Back to the look measured off the uploaded file, keeping section order,
  // titles and hidden sections (they are about content, not design).
  const restoreOriginal = useCallback(
    (layout: ResumeSourceLayout | null) => {
      editShown((m) => ({
        ...m,
        templateId: ORIGINAL_TEMPLATE_ID,
        presentation: restoreOriginalLook(m.presentation, layout?.presentation, layout?.style),
      }));
      toast('Back to your original look.', 'good');
    },
    [editShown, toast],
  );

  // A line chosen on the X-ray opens its section on the page and in Edit.
  const selectSourceSection = useCallback(
    (section: string) => {
      if (section === 'other') return;
      const id: OutlineSectionId =
        section === 'header'
          ? 'contact'
          : section === 'awards' || section === 'publications' || section === 'languages'
            ? 'more'
            : (section as OutlineSectionId);
      selectSection(id);
    },
    [selectSection],
  );

  const downloadOriginal = useCallback(() => {
    void downloadResumeSource(resume.id, resume.originalFilename).then((res) => {
      if (!res.ok) toast(res.error || 'Could not download the original file.', 'bad');
    });
  }, [resume.id, resume.originalFilename, toast]);

  const addSkills = useCallback(
    (names: string[]) => {
      editShown((current) => {
        const have = new Set(current.skills.map((skill) => skill.name.trim().toLowerCase()));
        const added = names
          .filter((name) => !have.has(name.toLowerCase()))
          .map((name) => ({ name, category: '', tags: [], weight: 1 }));
        return added.length ? { ...current, skills: [...current.skills, ...added] } : current;
      });
      toast(`Added ${names.length === 1 ? names[0] : `${names.length} skills`} to Skills.`, 'good');
    },
    [editShown, toast],
  );

  // Outline row actions: they act on what the page shows (a draft, when open).
  const moveSection = useCallback(
    (section: ResumeSectionId, direction: -1 | 1) =>
      editShown((m) => moveResumeTarget(m, { kind: 'section', section }, direction)),
    [editShown],
  );
  const canMoveSection = useCallback(
    (section: ResumeSectionId, direction: -1 | 1) =>
      canMoveResumeTarget(shownMapping, { kind: 'section', section }, direction),
    [shownMapping],
  );
  const copySection = useCallback(
    (id: OutlineSectionId) => {
      const text = resumePartPlainText(shownMapping, outlinePageSections(id));
      if (!text) {
        toast('Nothing to copy in that section yet.', 'info');
        return;
      }
      if (!navigator.clipboard?.writeText) {
        toast('Copying isn’t available in this browser.', 'bad');
        return;
      }
      void navigator.clipboard.writeText(text).then(
        () => toast('Section copied as plain text.', 'good'),
        () => toast('Could not copy — try again.', 'bad'),
      );
    },
    [shownMapping, toast],
  );
  const showAllSections = useCallback(
    () =>
      editShown((m) => ({ ...m, presentation: { ...(m.presentation ?? {}), hiddenSections: [] } })),
    [editShown],
  );

  // Next fix: steps through the coach's open fixes in page order, one per press.
  const fixCursor = useRef(0);
  const nextFix = useCallback(() => {
    const fixes = coachResume(shownMapping).findings.filter(
      (finding) => finding.severity !== 'info' && finding.fieldPath,
    );
    if (fixes.length === 0) {
      toast('No fixes left on this résumé.', 'good');
      return;
    }
    const index = fixCursor.current % fixes.length;
    fixCursor.current = index + 1;
    const finding = fixes[index]!;
    jumpToField(finding.fieldPath!);
    toast(`Fix ${index + 1} of ${fixes.length}: ${finding.title}`, 'info');
  }, [jumpToField, shownMapping, toast]);

  const takeSnapshot = useCallback(() => {
    history.takeSnapshot('Snapshot');
    toast('Snapshot saved to History.', 'good');
  }, [history, toast]);

  const exportGuard = usePlaceholderExportGuard(shownMapping);
  const serverExport = (
    format: ServerExportFormat,
    opts?: { stem?: string; redactContact?: boolean; storageFormat?: 'docx' | 'pdf' },
  ): Promise<void> | void => {
    if (draftExport?.exportVariant) {
      exportGuard.guard(() => void draftExport.exportVariant!(format, opts));
      return;
    }
    if (draftExport) {
      toast(draftExport.blockedReason, 'info');
      return;
    }
    if (format === 'storage') {
      exportGuard.guard(
        () =>
          void state.handleStorageExport(
            opts?.storageFormat,
            opts?.redactContact !== undefined ? { redactContact: opts.redactContact } : undefined,
          ),
      );
      return;
    }
    exportGuard.guard(
      () =>
        void (format === 'pdf'
          ? state.handleExport(opts?.stem, opts)
          : state.handleExportDocx(opts?.stem, opts)),
    );
  };

  return {
    shrinking,
    shrinkToFit,
    aiDiff,
    setAiDiff,
    handleAiDiffReady,
    handleAiFixFinding,
    handleApplyAiDiff,
    updatePresentation,
    revealReview,
    jumpToField,
    selectSection,
    selectSourceSection,
    restoreOriginal,
    downloadOriginal,
    addSkills,
    moveSection,
    canMoveSection,
    copySection,
    showAllSections,
    nextFix,
    takeSnapshot,
    exportGuard,
    serverExport,
  };
}
