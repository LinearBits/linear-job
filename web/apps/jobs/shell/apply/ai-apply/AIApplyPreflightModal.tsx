import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { Link } from 'react-router-dom';
import {
  AlertTriangleIcon,
  ArrowUpRightIcon,
  CheckCircle2Icon,
  Loader2Icon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  XCircleIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { countLabel } from '@/lib/utils/plural';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { PipelineDialog } from '@jobs/shell/pipeline/PipelineDialog';
import {
  companionConnectionIssue,
  companionReady,
} from '@jobs/shell/hub/shared/companionConnectionIssue';
import { useCompanionBridge } from '@jobs/shell/hub/shared/useCompanionBridge';
import {
  autofixAIApplyPreflight,
  checkReapplyConflicts,
  type ReapplyConflict,
} from '@jobs/shell/jobs/data/featuresApi';
import { APPLY_CHIP, APPLY_EYEBROW, ApplyErrorNotice } from '../applyUi';
import { getAIApplyPreflight, type PreflightResponse } from './aiApplyApi';
import { atsProviderLabel, errorText, idGroups } from './aiApplyHelpers';

interface AIApplyPreflightModalProps {
  isOpen: boolean;
  onClose: () => void;
  jobIds?: string[];
  applicationIds?: string[];
  onProceedToQueue?: () => void;
}

function verdict(data: PreflightResponse): {
  text: string;
  tone: string;
  icon: typeof CheckCircle2Icon;
} {
  if (data.blockers.length > 0) {
    return {
      text: `Fix ${countLabel(data.blockers.length, 'blocker')} before AI Apply sends anything`,
      tone: 'text-bad',
      icon: ShieldAlertIcon,
    };
  }
  if (data.warnings.length > 0) {
    return {
      text: `Ready, with ${countLabel(data.warnings.length, 'thing')} that may pause an application`,
      tone: 'text-warn',
      icon: AlertTriangleIcon,
    };
  }
  return { text: 'Ready to apply', tone: 'text-good', icon: CheckCircle2Icon };
}

export function AIApplyPreflightModal({
  isOpen,
  onClose,
  jobIds = [],
  applicationIds = [],
  onProceedToQueue,
}: AIApplyPreflightModalProps) {
  const { queryClient } = useAppRuntime();
  const { state: companion } = useCompanionBridge();
  const [attempt, setAttempt] = useState(0);
  const [autofixLoading, setAutofixLoading] = useState(false);
  const [autofixMessage, setAutofixMessage] = useState<string | null>(null);

  const jobKey = jobIds.join(',');
  const appKey = applicationIds.join(',');
  const stableJobIds = useMemo(() => (jobKey ? jobKey.split(',') : []), [jobKey]);
  const stableAppIds = useMemo(() => (appKey ? appKey.split(',') : []), [appKey]);
  const hasTargets = stableJobIds.length > 0 || stableAppIds.length > 0;

  const preflightQuery = useQuery(
    {
      queryKey: ['jobs', 'ai-apply', 'preflight', jobKey, appKey, attempt],
      enabled: isOpen,
      staleTime: 0,
      gcTime: 0,
      queryFn: () => getAIApplyPreflight(stableJobIds, stableAppIds),
    },
    queryClient,
  );
  const conflictsQuery = useQuery<ReapplyConflict[]>(
    {
      queryKey: ['jobs', 'ai-apply', 'reapply-conflicts', jobKey, appKey, attempt],
      enabled: isOpen && hasTargets,
      staleTime: 0,
      gcTime: 0,
      queryFn: async () => {
        const found: ReapplyConflict[] = [];
        for (const targets of [
          ...idGroups(stableJobIds).map((jobIds) => ({ jobIds, applicationIds: [] })),
          ...idGroups(stableAppIds).map((applicationIds) => ({ jobIds: [], applicationIds })),
        ]) {
          const res = await checkReapplyConflicts(targets);
          if (!res.ok) throw new Error(res.error || 'Could not check earlier applications.');
          found.push(...(res.data?.conflicts ?? []));
        }
        return found;
      },
    },
    queryClient,
  );

  // A reopened dialog never acts on the last check while the new one loads.
  const loading = isOpen && (preflightQuery.isPending || preflightQuery.isFetching);
  const serverData = isOpen && !preflightQuery.isFetching ? (preflightQuery.data ?? null) : null;
  const error =
    isOpen && !loading && preflightQuery.error
      ? errorText(preflightQuery.error, 'Could not run the pre-flight check. Try again.')
      : null;
  const conflicts =
    isOpen && hasTargets && !conflictsQuery.isFetching ? (conflictsQuery.data ?? []) : [];

  const handleAutofixResumes = async () => {
    if (autofixLoading || stableAppIds.length === 0) return;
    setAutofixLoading(true);
    setAutofixMessage(null);
    try {
      let assigned = 0;
      let missing = 0;
      for (const applicationIds of idGroups(stableAppIds)) {
        const res = await autofixAIApplyPreflight({ applicationIds });
        if (!res.ok) {
          setAutofixMessage(res.error || 'Could not auto-assign résumés.');
          if (assigned > 0) setAttempt((n) => n + 1);
          return;
        }
        assigned += res.data?.assignedCount ?? 0;
        missing += res.data?.stillMissing?.length ?? 0;
      }
      setAutofixMessage(
        assigned > 0
          ? `Assigned best matching résumé to ${countLabel(assigned, 'application')}${missing > 0 ? ` (${missing} still need a résumé)` : ''}.`
          : missing > 0
            ? 'No matching résumé available yet — upload one in Résumé Studio.'
            : 'All queued applications already have a résumé assigned.',
      );
      setAttempt((n) => n + 1);
    } catch {
      setAutofixMessage('Could not auto-assign résumés.');
    } finally {
      setAutofixLoading(false);
    }
  };

  const companionIssue = companionReady(companion) ? null : companionConnectionIssue(companion);
  const runnerProblem = companionIssue
    ? `${companionIssue.title}. ${companionIssue.detail}`
    : !companion.connected
      ? 'Connect Companion in this browser before starting applications.'
      : companion.aiApplyEnabled !== true
        ? 'Enable the browser runner in Automation before starting applications.'
        : '';
  const data = useMemo<PreflightResponse | null>(() => {
    if (!serverData || !serverData.targetSummary?.browserCount) return serverData;
    const passed = !runnerProblem;
    const detail = runnerProblem || 'Connected and enabled in this browser';
    // The live check below supersedes the server's "extension not connected"
    // warning: the same problem must not read as both a blocker and a warning.
    const supersedes = (check: { id: string; passed: boolean }) =>
      !passed && check.id === 'runner-connected' && !check.passed;
    const superseded = serverData.checks.some(supersedes);
    const checks = [
      ...serverData.checks.filter((check) => !supersedes(check)),
      {
        id: 'live-browser-runner',
        category: 'Automation',
        label: 'Live browser runner',
        passed,
        detail,
        severity: 'blocker' as const,
      },
    ];
    return {
      ...serverData,
      checks,
      ready: serverData.ready && passed,
      score: Math.min(
        serverData.score,
        Math.round((100 * checks.filter((check) => check.passed).length) / checks.length),
      ),
      blockers: passed ? serverData.blockers : [...serverData.blockers, detail],
      warnings: superseded
        ? serverData.warnings.filter((warning) => !/jobs? companion extension/i.test(warning))
        : serverData.warnings,
    };
  }, [serverData, runnerProblem]);

  if (!isOpen) return null;

  const failing = data?.checks.filter((check) => !check.passed) ?? [];
  const passing = data?.checks.filter((check) => check.passed) ?? [];
  const summary = data ? verdict(data) : null;

  return (
    <PipelineDialog
      title="Pre-flight check"
      description="What employer forms will ask for, checked before anything is sent."
      icon={ShieldCheckIcon}
      hue="indigo"
      loading={loading || autofixLoading}
      onClose={onClose}
      className="max-w-2xl"
    >
      <div className="jobs-dialog__body grid max-h-[65vh] content-start gap-3 overflow-y-auto">
        {loading ? (
          <div
            role="status"
            className="flex items-center justify-center gap-2 py-10 text-[length:var(--fs-xs)] text-ink3"
          >
            <Loader2Icon className="size-4 animate-spin text-ink3" aria-hidden />
            Checking your profile, résumé and saved answers…
          </div>
        ) : error ? (
          <ApplyErrorNotice
            title="Pre-flight check failed"
            description={error}
            onRetry={() => setAttempt((n) => n + 1)}
          />
        ) : data && summary ? (
          <>
            <section
              aria-label="Readiness"
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5"
            >
              {/* The verdict and the real check count; no made-up readiness percentage or time. */}
              <div className="flex min-w-0 items-center gap-2">
                <summary.icon className={cn('size-4 shrink-0', summary.tone)} aria-hidden />
                <p className="min-w-0 text-[length:var(--fs-xs)] font-semibold text-ink">
                  {summary.text}
                  <span className="ml-1.5 font-normal tabular-nums text-ink3">
                    {passing.length} of {data.checks.length} checks passed
                  </span>
                </p>
              </div>
              <dl className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] tabular-nums text-ink3">
                {data.targetJobs > 0 ? (
                  <div className="flex gap-1">
                    <dt>Queued jobs</dt>
                    <dd className="font-medium text-ink">{data.targetJobs}</dd>
                  </div>
                ) : null}
                {data.creditsBalance !== undefined ? (
                  <div className="flex gap-1">
                    <dt>Credits</dt>
                    <dd className="font-medium text-ink">{data.creditsBalance}</dd>
                  </div>
                ) : null}
              </dl>
              <p className="w-full text-[12px] text-ink3">
                Employer forms may still ask for documents, answers or your review.
              </p>
            </section>
            {data.targetSummary &&
            (data.targetSummary.inspected ?? data.targetSummary.total) > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className={cn(APPLY_EYEBROW, 'mr-0.5')}>Sends through</span>
                {data.targetSummary.browserCount > 0 ? (
                  <span className={APPLY_CHIP}>Browser · {data.targetSummary.browserCount}</span>
                ) : null}
                {data.targetSummary.emailCount > 0 ? (
                  <span className={APPLY_CHIP}>Email · {data.targetSummary.emailCount}</span>
                ) : null}
                {data.targetSummary.providers
                  .map(atsProviderLabel)
                  .filter(Boolean)
                  .map((label) => (
                    <span key={label} className={APPLY_CHIP}>
                      {label}
                    </span>
                  ))}
                {(data.targetSummary.inspected ?? data.targetSummary.total) <
                data.targetSummary.total ? (
                  <span className="text-[12px] tabular-nums text-ink3">
                    From the first {data.targetSummary.inspected} of {data.targetSummary.total}
                  </span>
                ) : null}
              </div>
            ) : null}

            {data.blockers.length > 0 ? (
              <section aria-label="Blockers" className="px-0.5">
                <h3 className="flex items-center gap-1.5 text-[length:var(--fs-xs)] font-semibold text-bad">
                  <ShieldAlertIcon className="size-3.5" aria-hidden />
                  Fix first · {data.blockers.length}
                </h3>
                <ul className="mt-1.5 grid gap-1 text-[12px] text-ink2">
                  {data.blockers.map((blocker) => (
                    <li key={blocker} className="flex gap-1.5">
                      <XCircleIcon className="mt-0.5 size-3 shrink-0 text-bad" aria-hidden />
                      {blocker}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {data.warnings.length > 0 ? (
              <section aria-label="Warnings" className="px-0.5">
                <h3 className="flex items-center gap-1.5 text-[length:var(--fs-xs)] font-semibold text-warn">
                  <AlertTriangleIcon className="size-3.5" aria-hidden />
                  May pause an application · {data.warnings.length}
                </h3>
                <ul className="mt-1.5 grid gap-1 text-[12px] text-ink2">
                  {data.warnings.map((warning) => (
                    <li key={warning} className="flex gap-1.5">
                      <AlertTriangleIcon className="mt-0.5 size-3 shrink-0 text-warn" aria-hidden />
                      {warning}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {conflicts.length > 0 ? (
              <section aria-label="Re-apply cooldown warnings" className="px-0.5">
                <h3 className="flex items-center gap-1.5 text-[length:var(--fs-xs)] font-semibold text-warn">
                  <AlertTriangleIcon className="size-3.5" aria-hidden />
                  Re-apply cooldown detected · {conflicts.length}
                </h3>
                <ul className="mt-1.5 grid gap-1 text-[12px] text-ink2">
                  {conflicts.map((conflict) => (
                    <li key={`${conflict.targetId}:${conflict.priorApplicationId}`}>
                      <span className="font-medium text-ink">
                        {conflict.title || conflict.company}
                      </span>
                      {' · '}
                      Applied earlier ({conflict.priorStatus}) · {conflict.daysRemaining}d remaining
                      in cooldown
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {isOpen && hasTargets && conflictsQuery.isError && !conflictsQuery.isFetching ? (
              <p role="status" className="text-[12px] text-warn">
                Could not check whether you applied to these employers recently. AI Apply still
                checks before it sends.
              </p>
            ) : null}

            {autofixMessage ? (
              <p role="status" className="text-[12px] text-ink2">
                {autofixMessage}
              </p>
            ) : null}

            <details
              aria-label="Checks"
              className="group grid gap-1.5 border-t border-[var(--jobs-hairline)] pt-2.5"
            >
              <summary
                className={cn(
                  APPLY_EYEBROW,
                  'cursor-pointer list-none hover:text-ink [&::-webkit-details-marker]:hidden',
                )}
              >
                All {countLabel(data.checks.length, 'check')}
              </summary>
              <ul className="mt-1.5 grid gap-x-4 gap-y-2 sm:grid-cols-2">
                {[...failing, ...passing].map((check) => (
                  <li key={check.id} className="flex items-start gap-2">
                    {check.passed ? (
                      <CheckCircle2Icon
                        className="mt-0.5 size-3.5 shrink-0 text-good"
                        aria-hidden
                      />
                    ) : (
                      <AlertTriangleIcon
                        className={cn(
                          'mt-0.5 size-3.5 shrink-0',
                          check.severity === 'blocker' ? 'text-bad' : 'text-warn',
                        )}
                        aria-hidden
                      />
                    )}
                    <div className="min-w-0">
                      <p className="text-[length:var(--fs-xs)] font-medium text-ink">
                        {check.label}
                        <span className="sr-only">
                          {check.passed ? ' (passed)' : ' (not ready)'}
                        </span>
                      </p>
                      <p className="break-words text-[12px] leading-4 text-ink3">{check.detail}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </details>
          </>
        ) : null}
      </div>
      <div className="jobs-dialog__foot justify-between">
        <div className="flex flex-wrap items-center gap-3 text-[12px]">
          <Link
            to={JOBS_PATHS.applyProfile}
            onClick={onClose}
            className="inline-flex items-center gap-0.5 font-medium text-ink2 hover:text-ink hover:underline"
          >
            Profile and answers
            <ArrowUpRightIcon className="size-3" aria-hidden />
          </Link>
          <Link
            to={JOBS_PATHS.resumes}
            onClick={onClose}
            className="inline-flex items-center gap-0.5 font-medium text-ink2 hover:text-ink hover:underline"
          >
            Résumés
            <ArrowUpRightIcon className="size-3" aria-hidden />
          </Link>
        </div>
        <div className="flex items-center gap-2">
          {stableAppIds.length > 0 ? (
            <button
              tabIndex={autofixLoading || loading ? -1 : 0}
              type="button"
              onClick={() => void handleAutofixResumes()}
              disabled={autofixLoading || loading}
              className="jobs-btn-soft"
            >
              {autofixLoading ? (
                <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
              ) : null}
              Auto-assign best résumés
            </button>
          ) : null}
          <button tabIndex={0} type="button" onClick={onClose} className="jobs-btn-soft">
            Close
          </button>
          {onProceedToQueue ? (
            <button
              tabIndex={0}
              type="button"
              disabled={data ? !data.ready : true}
              onClick={() => {
                onProceedToQueue();
                onClose();
              }}
              className="jobs-btn-hue"
            >
              Queue applications
            </button>
          ) : null}
        </div>
      </div>
    </PipelineDialog>
  );
}
