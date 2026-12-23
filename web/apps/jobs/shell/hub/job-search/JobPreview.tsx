import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  BookmarkMinusIcon,
  BookmarkPlusIcon,
  BotIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  ExternalLinkIcon,
  XIcon,
} from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { cn } from '@/lib/utils/cn';
import { salaryLabel } from '@jobs/lib/format';
import { isSafeHttpUrl } from '@jobs/lib/utils/url';
import { extractSkills } from '@jobs/shell/jobs/data/jobDigest';
import { jobEligibility } from '@jobs/shell/jobs/data/jobEligibility';
import { departmentLabel, seniorityLabel } from '@jobs/shell/jobs/data/jobLabels';
import {
  formatJobLocation,
  jobWorkMode,
  WORK_MODE_LABELS,
} from '@jobs/shell/jobs/data/jobLocation';
import { skillLabel } from '@jobs/shell/jobs/data/skillSpans';
import { useRegisterStudioInspector } from '@jobs/shell/studio/JobsStudioContext';
import { statusLabel } from '../applications/pipelineMeta';
import {
  companionCanOpenJob,
  encodeCompanionResumeId,
  isPlainPrimaryClick,
  openJobWithCompanion,
} from '../shared/companionCapabilities';
import { CompanyAvatar, fmtDate, ghostLabel, MatchRing, sourceLabel } from '../shared/hubUi';
import { useCompanionBridge } from '../shared/useCompanionBridge';
import type { JobCardProps, JobCardSignalVisibility } from './JobCard';
import { aiApplyEligible } from './JobCardMoreMenu';
import { jobLogoUrl } from './jobLogo';
import { displayMatchScore } from './matchExplain';

function DockedPreview({ children }: { children: ReactNode }) {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  useRegisterStudioInspector({
    id: 'job-search-preview',
    title: '',
    revision: 0,
    render: () => <div ref={setHost} />,
  });
  return host ? createPortal(children, host) : null;
}

type PreviewProps = Pick<
  JobCardProps,
  | 'job'
  | 'match'
  | 'application'
  | 'canSave'
  | 'guestSave'
  | 'onOpen'
  | 'onSave'
  | 'onUnsave'
  | 'onAIApply'
  | 'aiApplyProLocked'
> & {
  docked: boolean;
  index: number;
  count: number;
  signals: JobCardSignalVisibility;
  aiQueuedAppIds: ReadonlySet<string> | undefined;
  aiApplyingJobId: string | null;
  onNavigate: (index: number) => void;
  onClose: () => void;
};

function PreviewActions({
  job,
  application,
  onOpen,
  canSave,
  guestSave,
  onSave,
  onUnsave,
  onAIApply,
  aiApplyProLocked,
  aiQueuedAppIds,
  aiApplyingJobId,
}: PreviewProps) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const queued = application && aiQueuedAppIds?.has(application.id);
  const canRemove = application?.status === 'saved' && onUnsave;
  const save = async () => {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      const message =
        application && canRemove ? await canRemove(application.id) : await onSave(job.id);
      if (message) setError(message);
    } catch {
      setError('Could not update your tracker. Try again.');
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="flex flex-col gap-2 border-t border-edge pt-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <Button variant="primary" size="xs" onClick={() => onOpen(job.id)}>
          Full posting
        </Button>
        {canSave && (!application || canRemove) ? (
          <Button size="xs" loading={saving} onClick={() => void save()}>
            {!saving &&
              (canRemove ? (
                <BookmarkMinusIcon className="size-3.5" aria-hidden />
              ) : (
                <BookmarkPlusIcon className="size-3.5" aria-hidden />
              ))}
            {canRemove ? 'Unsave' : guestSave ? 'Save on device' : 'Save'}
          </Button>
        ) : null}
        {onAIApply && aiApplyEligible(job, application) && (
          <Button
            size="xs"
            loading={aiApplyingJobId === job.id}
            disabled={aiApplyingJobId !== null && aiApplyingJobId !== job.id}
            onClick={() => {
              if (aiApplyEligible(job, application)) void onAIApply(job);
              else setError(jobEligibility(job).reason);
            }}
          >
            {aiApplyingJobId !== job.id && <BotIcon className="size-3.5" aria-hidden />}
            {queued ? 'Wake AI Apply' : aiApplyProLocked ? 'AI Apply · Pro' : 'AI Apply'}
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-bad">
          {error}
        </p>
      )}
    </div>
  );
}

