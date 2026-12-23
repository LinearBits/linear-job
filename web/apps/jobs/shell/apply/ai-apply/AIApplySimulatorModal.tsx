import { useEffect, useMemo, useState } from 'react';
import { CheckIcon, CirclePauseIcon, FileTextIcon, Loader2Icon, SparklesIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { listApplications } from '@jobs/shell/jobs/data/jobsApi';
import { PipelineDialog } from '@jobs/shell/pipeline/PipelineDialog';
import { APPLY_BTN_PRIMARY, APPLY_CHIP, APPLY_INPUT, ApplyErrorNotice } from '../applyUi';
import { simulateAIApply, type SimulateResponse } from './aiApplyApi';
import { atsProviderLabel, errorText } from './aiApplyHelpers';

export interface SimulatorCandidate {
  jobId?: string | undefined;
  applicationId?: string | undefined;
  title: string;
  company: string;
}

interface AIApplySimulatorModalProps {
  isOpen: boolean;
  onClose: () => void;
  jobId?: string | undefined;
  applicationId?: string | undefined;
  candidates?: SimulatorCandidate[];
  /** False when no AI can draft answers right now; the AI toggle then explains why. */
  aiAvailable?: boolean;
}

type SimulatorTab = 'stages' | 'contact' | 'answers' | 'documents';

const ANSWER_SOURCE_LABELS: Record<string, string> = {
  profile: 'From your profile',
  saved: 'Saved answer',
  ai: 'AI draft',
  template: 'Template',
  none: 'Needs you',
};

function providerName(data: SimulateResponse): string {
  if (data.channel === 'email' || data.atsProvider === 'email') return 'By email';
  return atsProviderLabel(data.atsProvider);
}

function readinessLabel(ready: number, total: number): string {
  if (ready === total) return total === 1 ? '1 answer ready' : `All ${total} answers ready`;
  return `${ready} of ${total} answers ready`;
}

/** Server placeholders like "(Missing)" or "(Not set)" read as plain status words. */
function contactValue(value: string): { text: string; tone: 'ink' | 'muted' | 'warn' } {
  const trimmed = value.trim();
  if (!trimmed || trimmed === '(Missing)') return { text: 'Missing', tone: 'warn' };
  const placeholder = /^\((.+)\)$/.exec(trimmed);
  if (placeholder) return { text: placeholder[1] ?? trimmed, tone: 'muted' };
  return { text: trimmed, tone: 'ink' };
}

export function AIApplySimulatorModal({
  isOpen,
  onClose,
  jobId,
  applicationId,
  candidates = [],
  aiAvailable = true,
}: AIApplySimulatorModalProps) {
  const [fetchedCandidates, setFetchedCandidates] = useState<SimulatorCandidate[]>([]);
  // Until the tracker answers, "save a job first" would be a false empty state.
  const [fetchingCandidates, setFetchingCandidates] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string>('');
  const [useAi, setUseAi] = useState(false);
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<SimulateResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<SimulatorTab>('stages');
  const [attempt, setAttempt] = useState(0);

  const mergedCandidates = useMemo(() => {
    const out: SimulatorCandidate[] = [];
    const seen = new Set<string>();
    for (const c of [...candidates, ...fetchedCandidates]) {
      const key = `${c.jobId || ''}:${c.applicationId || ''}`;
      if ((!c.jobId && !c.applicationId) || seen.has(key)) continue;
      seen.add(key);
      out.push(c);
    }
    return out;
  }, [candidates, fetchedCandidates]);

  // Resolve active target IDs (explicit props win; otherwise selected dropdown candidate)
  const target = useMemo(() => {
    if (selectedKey) {
      const found = mergedCandidates.find(
        (c) => `${c.jobId || ''}:${c.applicationId || ''}` === selectedKey,
      );
      if (found) return { jobId: found.jobId || '', applicationId: found.applicationId };
    }
    if (jobId || applicationId) {
      return { jobId: jobId || '', applicationId };
    }
    const first = mergedCandidates[0];
    return first
      ? { jobId: first.jobId || '', applicationId: first.applicationId }
      : { jobId: '', applicationId: undefined };
  }, [selectedKey, mergedCandidates, jobId, applicationId]);

  useEffect(() => {
    if (!isOpen || jobId || applicationId || candidates.length > 0) return;
    let cancelled = false;
    setFetchingCandidates(true);
    listApplications({ limit: 20 })
      .then((page) => {
        if (cancelled) return;
        setFetchedCandidates(
          (page.applications ?? []).map((app) => ({
            jobId: app.jobId || undefined,
            applicationId: app.id,
            title: app.jobTitle || 'Saved role',
            company: app.jobCompany || 'Employer',
          })),
        );
      })
      .catch(() => {
        // Handled cleanly by empty-state message below.
      })
      .finally(() => {
        if (!cancelled) setFetchingCandidates(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, jobId, applicationId, candidates.length]);

  useEffect(() => {
    if (!isOpen) return;
    if (!target.jobId && !target.applicationId) {
      setLoading(false);
      setData(null);
      setError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    simulateAIApply(target.jobId, target.applicationId, useAi ? { useAi: true } : undefined)
      .then((res) => {
        if (!cancelled) {
          setData(res);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(errorText(err, 'Could not load the preview. Try again.'));
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, target.jobId, target.applicationId, useAi, attempt]);

  if (!isOpen) return null;

  const answers = data?.simulatedAnswers ?? [];
  const readyCount = answers.filter((a) => a.autoFill).length;
  const provider = data ? providerName(data) : '';
  // Asked for AI drafts, but none could be made: say so instead of failing quietly.
  const aiMissing = useAi && (data?.aiUnavailable === true || !aiAvailable);
  const tabs: { key: SimulatorTab; label: string; count?: number }[] = data
    ? [
        { key: 'stages', label: 'Steps', count: data.predictedStages.length },
        { key: 'answers', label: 'Answers', count: answers.length },
        { key: 'contact', label: 'Contact details' },
        { key: 'documents', label: 'Documents' },
      ]
    : [];

  const hasTarget = Boolean(target.jobId || target.applicationId);

  return (
    <PipelineDialog
      title="Preview this application"
      description="How AI Apply would fill this form. Nothing is submitted."
      icon={SparklesIcon}
      onClose={onClose}
      className="max-w-2xl"
    >
      <div className="jobs-dialog__body grid max-h-[min(70dvh,40rem)] content-start gap-3 overflow-y-auto">
        {hasTarget ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            {mergedCandidates.length > 1 ? (
              <select
                aria-label="Role to preview"
                value={selectedKey || `${target.jobId}:${target.applicationId || ''}`}
                onChange={(e) => setSelectedKey(e.target.value)}
                className={cn(APPLY_INPUT, 'h-8 min-w-0 flex-1 basis-56 px-2')}
              >
                {mergedCandidates.map((c) => {
                  const key = `${c.jobId || ''}:${c.applicationId || ''}`;
                  return (
                    <option key={key} value={key}>
                      {c.title} · {c.company}
                    </option>
                  );
                })}
              </select>
            ) : null}
            <label
              className={cn(
                'ml-auto inline-flex min-h-8 select-none items-center gap-2 text-[12px] font-medium',
                aiAvailable ? 'cursor-pointer text-ink2' : 'cursor-not-allowed text-ink3',
              )}
            >
              <input
                type="checkbox"
                checked={useAi}
                disabled={!aiAvailable}
                onChange={(e) => setUseAi(e.target.checked)}
                className="size-3.5 accent-[var(--accent)]"
              />
              Draft missing answers with AI
            </label>
          </div>
        ) : null}
        {(!aiAvailable || aiMissing) && hasTarget ? (
          <p role="status" className="text-[12px] leading-4 text-ink3">
            AI isn&apos;t available right now, so this preview uses your saved answers, profile and
            templates. Questions they don&apos;t cover pause for you.
          </p>
        ) : null}

        {!hasTarget && !loading && !fetchingCandidates ? (
          <p className="py-8 text-center text-[length:var(--fs-xs)] text-ink3">
            Save or queue a job first to preview how AI Apply would fill its form.
          </p>
        ) : loading || (!hasTarget && fetchingCandidates) ? (
          <div
            role="status"
            className="flex items-center justify-center gap-2 py-10 text-[length:var(--fs-xs)] text-ink3"
          >
            <Loader2Icon className="size-4 animate-spin" aria-hidden />
            Preparing preview…
          </div>
        ) : error ? (
          <ApplyErrorNotice
            title="Preview unavailable"
            description={error}
            onRetry={() => setAttempt((value) => value + 1)}
          />
        ) : data ? (
          <>
            <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
              <div className="min-w-0">
                <p className="truncate text-[length:var(--fs-sm)] font-semibold tracking-[-0.01em] text-ink">
                  {data.roleTitle}
                </p>
                <p className="flex flex-wrap items-center gap-x-1.5 text-[12px] text-ink3">
                  <span>{data.company}</span>
                  {provider ? (
                    <>
                      <span aria-hidden>·</span>
                      <span>{provider}</span>
                    </>
                  ) : null}
                </p>
              </div>
              {answers.length > 0 ? (
                <span
                  className={cn(
                    APPLY_CHIP,
                    'shrink-0',
                    readyCount === answers.length ? 'bg-goodbg text-good' : 'bg-warnbg text-warn',
                  )}
                >
                  {readinessLabel(readyCount, answers.length)}
                </span>
              ) : null}
            </div>

            <div
              role="group"
              aria-label="Preview sections"
              className="flex gap-1 overflow-x-auto rounded-lg bg-[var(--jobs-muted-fill)] p-0.5"
            >
              {tabs.map((tab) => {
                const active = activeTab === tab.key;
                return (
                  <button
                    tabIndex={0}
                    key={tab.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setActiveTab(tab.key)}
                    className={cn(
                      'inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]',
                      active ? 'bg-panel text-ink shadow-sm' : 'text-ink3 hover:text-ink',
                    )}
                  >
                    {tab.label}
                    {tab.count !== undefined ? (
                      <span className="tabular-nums text-ink3">{tab.count}</span>
                    ) : null}
                  </button>
                );
              })}
            </div>

            {activeTab === 'stages' && (
              <ol aria-label="What AI Apply will do, in order" className="grid gap-px">
                {data.predictedStages.map((st, i) => (
                  <li
                    key={i}
                    className="flex items-start gap-2.5 py-1 text-[length:var(--fs-xs)] text-ink"
                  >
                    <span className="grid size-5 shrink-0 place-items-center rounded-full bg-[var(--jobs-muted-fill)] text-[11px] font-semibold tabular-nums text-ink2">
                      {i + 1}
                    </span>
                    <span className="min-w-0 pt-px">{st}</span>
                  </li>
                ))}
              </ol>
            )}

            {activeTab === 'answers' &&
              (answers.length === 0 ? (
                <p className="py-6 text-center text-[length:var(--fs-xs)] text-ink3">
                  No screening questions expected on this form.
                </p>
              ) : (
                <ul className="grid divide-y divide-[var(--jobs-hairline)]">
                  {answers.map((ans, i) => (
                    <li key={i} className="grid gap-1 py-2.5 first:pt-0">
                      <div className="flex items-start justify-between gap-2">
                        <span className="min-w-0 text-[length:var(--fs-xs)] font-medium text-ink">
                          {ans.question}
                        </span>
                        <span
                          className={cn(
                            'inline-flex shrink-0 items-center gap-1 text-[11px] font-medium',
                            ans.autoFill ? 'text-good' : 'text-warn',
                          )}
                          title={ans.autoFill ? 'Fills automatically' : 'Pauses for you to answer'}
                        >
                          {ans.autoFill ? (
                            <CheckIcon className="size-3" aria-hidden />
                          ) : (
                            <CirclePauseIcon className="size-3" aria-hidden />
                          )}
                          {ANSWER_SOURCE_LABELS[ans.source] ?? ans.source}
                          <span className="sr-only">
                            {ans.autoFill
                              ? ' · fills automatically'
                              : ' · pauses for you to answer'}
                          </span>
                        </span>
                      </div>
                      <p
                        className={cn(
                          'whitespace-pre-wrap text-[length:var(--fs-xs)]',
                          ans.source === 'none' ? 'text-ink3' : 'text-ink2',
                        )}
                      >
                        {ans.source === 'none' ? 'No answer yet' : ans.answer}
                      </p>
                    </li>
                  ))}
                </ul>
              ))}

            {activeTab === 'contact' && (
              <dl className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2">
                {Object.entries(data.contactMapping).map(([k, v]) => {
                  const value = contactValue(v);
                  return (
                    <div key={k} className="min-w-0">
                      <dt className="text-[11px] font-medium text-ink3">{k}</dt>
                      <dd
                        title={value.text}
                        className={cn(
                          'truncate text-[length:var(--fs-xs)] font-medium',
                          value.tone === 'warn'
                            ? 'text-warn'
                            : value.tone === 'muted'
                              ? 'text-ink3'
                              : 'text-ink',
                        )}
                      >
                        {value.text}
                      </dd>
                    </div>
                  );
                })}
              </dl>
            )}

            {activeTab === 'documents' && (
              <div className="grid gap-3">
                <section className="grid gap-1.5">
                  <h3 className="flex items-center gap-1.5 text-[length:var(--fs-xs)] font-semibold text-ink">
                    <FileTextIcon className="size-3.5 text-ink3" aria-hidden />
                    Résumé match
                  </h3>
                  <p className="text-[length:var(--fs-xs)] text-ink2">{data.tailoredResume}</p>
                  {data.matchedSkills?.length || data.missingSkills?.length ? (
                    <div className="flex flex-wrap items-center gap-1">
                      {(data.matchedSkills ?? []).slice(0, 8).map((s) => (
                        <span key={`m-${s}`} className={cn(APPLY_CHIP, 'bg-goodbg text-good')}>
                          <CheckIcon className="size-3" aria-hidden />
                          {s}
                        </span>
                      ))}
                      {(data.missingSkills ?? []).slice(0, 4).map((s) => (
                        <span
                          key={`g-${s}`}
                          className={cn(APPLY_CHIP, 'bg-warnbg text-warn')}
                          title="Gap"
                        >
                          {s}
                          <span className="sr-only"> (gap)</span>
                        </span>
                      ))}
                    </div>
                  ) : null}
                </section>
                <section className="grid gap-1.5 border-t border-[var(--jobs-hairline)] pt-3">
                  <h3 className="flex items-center gap-1.5 text-[length:var(--fs-xs)] font-semibold text-ink">
                    <FileTextIcon className="size-3.5 text-ink3" aria-hidden />
                    Cover letter
                  </h3>
                  <div className="max-h-40 overflow-y-auto whitespace-pre-wrap rounded-md bg-[var(--jobs-muted-fill)] px-2.5 py-2 text-[length:var(--fs-xs)] leading-relaxed text-ink2">
                    {data.coverLetterDraft}
                  </div>
                </section>
              </div>
            )}
          </>
        ) : null}
      </div>

      <div className="jobs-dialog__foot">
        <button tabIndex={0} type="button" onClick={onClose} className={APPLY_BTN_PRIMARY}>
          Done
        </button>
      </div>
    </PipelineDialog>
  );
}
