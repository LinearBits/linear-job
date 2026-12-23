import { useEffect, useRef, useState } from 'react';
import {
  BriefcaseBusinessIcon,
  ListChecksIcon,
  ShieldCheckIcon,
  CircleDollarSignIcon,
  Clock3Icon,
  GhostIcon,
  GitCompareArrowsIcon,
  GlobeIcon,
  LaptopIcon,
  MapPinIcon,
  SparklesIcon,
  TrophyIcon,
  XIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { JobsDialogHeader } from '@jobs/design/components/JobsDialogHeader';
import {
  formatJobLocation,
  primaryCountry,
  jobWorkMode,
  WORK_MODE_LABELS,
} from '@jobs/shell/jobs/data/jobLocation';
import { jobEligibility } from '@jobs/shell/jobs/data/jobEligibility';
import { employmentTypeLabel, contractTypeLabel } from '@jobs/shell/jobs/data/jobLabels';
import { comparisonModel, type ComparePriority } from './comparisonModel';
import type { Application, JobSummary, MatchMap } from '@jobs/shell/jobs/data/jobsApi';
import { statusLabel } from '../applications/pipelineMeta';
import { CompanyAvatar, ghostLabel } from '../shared/hubUi';
import { useCompanionBridge } from '../shared/useCompanionBridge';
import { useFocusTrap } from '@/lib/utils/useFocusTrap';
import { useBodyScrollLock } from '@/lib/utils/useBodyScrollLock';
import { CompareActionsRow, CompareRow, GHOST_TONE, ageLabel } from './JobCompareParts';
import '../shared/jobSearch.css';

export function JobCompareDialog({
  jobs,
  matches,
  applicationsByJob,
  canSave,
  onClose,
  onRemove,
  onOpen,
  onSave,
}: {
  jobs: JobSummary[];
  matches: MatchMap;
  applicationsByJob: Map<string, Application>;
  canSave: boolean;
  onClose: () => void;
  onRemove: (id: string) => void;
  onOpen: (id: string) => void;
  onSave: (jobId: string) => Promise<string | null>;
}) {
  const companion = useCompanionBridge();
  const [saving, setSaving] = useState<Set<string>>(new Set());
  const [priority, setPriority] = useState<ComparePriority>('overall');
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const refresh = () => setNow(Date.now());
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener('focus', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, []);
  const [saveErrors, setSaveErrors] = useState<Record<string, string>>({});
  const dialogRef = useRef<HTMLDivElement>(null);
  // Learn's trap: focus lands on Close, Tab stays inside, Escape closes, and
  // focus returns to whatever opened the comparison.
  useFocusTrap(true, dialogRef, {
    onEscape: onClose,
    initialFocusSelector: '.jobs-dialog__head button[aria-label="Close"]',
  });
  useBodyScrollLock(true);

  const {
    bestMatchId,
    topPayId,
    lowestGhostId,
    freshestId,
    available,
    criteria,
    selected,
    salaries,
    payMismatch,
    fitOf,
    eligible,
    decisionLeader,
  } = comparisonModel(jobs, matches, applicationsByJob, priority, now);
  const hasDistinctGhost = new Set(jobs.map((j) => Math.round(j.ghostScore))).size > 1;
  const hasPay = jobs.some((job) => salaries.get(job.id));
  const hasScores = jobs.some((job) => fitOf(job.id) != null);
  const showEligibility = jobs.some(
    (job) => !eligible(job) || jobEligibility(job, now).category === 'evergreen',
  );
  const cols = `7.5rem repeat(${jobs.length}, minmax(12rem, 1fr))`;

  const handleSave = async (id: string) => {
    if (saving.has(id)) return;
    setSaving((prev) => new Set(prev).add(id));
    let err: string | null;
    try {
      err = await onSave(id);
    } catch {
      err = 'Could not save this job. Try again.';
    } finally {
      setSaving((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
    setSaveErrors((prev) => {
      const next = { ...prev };
      if (err) next[id] = err;
      else delete next[id];
      return next;
    });
  };

  const handleOpen = (id: string) => {
    onOpen(id);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
      <button
        tabIndex={0}
        type="button"
        aria-label="Close comparison"
        onClick={onClose}
        className="jobs-dialog-backdrop absolute inset-0"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="job-compare-title"
        tabIndex={-1}
        className="jobs-dialog relative flex max-h-[90dvh] w-full max-w-6xl flex-col overflow-hidden outline-none"
      >
        <JobsDialogHeader
          titleId="job-compare-title"
          title={`Compare ${jobs.length} jobs`}
          icon={GitCompareArrowsIcon}
          onClose={onClose}
        />

        {available.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-edge px-3 py-2 text-[length:var(--fs-xs)] text-ink2">
            {decisionLeader ? (
              <div
                data-testid="job-compare-decision-summary"
                className="flex min-w-0 flex-1 basis-60 items-center gap-2"
              >
                <TrophyIcon className="h-4 w-4 shrink-0 text-good" aria-hidden />
                <div className="min-w-0">
                  <button
                    tabIndex={0}
                    type="button"
                    onClick={() => handleOpen(decisionLeader.job.id)}
                    className="line-clamp-2 text-left font-semibold text-ink hover:underline"
                  >
                    {decisionLeader.job.title} · {decisionLeader.job.companyName}
                  </button>
                  <p className="text-ink2">{decisionLeader.reasons.join(' · ')}</p>
                </div>
              </div>
            ) : (
              <span className="text-ink2">No single role leads overall.</span>
            )}
            {available.length > 1 ? (
              <label className="inline-flex items-center gap-2 text-ink2">
                Prioritize
                <select
                  className="h-8 max-w-44 rounded-md border border-edge bg-panel px-2 text-ink"
                  value={selected}
                  onChange={(e) => setPriority(e.target.value as ComparePriority)}
                >
                  <option value="overall">Overall</option>
                  {available.map((key) => (
                    <option key={key} value={key}>
                      {criteria[key]}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>
        ) : null}
        {payMismatch ? (
          <p className="border-b border-edge px-3 py-2 text-[length:var(--fs-xs)] text-ink2">
            Pay stays in the original units. Ranking requires the same currency and pay period.
          </p>
        ) : null}

        <p
          id="job-compare-scroll-help"
          className="border-b border-edge px-3 py-1.5 text-[length:var(--fs-xs)] text-ink3 lg:sr-only"
        >
          Scroll sideways to see every role.
        </p>
        <div
          role="region"
          aria-label="Comparison details"
          aria-describedby="job-compare-scroll-help"
          tabIndex={0}
          className="min-h-0 flex-1 overflow-auto overscroll-contain focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
        >
          <div
            className="grid"
            style={{ gridTemplateColumns: cols, minWidth: `calc(7.5rem + ${jobs.length} * 12rem)` }}
          >
            {/* header row */}
            <div className="sticky start-0 top-0 z-20 border-b border-edge bg-panel px-3 py-2.5" />
            {jobs.map((job) => (
              <div
                key={job.id}
                className="sticky top-0 z-10 flex min-w-0 items-start gap-2.5 border-b border-s border-edge bg-panel px-3 py-2.5"
              >
                <CompanyAvatar
                  name={job.companyName}
                  logoUrl={job.companyLogoUrl}
                  slug={job.companySlug}
                  className="h-8 w-8 rounded-lg"
                />
                <div className="min-w-0 flex-1">
                  <button
                    tabIndex={0}
                    type="button"
                    onClick={() => handleOpen(job.id)}
                    className="line-clamp-2 max-w-full text-left text-[length:var(--fs-sm)] font-semibold leading-snug text-ink hover:underline hover:underline-offset-2"
                    title={job.title}
                  >
                    {job.title}
                  </button>
                  <p className="mt-0.5 truncate text-[length:var(--fs-xs)] text-ink3">
                    {job.companyName}
                  </p>
                </div>
                <button
                  tabIndex={0}
                  type="button"
                  onClick={() => onRemove(job.id)}
                  aria-label={`Remove ${job.title} from comparison`}
                  className="grid size-7 shrink-0 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
                >
                  <XIcon className="h-3.5 w-3.5" aria-hidden />
                </button>
              </div>
            ))}

            {showEligibility ? (
              <CompareRow
                label="Applications"
                icon={ShieldCheckIcon}
                jobs={jobs}
                render={(job) => {
                  const eligibility = jobEligibility(job, now);
                  const application = applicationsByJob.get(job.id);
                  return !eligibility.canApply ? (
                    <span className="text-warn">
                      {eligibility.label}
                      <span className="mt-1 block text-[length:var(--fs-xs)] text-ink2">
                        {eligibility.reason}
                      </span>
                    </span>
                  ) : application && application.status !== 'saved' ? (
                    <span>{statusLabel(application.status)}</span>
                  ) : (
                    <span className="text-good">
                      {eligibility.category === 'evergreen' ? eligibility.label : 'Open'}
                    </span>
                  );
                }}
              />
            ) : null}
            <CompareRow
              label="Location"
              icon={MapPinIcon}
              jobs={jobs}
              render={(job) => {
                const loc = formatJobLocation(job.location);
                const country = primaryCountry(job.location);
                const showCountry = Boolean(country);
                return (
                  <span className="min-w-0 truncate" title={loc.places.join(' · ') || undefined}>
                    {loc.label || (showCountry ? '' : '—')}
                    {showCountry ? (
                      <span className="text-ink3">{loc.label ? ` · ${country}` : country}</span>
                    ) : null}
                  </span>
                );
              }}
            />
            {jobs.some((job) => jobWorkMode(job) != null) ? (
              <CompareRow
                label="Workplace"
                icon={LaptopIcon}
                jobs={jobs}
                render={(job) => {
                  const mode = jobWorkMode(job);
                  return mode ? (
                    <span
                      className={cn(
                        'inline-flex items-center gap-1',
                        mode === 'remote' && 'text-ink',
                      )}
                    >
                      {mode === 'remote' ? <GlobeIcon className="h-3 w-3" aria-hidden /> : null}
                      {WORK_MODE_LABELS[mode]}
                    </span>
                  ) : (
                    <span className="text-ink3">Not stated</span>
                  );
                }}
              />
            ) : null}
            {jobs.some((job) => job.employmentType || job.contractType) ? (
              <CompareRow
                label="Job type"
                icon={BriefcaseBusinessIcon}
                jobs={jobs}
                render={(job) => (
                  <span>
                    {[
                      job.employmentType && employmentTypeLabel(job.employmentType),
                      job.contractType && contractTypeLabel(job.contractType),
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'Not stated'}
                  </span>
                )}
              />
            ) : null}
            {hasPay ? (
              <CompareRow
                label="Pay"
                icon={CircleDollarSignIcon}
                jobs={jobs}
                bestId={topPayId}
                bestHint="Highest pay ceiling"
                render={(job) => {
                  const comp = salaries.get(job.id);
                  return comp ? (
                    <span className="font-semibold tabular-nums text-ink">
                      {comp.headline}
                      <span className="ml-1 text-[length:var(--fs-xs)] font-medium text-ink3">
                        {comp.unitShort}
                        {payMismatch
                          ? ' · ' + (comp.currency?.toUpperCase() ?? 'Currency unknown')
                          : ''}
                      </span>
                    </span>
                  ) : (
                    <span className="text-ink3">Not stated</span>
                  );
                }}
              />
            ) : null}
            {hasDistinctGhost ? (
              <CompareRow
                label="Ghost risk"
                icon={GhostIcon}
                jobs={jobs}
                bestId={lowestGhostId}
                bestHint="Lowest ghost risk"
                render={(job) => {
                  const g = ghostLabel(job.ghostScore);
                  return (
                    <span className={cn('font-semibold tabular-nums', GHOST_TONE[g.level])}>
                      {Math.round(job.ghostScore)}/100 · {g.label}
                    </span>
                  );
                }}
              />
            ) : null}
            <CompareRow
              label="Posted"
              icon={Clock3Icon}
              jobs={jobs}
              bestId={freshestId}
              bestHint="Most recently posted"
              render={(job) =>
                job.postedAt && Date.parse(job.postedAt) <= now ? (
                  <span>
                    {ageLabel(job.postedAt) === 'today' ? 'Today' : ageLabel(job.postedAt)}
                  </span>
                ) : (
                  <span className="text-ink3">First seen {ageLabel(job.firstSeenAt)}</span>
                )
              }
            />
            {hasScores ? (
              <CompareRow
                label="Résumé fit"
                icon={SparklesIcon}
                jobs={jobs}
                bestId={bestMatchId}
                bestHint="Best résumé fit"
                render={(job) => {
                  const m = matches[job.id];
                  const fit = fitOf(job.id);
                  return m && fit != null ? (
                    <span className="font-semibold text-ink">
                      {fit}%
                      {m.matchedSkills?.length ? (
                        <span className="ml-1 text-[length:var(--fs-2xs)] font-normal text-ink3">
                          ({m.matchedSkills.length} matched)
                        </span>
                      ) : null}
                    </span>
                  ) : (
                    <span className="text-ink3">Not scored</span>
                  );
                }}
              />
            ) : null}

            {jobs.some((job) => fitOf(job.id) != null && matches[job.id]?.missingSkills?.length) ? (
              <CompareRow
                label="Skills to check"
                icon={ListChecksIcon}
                jobs={jobs}
                render={(job) => {
                  const match = matches[job.id];
                  if (!match || fitOf(job.id) == null)
                    return <span className="text-ink3">No skill comparison</span>;
                  const missing = match.missingSkills ?? [];
                  return missing.length ? (
                    <span className="flex min-w-0 flex-wrap gap-1">
                      {[...new Set(missing)].map((skill) => (
                        <span
                          key={skill}
                          className="rounded bg-[var(--jobs-muted-fill)] px-1.5 py-0.5 text-[length:var(--fs-xs)] wrap-anywhere"
                        >
                          {skill}
                        </span>
                      ))}
                    </span>
                  ) : (
                    <span>None flagged</span>
                  );
                }}
              />
            ) : null}
            <CompareActionsRow
              jobs={jobs}
              applicationsByJob={applicationsByJob}
              canSave={canSave}
              saving={saving}
              saveErrors={saveErrors}
              eligible={eligible}
              companion={companion}
              onSave={(id) => void handleSave(id)}
              onRefreshNow={() => setNow(Date.now())}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
