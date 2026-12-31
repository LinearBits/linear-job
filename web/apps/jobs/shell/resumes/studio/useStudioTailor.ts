import { useCallback, useEffect, useRef, useState } from 'react';
import { track } from '@/lib/analytics/track';
import { requestConfirm } from '@/lib/chrome/confirmDialogStore';
import { useToast } from '@linearbits/shared/ui/toast';
import {
  customizeResume,
  deleteResumeVariant,
  downloadResumeVariantExport,
  exportResumeVariantToStorage,
  listResumeVariantsResult,
  type HostedDraftAllowance,
  type ResumeMapping,
  type ResumeVariant,
  type TokenSavingsStats,
} from '../data/resumesApi';
import { onResumeVariantSaved } from '../data/resumeVariantSaved';
import { formatResumeAiError, isOpenAIKeyError } from '../formatResumeAiError';
import { reorderMappingForFocus } from '../customize/reorder';
import { targetLabel, reorderForKeywords } from './targetJob';
import type { TargetJobState } from './useTargetJob';
import {
  readResumeTokenSavings,
  recordResumeTokenSavings,
  type ResumeTokenSavingsLedger,
} from './tokenSavingsStore';

export interface ServerExportOptions {
  stem?: string | undefined;
  redactContact?: boolean | undefined;
  storageFormat?: 'docx' | 'pdf' | undefined;
}

/** A tailored version previewed on the page before it is applied or kept. */
export interface TailorDraft {
  mapping: ResumeMapping;
  label: string;
  origin: 'rules' | 'ai' | 'variant';
  variantId?: string | undefined;
  tokenSavings?: TokenSavingsStats | undefined;
  cached?: boolean | undefined;
  /** Edited on the page since it was produced, opened or saved. */
  edited?: boolean | undefined;
  /** Stays the same while this draft is edited and saved: the page keeps its selection and undo. */
  session: number;
}

/** A draft that would cost something to lose: an unsaved AI pass, or edits. */
function isPrecious(draft: TailorDraft | null): boolean {
  return draft !== null && (draft.origin === 'ai' || draft.edited === true);
}

/**
 * Tailoring inside the one studio page: a rules or AI pass produces a draft
 * that the page previews in place of the résumé; the draft is applied to the
 * résumé, kept as a server variant, or discarded. Saved variants open as
 * drafts too, so "compare, keep, export" all happen on the same page.
 */
