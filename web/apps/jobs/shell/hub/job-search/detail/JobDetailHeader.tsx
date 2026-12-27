import {
  BookmarkPlusIcon,
  CalendarPlusIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  ExternalLinkIcon,
  KeyboardIcon,
  Link2Icon,
  Loader2Icon,
  MapPinIcon,
  MessagesSquareIcon,
  PanelRightOpenIcon,
  PenLineIcon,
  ThumbsDownIcon,
  Wand2Icon,
  XIcon,
  XCircleIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type {
  Application,
  ApplicationStatus,
  JobDetail,
  JobMatch,
  JobSummary,
} from '@jobs/shell/jobs/data/jobsApi';
import { departmentLabel } from '@jobs/shell/jobs/data/jobLabels';
import { WORK_MODE_LABELS, type JobWorkMode } from '@jobs/shell/jobs/data/jobLocation';
import { CompanyHoverTrigger } from '@jobs/shell/jobs/company/CompanyPopover';
import { APPLICATION_STATUSES, statusLabel } from '../../applications/pipelineMeta';
import { MenuItem, MoreMenu } from '../../shared/JobsCondense';
import { isPlainPrimaryClick } from '../../shared/companionCapabilities';
import { useAuthOptional } from '@/platform/session/authContext';
import { openAuthDialog } from '@/platform/session/authDialogStore';
import { CompanyAvatar, MatchRing, sourceLabel } from '../../shared/hubUi';
import type { AtsInfo } from '../atsTargeting';
import { jobAccent } from '../JobRoleArt';
import { HEAD_BTN, HEAD_CHIP, HEAD_ICON_BTN, PRIMARY_BTN, STEP_BTN } from './jobDetailHelpers';

export interface JobDetailHeaderProps {
  job: JobDetail;
  headingId: string;
  scoredMatch: JobMatch | null;
  fitScore: number | null;
  position: { index: number; total: number } | null;
  canStepPrev: boolean;
  canStepNext: boolean;
  onStep: ((direction: 1 | -1) => void) | undefined;
  linkCopied: boolean;
  onCopyJobLink: () => void;
  onClose: () => void;
  eligibility: { category: string; canApply: boolean; label: string; reason?: string } | null;
  pay: { label: string | null; title: string } | null;
  workMode: JobWorkMode | null;
  location: { label: string; places: string[] };
  country: string;
  detectedAts: AtsInfo | null;
  application: Application | null;
  pendingStatus: ApplicationStatus | null;
  onMove: (status: ApplicationStatus) => void;
  canWrite: boolean;
  guestSave: boolean;
  saving: boolean;
  onSave: () => void;
  tailoring: boolean;
  activeResumeId: string | null;
  onTailor: () => void;
  copyFlash: 'ok' | 'err' | null;
  onCopyBrief: () => void;
  onOpenCompose: () => void;
  onPrepareInterview: (job: JobSummary) => void;
  onScheduleMeeting: ((job: JobSummary) => void) | undefined;
  canOpenWithCompanion: boolean;
  onOpenWithCompanion: () => void;
  onNotInterested: ((job: JobSummary) => void) | undefined;
  shortcutsOpen: boolean;
  shortcutsId: string;
  dialogShortcuts: Array<{ keys: string[]; label: string }>;
  onToggleShortcuts: () => void;
  canOpenPosting: boolean;
}

/** Sticky top chrome for the job detail dialog: identity, metadata chips, stepper, and primary actions. */
export function JobDetailHeader({
  job,
  headingId,
  scoredMatch,
  fitScore,
  position,
  canStepPrev,
  canStepNext,
  onStep,
  linkCopied,
  onCopyJobLink,
  onClose,
  eligibility,
  pay,
  workMode,
  location,
  country,
  detectedAts,
  application,
  pendingStatus,
  onMove,
  canWrite,
  guestSave,
  saving,
  onSave,
  tailoring,
  activeResumeId,
  onTailor,
  copyFlash,
  onCopyBrief,
  onOpenCompose,
  onPrepareInterview,
  onScheduleMeeting,
  canOpenWithCompanion,
  onOpenWithCompanion,
  onNotInterested,
  shortcutsOpen,
  shortcutsId,
  dialogShortcuts,
  onToggleShortcuts,
  canOpenPosting,
}: JobDetailHeaderProps) {
  const auth = useAuthOptional();
  const signedOut =
    !canWrite && Boolean(auth?.configured) && !auth?.loading && (!auth?.userId || auth.isAnonymous);
  const internal = job.applicationChannel === 'internal';
  return (
    <div
      data-hue={jobAccent(job)}
      className="jobs-job-dialog__head shrink-0 border-b border-edge px-4 pb-3 pt-3 sm:px-5"
    >
      <div className="flex items-start gap-3">
        <div className="shrink-0 max-sm:hidden">
          <CompanyHoverTrigger
            companyId={job.companyId}
            companySlug={job.companySlug}
            name={job.companyName}
            logoUrl={job.companyLogoUrl}
          >
            <CompanyAvatar
              name={job.companyName}
              logoUrl={job.companyLogoUrl}
              slug={job.companySlug}
              className="h-10 w-10 rounded-lg"
              initialsClassName="text-sm"
            />
          </CompanyHoverTrigger>
        </div>
        <div className="min-w-0 flex-1">
          <CompanyHoverTrigger
            companyId={job.companyId}
            companySlug={job.companySlug}
            name={job.companyName}
            logoUrl={job.companyLogoUrl}
          >
            <span className="text-[length:var(--fs-xs)] font-medium text-ink2">
              {job.companyName}
            </span>
          </CompanyHoverTrigger>
          <h2
            id={headingId}
            className="text-lg font-semibold leading-snug tracking-[-0.015em] text-ink sm:text-xl"
          >
            {job.title}
          </h2>
        </div>
        {scoredMatch && fitScore != null && (
          <div
            className="hidden shrink-0 items-center gap-2 self-center md:flex"
            title={scoredMatch.verdict ?? `${fitScore}% skill match`}
          >
            <span className="whitespace-nowrap text-[length:var(--fs-2xs)] text-ink3">
              Résumé fit
            </span>
            <MatchRing score={fitScore} size={34} />
          </div>
        )}
        <div className="-mr-1.5 -mt-0.5 flex shrink-0 items-center gap-0.5">
          {position && onStep && (
            <div
              role="group"
              aria-label="Browse results"
              className="mr-1 flex items-center border-r border-edge pr-1"
            >
              <button
                tabIndex={!canStepPrev ? -1 : 0}
                type="button"
                onClick={() => onStep(-1)}
                disabled={!canStepPrev}
                aria-label="Previous role"
                aria-keyshortcuts="ArrowLeft k"
                title="Previous role (← or k)"
                className={STEP_BTN}
              >
                <ChevronLeftIcon className="h-4 w-4" aria-hidden />
              </button>
              <span className="min-w-[3.25rem] whitespace-nowrap text-center text-[length:var(--fs-xs)] tabular-nums text-ink3 max-sm:hidden">
                {position.index + 1} of {position.total}
              </span>
              <button
                tabIndex={!canStepNext ? -1 : 0}
                type="button"
                onClick={() => onStep(1)}
                disabled={!canStepNext}
                aria-label="Next role"
                aria-keyshortcuts="ArrowRight j"
                title="Next role (→ or j)"
                className={STEP_BTN}
              >
                <ChevronRightIcon className="h-4 w-4" aria-hidden />
              </button>
            </div>
          )}
          <button
            tabIndex={0}
            type="button"
            onClick={onCopyJobLink}
            aria-label={linkCopied ? 'Link copied' : 'Copy job link'}
            title="Copy direct link"
            className={HEAD_ICON_BTN}
          >
            {linkCopied ? (
              <CheckIcon className="h-4 w-4 text-good" aria-hidden />
            ) : (
              <Link2Icon className="h-4 w-4" aria-hidden />
            )}
          </button>
          <button
            tabIndex={0}
            type="button"
            onClick={onClose}
            aria-label="Close"
            className={HEAD_ICON_BTN}
          >
            <XIcon className="h-[18px] w-[18px]" aria-hidden />
          </button>
        </div>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          {eligibility && eligibility.category !== 'current' && (
            <span className={HEAD_CHIP} title={eligibility.reason}>
              <span
                className={cn(
                  'jobs-dot',
                  eligibility.category === 'evergreen'
                    ? 'jobs-dot--good'
                    : eligibility.canApply
                      ? 'jobs-dot--warn'
                      : 'jobs-dot--bad',
                )}
                aria-hidden
              />
              {eligibility.label}
            </span>
          )}
          {pay && (
            <span
              className={cn(HEAD_CHIP, 'jobs-detail-pay tabular-nums text-ink')}
              title={pay.title}
            >
              <span className="sr-only">Pay: </span>
              {pay.label}
            </span>
          )}
          {workMode && <span className={HEAD_CHIP}>{WORK_MODE_LABELS[workMode]}</span>}
          {(location.label || country) && (
            <span
              className={HEAD_CHIP}
              title={location.places.length > 1 ? location.places.join(' · ') : undefined}
            >
              <MapPinIcon className="h-3 w-3 shrink-0 text-ink3" aria-hidden />
              <span className="truncate">
                {[location.label, country].filter(Boolean).join(' · ')}
              </span>
            </span>
          )}
          {job.department && (
            <span className={cn(HEAD_CHIP, 'max-md:hidden')} title={job.department}>
              <span className="truncate">{departmentLabel(job.department)}</span>
            </span>
          )}
          {!internal && (job.source || detectedAts) && (
            <span
              className={cn(HEAD_CHIP, 'max-md:hidden')}
              title={
                detectedAts ? `Detected applicant tracking system: ${detectedAts.name}` : undefined
              }
            >
              {[
                job.source ? `via ${sourceLabel(job.source)}` : null,
                detectedAts && sourceLabel(job.source ?? '') !== detectedAts.name
                  ? detectedAts.name
                  : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          )}
        </div>

        <div className="jobs-job-dialog__actions flex w-full flex-wrap items-center gap-1.5 sm:w-auto sm:flex-nowrap">
          {application ? (
            <label className="flex items-center">
              <span className="sr-only">In tracker</span>
              <select
                value={pendingStatus ?? application.status}
                onChange={(e) => onMove(e.target.value as ApplicationStatus)}
                disabled={!canWrite}
                aria-busy={pendingStatus !== null}
                title={
                  canWrite ? 'Stage in your tracker' : 'Read-only while viewing as this member'
                }
                className="h-8 rounded-lg border border-edge bg-panel pl-2 pr-7 text-[length:var(--fs-xs)] font-medium text-ink focus:outline-none focus:ring-2 focus:ring-[var(--jh-glow)]"
              >
                {APPLICATION_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {statusLabel(s)}
                  </option>
                ))}
              </select>
            </label>
          ) : signedOut ? null : (
            <button
              tabIndex={saving || !canWrite ? -1 : 0}
              type="button"
              onClick={onSave}
              disabled={saving || !canWrite}
              title={
                guestSave
                  ? 'Save on this device — sign in to sync (s)'
                  : canWrite
                    ? 'Save to tracker (s)'
                    : 'Read-only while viewing as this member'
              }
              aria-keyshortcuts={canWrite ? 's' : undefined}
              className={HEAD_BTN}
            >
              {saving ? (
                <Loader2Icon
                  className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
                  aria-hidden
                />
              ) : (
                <BookmarkPlusIcon className="h-3.5 w-3.5" aria-hidden />
              )}
              Save
            </button>
          )}
          {signedOut ? null : (
            <button
              tabIndex={tailoring || !activeResumeId || !canWrite ? -1 : 0}
              type="button"
              onClick={onTailor}
              disabled={tailoring || !activeResumeId || !canWrite}
              title={
                !canWrite
                  ? 'Read-only while viewing as this member'
                  : activeResumeId
                    ? 'Create a résumé variant tuned to this job'
                    : 'Pick an active résumé in Résumés first'
              }
              className={HEAD_BTN}
            >
              {tailoring ? (
                <Loader2Icon
                  className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
                  aria-hidden
                />
              ) : (
                <Wand2Icon className="h-3.5 w-3.5" aria-hidden />
              )}
              Tailor
            </button>
          )}
          <MoreMenu label="More actions" iconOnly hue={jobAccent(job)} width={264}>
            {(close) => (
              <>
                <MenuItem
                  icon={copyFlash === 'ok' ? CheckIcon : CopyIcon}
                  label={
                    copyFlash === 'ok'
                      ? 'Copied'
                      : copyFlash === 'err'
                        ? 'Couldn’t copy'
                        : 'Copy brief'
                  }
                  hint="Title, company, pay, link and the posting’s asks"
                  onClick={onCopyBrief}
                />
                <MenuItem
                  icon={PenLineIcon}
                  label="Draft a message"
                  hint="Follow-ups, referrals, thank-yous"
                  close={close}
                  opensDialog
                  onClick={onOpenCompose}
                />
                <MenuItem
                  icon={MessagesSquareIcon}
                  label="Practice interview"
                  close={close}
                  onClick={() => onPrepareInterview(job)}
                />
                {onScheduleMeeting ? (
                  <MenuItem
                    icon={CalendarPlusIcon}
                    label="Schedule an interview"
                    close={close}
                    onClick={() => onScheduleMeeting(job)}
                  />
                ) : null}
                {canOpenWithCompanion ? (
                  <MenuItem
                    icon={PanelRightOpenIcon}
                    label="Open with Companion"
                    hint="The posting in a new tab with the side panel"
                    close={close}
                    onClick={onOpenWithCompanion}
                  />
                ) : null}
                {onNotInterested ? (
                  <MenuItem
                    icon={ThumbsDownIcon}
                    label="Not interested"
                    hint="Hide it from your results (h)"
                    close={close}
                    onClick={() => onNotInterested(job)}
                  />
                ) : null}
                <MenuItem
                  icon={KeyboardIcon}
                  label={shortcutsOpen ? 'Hide shortcuts' : 'Keyboard shortcuts'}
                  hint="Or press ?"
                  close={close}
                  onClick={onToggleShortcuts}
                />
              </>
            )}
          </MoreMenu>
          {signedOut ? (
            <button
              tabIndex={0}
              type="button"
              onClick={() => openAuthDialog({ source: 'jobs-role-link' })}
              className={cn(PRIMARY_BTN, 'h-8 justify-center whitespace-nowrap px-3.5')}
            >
              {internal && eligibility?.canApply ? 'Sign in to apply' : 'Sign in to save'}
            </button>
          ) : null}
          {internal && eligibility?.canApply && !application && canWrite && !guestSave ? (
            <button
              tabIndex={saving ? -1 : 0}
              type="button"
              onClick={onSave}
              disabled={saving}
              title="Add it to your tracker and fill in the employer’s form"
              className={cn(PRIMARY_BTN, 'h-8 justify-center whitespace-nowrap px-3.5')}
            >
              Apply
            </button>
          ) : null}
          {canOpenPosting ? (
            <a
              href={job.applyUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event) => {
                if (canOpenWithCompanion && isPlainPrimaryClick(event)) {
                  event.preventDefault();
                  onOpenWithCompanion();
                }
              }}
              className={cn(
                PRIMARY_BTN,
                'h-8 justify-center gap-1.5 whitespace-nowrap px-3.5 max-sm:ml-auto',
              )}
            >
              {application && application.status !== 'saved' ? 'View posting' : 'Apply'}
              <ExternalLinkIcon className="h-3.5 w-3.5" aria-hidden />
            </a>
          ) : eligibility && !eligibility.canApply ? (
            <span
              className="inline-flex items-center gap-1.5 text-[length:var(--fs-xs)] font-medium text-ink3"
              title={eligibility.reason}
            >
              <XCircleIcon className="h-3.5 w-3.5 text-bad" aria-hidden />
              Can’t apply
            </span>
          ) : null}
        </div>
      </div>
      {copyFlash ? (
        <span role="status" className="sr-only">
          {copyFlash === 'ok' ? 'Brief copied to clipboard' : 'Couldn’t copy the brief'}
        </span>
      ) : null}
      {shortcutsOpen && (
        <ul
          id={shortcutsId}
          aria-label="Keyboard shortcuts"
          className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-md bg-[var(--jobs-muted-fill)] px-3 py-2 text-[length:var(--fs-xs)] text-ink3"
        >
          {dialogShortcuts.map((item) => (
            <li key={item.label} className="inline-flex items-center gap-1.5">
              <span className="inline-flex items-center gap-0.5">
                {item.keys.map((key) => (
                  <kbd key={key} className="jobs-kbd">
                    {key}
                  </kbd>
                ))}
              </span>
              {item.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
