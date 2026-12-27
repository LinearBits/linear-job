import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react';
import { Link } from 'react-router-dom';
import {
  BookmarkPlusIcon,
  BotIcon,
  CheckCircle2Icon,
  ExternalLinkIcon,
  FileTextIcon,
  Loader2Icon,
  PackageCheckIcon,
  XCircleIcon,
} from 'lucide-react';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import type { Application, JobDetail } from '@jobs/shell/jobs/data/jobsApi';
import type { ResumeRecommendation } from '@jobs/shell/apply/ai-apply/aiApplyApi';
import { recommendResumes } from '@jobs/shell/apply/ai-apply/aiApplyApi';
import {
  type Answer,
  type ApplicantProfile,
  type CoverLetter,
  type JobsCredits,
  type KitReadiness,
} from '../../auto-apply/autoApplyApi';
import { encodeCompanionResumeId } from '@jobs/shell/hub/shared/companionCapabilities';
import { OutOfCreditsNotice } from '@jobs/shell/hub/shared/creditsRefill';
import { buildAutofillBookmarklet, hasAutofillData } from '../../resume-lab/autofillBookmarklet';
import type { AtsInfo } from '../atsTargeting';
import type { ScreeningAnswerValue } from '../jobApplyScreening';
import { JobManualApplyPanel } from '../JobManualApplyPanel';
import { FirstPartyScreeningFields } from './FirstPartyScreeningFields';
import { EmailApplyConfirmDialog } from './EmailApplyConfirmDialog';
import { emailApplyPreview } from './emailApply';
import { OUTLINE_BTN, PRIMARY_BTN, type JobDrawerNotice } from './jobDetailHelpers';

export interface JobApplicationKitPanelProps {
  job: JobDetail;
  application: Application;
  applicantProfile: ApplicantProfile | null;
  firstPartyJob: boolean;
  kitReadiness: KitReadiness | null;
  coverLetters: CoverLetter[];
  answers: Answer[];
  selectedCoverLetterId: string;
  onSelectCoverLetterId: (id: string) => void;
  selectedAnswerIds: string[];
  onToggleAnswerSelection: (id: string) => void;
  screeningAnswers: Record<string, ScreeningAnswerValue>;
  onChangeScreeningAnswers: Dispatch<SetStateAction<Record<string, ScreeningAnswerValue>>>;
  firstPartyConsent: boolean;
  onChangeFirstPartyConsent: (checked: boolean) => void;
  kitBuilding: boolean;
  applying: boolean;
  canApply: boolean;
  canOpenPosting: boolean;
  canSubmitKit: boolean;
  hasFirstPartyResume: boolean;
  requiredScreeningComplete: boolean;
  hasAutoApply: boolean;
  credits: JobsCredits | null;
  outOfCredits: boolean;
  creditsHeldByRuns: boolean;
  creditsUnavailableTitle: string;
  matchingResumes: boolean;
  onSetMatchingResumes: (matching: boolean) => void;
  resumeRecs: ResumeRecommendation[] | null;
  onSetResumeRecs: (recs: ResumeRecommendation[]) => void;
  chosenResumeId: string;
  onSetChosenResumeId: (id: string) => void;
  manualApplyOpen: boolean;
  onSetManualApplyOpen: Dispatch<SetStateAction<boolean>>;
  detectedAts: AtsInfo | null;
  onBuildKit: () => void;
  onFirstPartyApply: () => void;
  onAIApply: (() => void) | undefined;
  onAssistedApply: () => void;
  onEmailApply: () => void;
  /** The email apply confirm step is open; Send queues the email. */
  emailConfirmOpen: boolean;
  onConfirmEmailApply: () => void;
  onCancelEmailApply: () => void;
  onMove: (status: Application['status']) => void;
  onNotice: (notice: JobDrawerNotice) => void;
}

/**
 * Renders the per-application readiness checklist, cover letter & answer selectors,
 * first-party screening questions, and AI/assisted/email/manual submission controls.
 */