export function useStudioTailor({
  resumeId,
  title,
  mapping,
  canSaveVariants,
  target,
  setMapping,
  takeSnapshot,
  onAiNotConfigured,
  beforeAi,
}: {
  resumeId: string;
  title: string;
  mapping: ResumeMapping;
  canSaveVariants: boolean;
  target: TargetJobState;
  setMapping: (mapping: ResumeMapping) => void;
  takeSnapshot: (label: string) => void;
  onAiNotConfigured: () => void;
  /** Saves pending résumé edits first: the server tailors its saved copy. False cancels. */
  beforeAi?: (() => Promise<boolean>) | undefined;
}) {
  const { push: toast } = useToast();
  const [draft, setDraft] = useState<TailorDraft | null>(null);
  const [variants, setVariants] = useState<ResumeVariant[]>([]);
  const [variantsLoaded, setVariantsLoaded] = useState(false);
  const [busy, setBusy] = useState<'rules' | 'ai' | 'save' | null>(null);
  const [exporting, setExporting] = useState<string | null>(null);
  const [hostedDrafts, setHostedDrafts] = useState<HostedDraftAllowance | null>(null);
  const [tokenLedger, setTokenLedger] = useState<ResumeTokenSavingsLedger>(() =>
    readResumeTokenSavings(resumeId),
  );
  useEffect(() => {
    setTokenLedger(readResumeTokenSavings(resumeId));
  }, [resumeId]);
  const recordSavings = useCallback(
    (stats: TokenSavingsStats | undefined, cached: boolean | undefined) => {
      setTokenLedger(recordResumeTokenSavings(resumeId, stats, cached));
    },
    [resumeId],
  );
  const aiInFlight = useRef(false);
  const activeResume = useRef(resumeId);
  activeResume.current = resumeId;
  const pendingVariantChanges = useRef<Map<string, ResumeVariant | null> | null>(null);
  // The draft as of the latest render, for results that land after a request.
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const sessionRef = useRef(0);
  const nextSession = () => (sessionRef.current += 1);

  const ensureVariants = useCallback(() => {
    if (variantsLoaded || !canSaveVariants) return;
    setVariantsLoaded(true);
    const changes = new Map<string, ResumeVariant | null>();
    pendingVariantChanges.current = changes;
    void listResumeVariantsResult(resumeId)
      .catch(() => ({ ok: false as const }))
      .then((res) => {
        if (pendingVariantChanges.current !== changes || activeResume.current !== resumeId) return;
        if (!res.ok) {
          // Retry re-arms the load; the studio calls ensureVariants again as soon as it changes.
          toast('Could not load your saved variants.', 'bad', {
            label: 'Retry',
            onClick: () => setVariantsLoaded(false),
          });
          return;
        }
        const saved = [...changes.values()].reverse().filter((variant) => variant !== null);
        setVariants([...saved, ...res.data.filter((variant) => !changes.has(variant.id))]);
      })
      .finally(() => {
        if (pendingVariantChanges.current === changes) pendingVariantChanges.current = null;
      });
  }, [canSaveVariants, resumeId, toast, variantsLoaded]);

  /** Puts a just-saved variant first, and keeps it through a list still loading. */
  const addVariant = useCallback((saved: ResumeVariant) => {
    pendingVariantChanges.current?.set(saved.id, saved);
    setVariants((prev) => [saved, ...prev.filter((v) => v.id !== saved.id)]);
  }, []);

  // Versions saved from Matches or Translate join the list without a reload.
  useEffect(
    () =>
      onResumeVariantSaved((id, saved) => {
        if (id === resumeId) addVariant(saved);
      }),
    [addVariant, resumeId],
  );

  const label = target.isSet ? targetLabel(target.target) : target.target.focus || 'Tailored';

  /** Asks before replacing a draft that was paid for or edited. */
  const confirmDropDraft = useCallback(
    async (action: 'Replace' | 'Close' = 'Replace') =>
      !isPrecious(draft) ||
      requestConfirm({
        title: `${action} tailored draft?`,
        body: `${action} the tailored draft on the page? It hasn’t been applied or saved as a variant.`,
        confirmLabel: action,
      }),
    [draft],
  );

  /** Instant, deterministic: lead with the posting's skills (or the focus track). */
  const runRules = useCallback(() => {
    const apply = () => {
      const keys = target.keywords.map((keyword) => keyword.label);
      const next = keys.length
        ? reorderForKeywords(mapping, keys)
        : reorderMappingForFocus(mapping, target.target.focus || target.target.role);
      setDraft({ mapping: next, label, origin: 'rules', session: nextSession() });
    };
    if (!isPrecious(draft)) {
      apply();
      return;
    }
    void confirmDropDraft().then((ok) => {
      if (ok) apply();
    });
  }, [
    confirmDropDraft,
    draft,
    label,
    mapping,
    target.keywords,
    target.target.focus,
    target.target.role,
  ]);

  /** AI tailoring on the server: distilled JD + resume-first prefix cache + >=85% similarity reuse. */
  const runAi = useCallback(
    async (fresh = false, hosted = false, depth: 'lean' | 'full' = 'lean') => {
      const jobDescription = target.target.description.trim();
      if (
        !canSaveVariants ||
        busy ||
        aiInFlight.current ||
        (hosted && !jobDescription) ||
        (!fresh && !(await confirmDropDraft()))
      )
        return;
      aiInFlight.current = true;
      setBusy('ai');
      try {
        if (beforeAi && !(await beforeAi())) return;
        const before = draftRef.current;
        const res = await customizeResume(resumeId, {
          // The server needs a focus; a bare job description still tailors.
          focus:
            target.target.focus || target.keywords[0]?.label || target.target.role || 'general',
          targetRole: target.target.role,
          mode: 'ai',
          depth,
          label,
          ...(jobDescription ? { jobDescription } : {}),
          ...(fresh ? { fresh: true } : {}),
          ...(hosted ? { hosted: true } : {}),
        });
        if (activeResume.current !== resumeId) return;
        if (!res.ok) {
          if (!hosted && isOpenAIKeyError(res.error)) onAiNotConfigured();
          else toast(formatResumeAiError(res.error), 'bad');
          return;
        }
        if (res.result.hostedDrafts) setHostedDrafts(res.result.hostedDrafts);
        recordSavings(res.result.tokenSavings, res.result.cached);
        // The draft on the page may have been edited or swapped while this ran.
        const now = draftRef.current;
        if (
          now !== before &&
          !fresh &&
          isPrecious(now) &&
          !(await requestConfirm({
            title: 'Replace edited draft?',
            body: 'The AI draft is ready. Replace the draft you changed while it ran? Running it again is free: the answer is cached.',
            confirmLabel: 'Replace draft',
          }))
        ) {
          return;
        }
        setDraft({
          mapping: {
            ...res.result.mapping,
            templateId: mapping.templateId,
            presentation: mapping.presentation,
          },
          label,
          origin: 'ai',
          tokenSavings: res.result.tokenSavings,
          cached: res.result.cached,
          session: nextSession(),
        });
      } catch (err) {
        if (activeResume.current === resumeId) {
          toast(
            err instanceof Error && err.message ? err.message : 'Could not tailor résumé.',
            'bad',
          );
        }
      } finally {
        aiInFlight.current = false;
        setBusy(null);
      }
    },
    [
      beforeAi,
      busy,
      canSaveVariants,
      confirmDropDraft,
      label,
      mapping,
      onAiNotConfigured,
      recordSavings,
      resumeId,
      target,
      toast,
    ],
  );

  const editDraft = useCallback(
    (next: ResumeMapping | ((current: ResumeMapping) => ResumeMapping)) => {
      setDraft((current) =>
        current
          ? {
              ...current,
              mapping: typeof next === 'function' ? next(current.mapping) : next,
              edited: true,
            }
          : current,
      );
    },
    [],
  );

  const applyDraft = useCallback(() => {
    if (!draft) return;
    takeSnapshot(`Before applying “${draft.label}”`);
    setMapping(draft.mapping);
    setDraft(null);
    toast('Tailored draft applied. The previous version is in History.', 'good');
  }, [draft, setMapping, takeSnapshot, toast]);

  const discardDraft = useCallback(() => setDraft(null), []);
  /** Back to the base résumé from a menu, asking first if the draft is precious. */
  const closeDraft = useCallback(() => {
    if (!isPrecious(draft)) {
      setDraft(null);
      return;
    }
    void confirmDropDraft('Close').then((ok) => {
      if (ok) setDraft(null);
    });
  }, [confirmDropDraft, draft]);

  const saveDraft = useCallback(async () => {
    if (!draft || !canSaveVariants || busy) return;
    setBusy('save');
    // An edited variant is kept as a new one; the original stays as it was.
    const saveLabel =
      draft.origin === 'variant' && draft.edited ? `${draft.label} (edited)` : draft.label;
    const sent = draft.mapping;
    try {
      const res = await customizeResume(resumeId, {
        focus: target.target.focus || target.keywords[0]?.label || draft.label,
        targetRole: target.target.role,
        mode: draft.origin === 'ai' ? 'ai' : 'rules',
        save: true,
        label: saveLabel,
        mapping: draft.mapping,
        ...(target.target.jobId ? { jobId: target.target.jobId } : {}),
        ...(target.target.role ? { jobTitle: target.target.role } : {}),
        ...(target.target.company ? { jobCompany: target.target.company } : {}),
      });
      if (activeResume.current !== resumeId) return;
      if (!res.ok) {
        toast(formatResumeAiError(res.error), 'bad');
        return;
      }
      const saved = res.result.variant;
      if (saved) {
        addVariant(saved);
        setDraft((current) =>
          current?.session === draft.session
            ? {
                ...current,
                label: saveLabel,
                origin: 'variant',
                variantId: saved.id,
                // Typing during the save stays unsaved.
                edited: current.mapping !== sent,
              }
            : current,
        );
      }
      track('jobs_resume_tailor', { signed_in: 'yes' });
      toast(`Saved “${saveLabel}” as a variant.`, 'good');
    } catch (err) {
      if (activeResume.current === resumeId) {
        toast(
          err instanceof Error && err.message ? err.message : 'Could not save that variant.',
          'bad',
        );
      }
    } finally {
      if (activeResume.current === resumeId) setBusy(null);
    }
  }, [addVariant, busy, canSaveVariants, draft, resumeId, target, toast]);

  const openVariant = useCallback(
    (variant: ResumeVariant, force = false) => {
      if (!force && draft?.variantId === variant.id) return;
      const open = () => {
        setDraft({
          mapping: {
            ...variant.mapping,
            templateId: variant.mapping.templateId ?? mapping.templateId,
            presentation: variant.mapping.presentation ?? mapping.presentation,
          },
          label: variant.label || variant.targetRole || variant.focus,
          origin: 'variant',
          variantId: variant.id,
          session: nextSession(),
        });
      };
      if (force || !isPrecious(draft)) {
        open();
        return;
      }
      void confirmDropDraft().then((ok) => {
        if (ok) open();
      });
    },
    [confirmDropDraft, draft, mapping.presentation, mapping.templateId],
  );

  const removeVariant = useCallback(
    async (variant: ResumeVariant) => {
      const name = variant.label || variant.targetRole || variant.focus || 'this variant';
      if (
        !(await requestConfirm({
          title: 'Delete variant?',
          body: `Delete “${name}”? This can’t be undone.`,
          confirmLabel: 'Delete',
        }))
      )
        return;
      const ok = await deleteResumeVariant(resumeId, variant.id);
      if (activeResume.current !== resumeId) return;
      if (!ok) {
        toast('Could not delete that variant — please try again.', 'bad');
        return;
      }
      pendingVariantChanges.current?.set(variant.id, null);
      setVariants((prev) => prev.filter((item) => item.id !== variant.id));
      setDraft((current) => (current?.variantId === variant.id ? null : current));
    },
    [resumeId, toast],
  );

  const exportVariant = useCallback(
    async (
      variant: ResumeVariant,
      format: 'docx' | 'pdf' | 'storage',
      options?: ServerExportOptions,
    ) => {
      if (exporting) return;
      setExporting(`${variant.id}:${format}`);
      try {
        if (format === 'storage') {
          const storageFormat = options?.storageFormat ?? 'docx';
          const res = await exportResumeVariantToStorage(resumeId, variant.id, storageFormat, {
            ...(options?.redactContact ? { redactContact: true } : {}),
          });
          if (!res.ok) toast(res.error || 'Storage export failed.', 'bad');
          else toast(`${res.data.filename} saved to your storage.`, 'good');
          return;
        }
        const suffix = variant.label.trim() || variant.targetRole.trim() || variant.focus.trim();
        const fileName = options?.stem || (suffix ? `${title}-${suffix}` : title);
        const res = await downloadResumeVariantExport(
          resumeId,
          variant.id,
          format,
          fileName,
          ...(options?.redactContact ? [{ redact: true }] : []),
        );
        if (!res.ok) toast(res.error || `${format.toUpperCase()} export failed.`, 'bad');
        else track('jobs_resume_export', { signed_in: 'yes' });
      } finally {
        setExporting(null);
      }
    },
    [exporting, resumeId, title, toast],
  );

  return {
    draft,
    /** A paid-for or edited draft that is neither applied nor saved. */
    unsaved: isPrecious(draft),
    variants,
    variantsLoaded,
    busy,
    exporting,
    canSaveVariants,
    ensureVariants,
    runRules,
    runAi,
    hostedDrafts,
    tokenLedger,
    recordSavings,
    addVariant,
    replaceVariant: (next: ResumeVariant) =>
      setVariants((current) => current.map((v) => (v.id === next.id ? next : v))),
    editDraft,
    applyDraft,
    discardDraft,
    closeDraft,
    saveDraft,
    openVariant,
    removeVariant,
    exportVariant,
  };
}

export type StudioTailorState = ReturnType<typeof useStudioTailor>;