export function JobPreview(props: PreviewProps) {
  const { docked, job, index, count, onNavigate, onClose, application, signals } = props;
  const companion = useCompanionBridge();
  const match = signals.match ? props.match : null;
  const fit = signals.match
    ? displayMatchScore(
        match ?? {
          score: job.matchScore ?? 0,
          ...(job.matchVerdict ? { verdict: job.matchVerdict } : {}),
        },
      )
    : null;
  const eligibility = jobEligibility(job);
  const workMode = jobWorkMode(job);
  const location = formatJobLocation(job.location).label;
  const mode = workMode ? WORK_MODE_LABELS[workMode] : null;
  const pay = signals.salary ? salaryLabel(job) : null;
  const ghost =
    signals.ghostRisk && Number.isFinite(job.ghostScore) ? ghostLabel(job.ghostScore) : null;
  const skills = (
    match?.missingSkills.length
      ? match.missingSkills
      : match?.matchedSkills.length
        ? match.matchedSkills
        : extractSkills(`${job.title} ${job.department}`)
  ).slice(0, 5);
  const posted = job.postedAt && Date.parse(job.postedAt) <= Date.now() ? job.postedAt : null;
  const panel = (
    <aside
      aria-label="Quick job preview"
      className={cn(
        'min-w-0 flex-col gap-3 text-[length:var(--fs-xs)] text-ink2 [overflow-wrap:anywhere]',
        docked
          ? 'flex py-2'
          : 'jobs-card jobs-job-preview sticky top-[calc(var(--jobs-deck-h,0px)+0.75rem)] hidden p-3 xl:flex',
      )}
    >
      <div className="flex items-center justify-between gap-2 border-b border-edge pb-2">
        <span className="font-medium tabular-nums text-ink3">
          Quick preview · {index + 1} / {count}
        </span>
        <div className="flex items-center gap-1">
          <Button
            size="icon"
            variant="quiet"
            aria-label="Previous preview role"
            title="Previous preview role"
            disabled={index === 0}
            onClick={() => onNavigate(index - 1)}
          >
            <ChevronUpIcon className="size-3.5" aria-hidden />
          </Button>
          <Button
            size="icon"
            variant="quiet"
            aria-label="Next preview role"
            title="Next preview role"
            disabled={index + 1 >= count}
            onClick={() => onNavigate(index + 1)}
          >
            <ChevronDownIcon className="size-3.5" aria-hidden />
          </Button>
          <Button
            size="icon"
            variant="quiet"
            aria-label="Close preview"
            title="Close preview"
            onClick={onClose}
          >
            <XIcon className="size-3.5" aria-hidden />
          </Button>
        </div>
      </div>
      <div className="flex items-start gap-2.5">
        <CompanyAvatar
          name={job.companyName}
          logoUrl={jobLogoUrl(job)}
          slug={job.companySlug}
          className="size-9 shrink-0 rounded-theme"
        />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5" aria-live="polite" aria-atomic="true">
          <p>{job.companyName}</p>
          <h3 className="text-sm font-semibold leading-snug text-ink">{job.title}</h3>
          <p>
            {[
              ...new Set(
                [location, mode, job.seniority && seniorityLabel(job.seniority)].filter(Boolean),
              ),
            ].join(' · ')}
          </p>
        </div>
        {fit !== null && <MatchRing score={fit} size={34} />}
      </div>
      {(!eligibility.canApply || eligibility.category === 'evergreen') && (
        <div
          className="flex flex-col gap-1 rounded-theme border border-edge bg-panel2 p-2.5"
          role="status"
        >
          <strong className="font-medium text-ink">{eligibility.label}</strong>
          {eligibility.reason ? (
            <p>{eligibility.reason}</p>
          ) : !eligibility.canApply ? (
            <p>New applications are disabled.</p>
          ) : null}
        </div>
      )}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 border-t border-edge pt-3">
        {pay && (
          <>
            <dt className="text-ink3">Pay</dt>
            <dd className="font-medium tabular-nums text-ink" translate="no">
              {pay}
            </dd>
          </>
        )}
        {job.department && (
          <>
            <dt className="text-ink3">Team</dt>
            <dd>{departmentLabel(job.department)}</dd>
          </>
        )}
        <dt className="text-ink3">Source</dt>
        <dd>
          {eligibility.canApply &&
          job.applicationChannel !== 'internal' &&
          isSafeHttpUrl(job.applyUrl) ? (
            <a
              href={job.applyUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Open original posting on ${sourceLabel(job.source)} for ${job.title}`}
              className="inline-flex items-center gap-1 underline decoration-edge2 underline-offset-2 hover:text-ink"
              onClick={(event) => {
                if (!jobEligibility(job).canApply) {
                  event.preventDefault();
                  return;
                }
                if (
                  companionCanOpenJob(companion.state, job.applyUrl) &&
                  isPlainPrimaryClick(event)
                ) {
                  event.preventDefault();
                  void openJobWithCompanion(companion.openJob, job.applyUrl, {
                    jobId: job.id,
                    applicationId: application?.id,
                    title: job.title,
                    company: job.companyName,
                    employmentType: job.employmentType,
                    contractType: job.contractType,
                    resumeId: encodeCompanionResumeId(
                      application?.resumeId,
                      application?.resumeVariantId,
                    ),
                    tab: 'job',
                  });
                }
              }}
            >
              {sourceLabel(job.source)} <ExternalLinkIcon className="size-3 shrink-0" aria-hidden />
            </a>
          ) : (
            sourceLabel(job.source)
          )}
        </dd>
        {signals.freshness && (
          <>
            <dt className="text-ink3">Posted</dt>
            <dd>{posted ? <time dateTime={posted}>{fmtDate(posted)}</time> : 'Unknown'}</dd>
          </>
        )}
        {application && (
          <>
            <dt className="text-ink3">Tracker</dt>
            <dd>{statusLabel(application.status)}</dd>
          </>
        )}
        {ghost && (
          <>
            <dt className="text-ink3">Ghost signal</dt>
            <dd className="flex flex-col gap-0.5">
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden
                  className={cn(
                    'jobs-dot',
                    { low: 'jobs-dot--good', med: 'jobs-dot--warn', high: 'jobs-dot--bad' }[
                      ghost.level
                    ],
                  )}
                />
                {ghost.label}
              </span>
              <span className="text-ink3">
                An estimate from posting activity. Only the employer can confirm hiring.
              </span>
            </dd>
          </>
        )}
      </dl>
      {skills.length > 0 && (
        <section className="flex flex-col gap-1.5 border-t border-edge pt-3">
          <h4 className="font-medium text-ink">
            {match?.missingSkills.length
              ? 'Skills to review'
              : match?.matchedSkills.length
                ? 'Matching skills'
                : 'Role skills'}
          </h4>
          <div className="flex flex-wrap gap-1.5">
            {skills.map((skill) => (
              <span key={skill} className="jobs-tag">
                {skillLabel(skill)}
              </span>
            ))}
          </div>
        </section>
      )}
      <PreviewActions key={job.id} {...props} />
    </aside>
  );
  return docked ? <DockedPreview>{panel}</DockedPreview> : panel;
}