export function JobApplicationKitPanel({
  job,
  application,
  applicantProfile,
  firstPartyJob,
  kitReadiness,
  coverLetters,
  answers,
  selectedCoverLetterId,
  onSelectCoverLetterId,
  selectedAnswerIds,
  onToggleAnswerSelection,
  screeningAnswers,
  onChangeScreeningAnswers,
  firstPartyConsent,
  onChangeFirstPartyConsent,
  kitBuilding,
  applying,
  canApply,
  canOpenPosting,
  canSubmitKit,
  hasFirstPartyResume,
  requiredScreeningComplete,
  hasAutoApply,
  credits,
  outOfCredits,
  creditsHeldByRuns,
  creditsUnavailableTitle,
  matchingResumes,
  onSetMatchingResumes,
  resumeRecs,
  onSetResumeRecs,
  chosenResumeId,
  onSetChosenResumeId,
  manualApplyOpen,
  onSetManualApplyOpen,
  detectedAts,
  onBuildKit,
  onFirstPartyApply,
  onAIApply,
  onAssistedApply,
  onEmailApply,
  emailConfirmOpen,
  onConfirmEmailApply,
  onCancelEmailApply,
  onMove,
  onNotice,
}: JobApplicationKitPanelProps) {
  const jobScreeningQuestions = firstPartyJob ? (job.screeningQuestions ?? []) : [];
  // The drawer is reused across jobs: a "Best résumé" answer for the job the
  // user has since left must not pick the résumé AI Apply sends to this one.
  const shownJobId = useRef(job.id);
  useEffect(() => {
    shownJobId.current = job.id;
    return () => {
      shownJobId.current = '';
    };
  }, [job.id]);

  const emailAvailable = Boolean(
    job.applyEmail || job.applyUrl?.toLowerCase().startsWith('mailto:'),
  );
  if (firstPartyJob && application.status !== 'saved') {
    return (
      <div className="jobs-card mb-4 flex items-start gap-2.5 p-4">
        <CheckCircle2Icon className="mt-0.5 size-3.5 shrink-0 text-good" aria-hidden />
        <div className="min-w-0">
          <p className="text-sm font-semibold leading-5 tracking-[-0.01em] text-ink">
            {application.status === 'applied'
              ? 'Application submitted'
              : 'You already applied for this role'}
          </p>
          <p className="text-[length:var(--fs-xs)] leading-5 text-ink3">
            Messages from {job.companyName} arrive in your{' '}
            <Link to={JOBS_PATHS.inbox} className="font-medium text-accent hover:underline">
              Jobs inbox
            </Link>
            .
          </p>
        </div>
      </div>
    );
  }
  return (
    <div className="jobs-card mb-4 p-4">
      <div className="mb-3 flex items-start gap-2.5">
        <PackageCheckIcon className="mt-0.5 size-3.5 shrink-0 text-ink3" aria-hidden />
        <div className="min-w-0">
          <p className="text-sm font-semibold leading-5 tracking-[-0.01em] text-ink">
            {firstPartyJob
              ? 'Review and submit your application'
              : kitReadiness && kitReadiness.ready < kitReadiness.total
                ? `Application kit · ${kitReadiness.ready} of ${kitReadiness.total} ready`
                : application.kitReady
                  ? 'Application kit ready'
                  : 'Build an application kit'}
          </p>
          <p className="text-[length:var(--fs-xs)] leading-5 text-ink3">
            {firstPartyJob
              ? 'Your selected résumé, contact details, cover letter, and answers go directly to this verified employer only after you consent.'
              : 'Your kit collects your profile, résumé, cover letter, screening answers and work authorization. Building it sends nothing.'}
          </p>
        </div>
      </div>

      {kitReadiness ? (
        <div
          aria-label="Application kit readiness"
          className="mb-3 grid gap-x-4 gap-y-1 sm:grid-cols-2"
        >
          {kitReadiness.items.map((item) => (
            <span
              key={item.key}
              className="flex items-center gap-1.5 text-[length:var(--fs-xs)] text-ink2"
            >
              {item.status === 'ready' ? (
                <CheckCircle2Icon className="h-3.5 w-3.5 text-good" aria-hidden />
              ) : (
                <XCircleIcon className="h-3.5 w-3.5 text-bad" aria-hidden />
              )}
              {item.label}
            </span>
          ))}
        </div>
      ) : null}

      {(coverLetters.length > 0 || (!firstPartyJob && answers.length > 0)) && (
        <div className="mb-3 grid gap-3 sm:grid-cols-2">
          {coverLetters.length > 0 && (
            <label className="flex flex-col gap-1 text-[length:var(--fs-xs)] text-ink3">
              Cover letter
              <select
                value={selectedCoverLetterId}
                onChange={(e) => onSelectCoverLetterId(e.target.value)}
                className="h-9 rounded-lg border border-edge bg-panel px-2 text-[length:var(--fs-xs)] text-ink focus:border-[var(--jh-line)] focus:outline-none focus:ring-2 focus:ring-[var(--jh-glow)]"
              >
                <option value="">None</option>
                {coverLetters.map((cl) => (
                  <option key={cl.id} value={cl.id}>
                    {cl.title || `${cl.jobCompany || 'Untitled'} — ${cl.jobTitle || ''}`}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!firstPartyJob && answers.length > 0 && (
            <div className="flex flex-col gap-1 text-[length:var(--fs-xs)] text-ink3">
              Answers to include
              <div className="max-h-28 space-y-1 overflow-y-auto rounded-lg border border-edge bg-panel p-2">
                {answers.map((a) => (
                  <label
                    key={a.id}
                    className="flex items-start gap-2 text-[length:var(--fs-xs)] text-ink"
                  >
                    <input
                      type="checkbox"
                      checked={selectedAnswerIds.includes(a.id)}
                      onChange={() => onToggleAnswerSelection(a.id)}
                      className="mt-0.5"
                    />
                    <span className="line-clamp-1">{a.question}</span>
                  </label>
                ))}
              </div>
              <p className="text-[length:var(--fs-tight)] text-ink3">
                Leave all unchecked to include your default answers.
              </p>
            </div>
          )}
        </div>
      )}

      {firstPartyJob && (
        <FirstPartyScreeningFields
          questions={jobScreeningQuestions}
          answers={screeningAnswers}
          onChangeAnswers={onChangeScreeningAnswers}
        />
      )}

      {firstPartyJob && (
        <label className="mb-3 flex items-start gap-2 border-t border-[var(--jobs-hairline)] pt-3 text-[length:var(--fs-xs)] leading-relaxed text-ink">
          <input
            type="checkbox"
            checked={firstPartyConsent}
            onChange={(event) => onChangeFirstPartyConsent(event.target.checked)}
            className="mt-0.5"
          />
          <span>
            I consent to share this submitted résumé, contact details, cover letter, answers, and
            this application’s history with {job.companyName}. My private pipeline, mailbox, other
            résumés, and unrelated activity remain private.
          </span>
        </label>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          tabIndex={kitBuilding ? -1 : 0}
          type="button"
          onClick={onBuildKit}
          disabled={kitBuilding}
          className={OUTLINE_BTN}
        >
          {kitBuilding && (
            <Loader2Icon
              className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
              aria-hidden
            />
          )}
          {application.kitReady ? 'Rebuild kit' : 'Build kit'}
        </button>
        {firstPartyJob ? (
          <button
            tabIndex={0}
            type="button"
            onClick={onFirstPartyApply}
            disabled={
              !canApply ||
              applying ||
              !hasFirstPartyResume ||
              !requiredScreeningComplete ||
              !firstPartyConsent
            }
            className={PRIMARY_BTN}
          >
            {applying && (
              <Loader2Icon
                className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
                aria-hidden
              />
            )}
            Submit application
          </button>
        ) : (
          <>
            {onAIApply && (
              <button
                tabIndex={0}
                type="button"
                onClick={onAIApply}
                disabled={!canApply || applying || application.status !== 'saved' || outOfCredits}
                title={
                  outOfCredits
                    ? creditsUnavailableTitle
                    : 'AI Apply fills and submits this application on the employer site from your apply address'
                }
                className={PRIMARY_BTN}
              >
                {applying ? (
                  <Loader2Icon
                    className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
                    aria-hidden
                  />
                ) : (
                  <BotIcon className="h-3.5 w-3.5" />
                )}
                {hasAutoApply ? 'AI Apply' : 'AI Apply · Pro'}
              </button>
            )}
            {onAIApply && canApply && application.status === 'saved' ? (
              <button
                tabIndex={matchingResumes ? -1 : 0}
                type="button"
                disabled={matchingResumes}
                onClick={() => {
                  const forJob = job.id;
                  onSetMatchingResumes(true);
                  void recommendResumes({
                    jobId: job.id,
                    title: job.title,
                    company: job.companyName,
                    description: job.description,
                  })
                    .then((res) => {
                      if (shownJobId.current !== forJob) return;
                      onSetResumeRecs(res.recommendations);
                      if (res.recommendedResumeId) {
                        onSetChosenResumeId(res.recommendedResumeId);
                      }
                    })
                    .catch(() => {
                      if (shownJobId.current === forJob) onSetResumeRecs([]);
                    })
                    .finally(() => onSetMatchingResumes(false));
                }}
                title="Compare all of your résumé versions against this job and pick the best fit"
                className={OUTLINE_BTN}
              >
                {matchingResumes ? (
                  <Loader2Icon
                    className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
                    aria-hidden
                  />
                ) : (
                  <FileTextIcon className="h-3.5 w-3.5" aria-hidden />
                )}
                Best résumé
              </button>
            ) : null}
            {onAIApply &&
            canApply &&
            application.status === 'saved' &&
            resumeRecs &&
            resumeRecs.length > 0 ? (
              <select
                aria-label="Choose résumé version for AI Apply"
                value={chosenResumeId}
                onChange={(e) => onSetChosenResumeId(e.target.value)}
                className="h-8 max-w-56 rounded-theme border border-edge bg-panel px-2 text-xs text-ink"
              >
                {resumeRecs.map((rec) => (
                  <option key={rec.resumeId} value={rec.resumeId}>
                    {rec.title}
                    {rec.roleName ? ` (${rec.roleName})` : ''}
                    {rec.score > 0 ? ` · ${rec.score}%` : ''}
                  </option>
                ))}
              </select>
            ) : null}
            <button
              tabIndex={0}
              type="button"
              disabled={!canApply || application.status !== 'saved'}
              onClick={() => onSetManualApplyOpen((v) => !v)}
              aria-expanded={manualApplyOpen}
              title="Open manual apply checklist: employer link, copy materials, and mark as applied"
              className={OUTLINE_BTN}
            >
              <ExternalLinkIcon className="h-3.5 w-3.5" aria-hidden />
              {manualApplyOpen ? 'Hide manual apply' : 'Apply manually'}
            </button>
            <button
              tabIndex={0}
              type="button"
              onClick={onAssistedApply}
              disabled={
                !canOpenPosting || !canSubmitKit || applying || application.status !== 'saved'
              }
              title={
                !canSubmitKit
                  ? 'Build and complete the readiness checklist first'
                  : !canOpenPosting
                    ? 'Employer application page unavailable'
                    : 'Open the employer form and record this application for free'
              }
              className={OUTLINE_BTN}
            >
              {applying && (
                <Loader2Icon
                  className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
                  aria-hidden
                />
              )}
              {application.status === 'applied' ? 'Applied' : 'Apply (assisted)'}
            </button>
            {emailAvailable && (
              <button
                tabIndex={0}
                type="button"
                onClick={onEmailApply}
                disabled={
                  !canApply ||
                  !canSubmitKit ||
                  applying ||
                  application.status !== 'saved' ||
                  outOfCredits
                }
                title={
                  outOfCredits
                    ? creditsUnavailableTitle
                    : !canSubmitKit
                      ? 'Build and complete the readiness checklist first'
                      : undefined
                }
                className={OUTLINE_BTN}
              >
                {applying && (
                  <Loader2Icon
                    className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
                    aria-hidden
                  />
                )}
                Apply by email
              </button>
            )}
            {hasAutofillData(applicantProfile) && (
              <a
                // React 19 swaps a javascript: href for one that only throws,
                // so the dragged bookmark did nothing; set it on the element.
                ref={(el) => el?.setAttribute('href', buildAutofillBookmarklet(applicantProfile!))}
                onClick={(e) => e.preventDefault()}
                title="Drag this to your bookmarks bar, then click it on the employer's apply page to fill known fields from your Vault. It never submits anything for you."
                className="flex h-9 cursor-grab items-center gap-1.5 rounded-lg border border-dashed border-edge px-3 text-[length:var(--fs-xs)] font-medium text-ink3 transition hover:border-[var(--jh-line)] hover:text-[var(--jh-ink)]"
              >
                <BookmarkPlusIcon className="h-3.5 w-3.5" />
                Autofill bookmarklet
              </a>
            )}
          </>
        )}
      </div>
      {!firstPartyJob && (onAIApply || emailAvailable) && outOfCredits && (
        <OutOfCreditsNotice
          className="mt-2 text-[length:var(--fs-xs)] font-medium text-bad"
          monthlyAllowance={credits?.monthlyAllowance ?? null}
          heldByRuns={creditsHeldByRuns}
        />
      )}
      <p className="mt-2 text-[length:var(--fs-xs)] leading-relaxed text-ink3">
        {firstPartyJob ? (
          !hasFirstPartyResume ? (
            <>
              Add a résumé before you submit.{' '}
              <Link to={JOBS_PATHS.resumes} className="font-medium text-accent hover:underline">
                Go to Résumés
              </Link>
            </>
          ) : !requiredScreeningComplete ? (
            'Answer every required question to submit.'
          ) : !firstPartyConsent ? (
            'Tick the consent box to submit.'
          ) : (
            'Applying is free. Nothing is sent until you press Submit application.'
          )
        ) : (
          <>
            Assisted Apply opens the employer form and records the application for free. You finish
            and submit on the employer’s site.
            {onAIApply || emailAvailable
              ? ` Jobs uses a credit when ${[onAIApply && 'AI Apply', emailAvailable && 'email'].filter(Boolean).join(' or ')} sends an application for you.`
              : null}
          </>
        )}
      </p>
      {emailConfirmOpen && (
        <EmailApplyConfirmDialog
          preview={emailApplyPreview({ job, application, profile: applicantProfile, coverLetters })}
          company={application.jobCompany || job.companyName}
          creditNote={credits?.unlimited ? null : 'Uses 1 application credit.'}
          onConfirm={onConfirmEmailApply}
          onCancel={onCancelEmailApply}
        />
      )}
      {!firstPartyJob && manualApplyOpen && canApply && (
        <JobManualApplyPanel
          jobId={job.id}
          applicationId={application.id}
          applyUrl={job.applyUrl}
          jobTitle={job.title}
          companyName={job.companyName}
          employmentType={job.employmentType}
          contractType={job.contractType}
          resumeId={
            chosenResumeId ||
            encodeCompanionResumeId(application.resumeId, application.resumeVariantId)
          }
          detectedAts={detectedAts}
          coverLetter={
            coverLetters.find((c) => c.id === selectedCoverLetterId) ?? coverLetters[0] ?? null
          }
          answers={answers}
          alreadyApplied={application.status !== 'saved'}
          busy={applying}
          onMarkApplied={() => {
            onMove('applied');
            onNotice({
              kind: 'ok',
              text: 'Marked as applied manually in your pipeline.',
            });
          }}
          onClose={() => onSetManualApplyOpen(false)}
        />
      )}
    </div>
  );
}
