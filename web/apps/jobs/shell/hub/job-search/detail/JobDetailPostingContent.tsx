import { ExternalLinkIcon, FileTextIcon, ScanSearchIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type { ApplicantProfile } from '@jobs/lib/types/jobTypes';
import type { Application, JobDetail, JobMatch } from '@jobs/shell/jobs/data/jobsApi';
import { isPlainPrimaryClick } from '@jobs/shell/hub/shared/companionCapabilities';
import { RoleFastTrackPlaybookPanel } from '@jobs/shell/hub/shared/RoleFastTrackPlaybookPanel';
import type { AtsInfo } from '../atsTargeting';
import { JobIntelligenceSections } from '../JobIntelligenceSections';
import { sourceLabel } from '../../shared/hubUi';
import {
  JobFactsRail,
  JobLifeTimeline,
  JobSectionList,
  JobSignalsCard,
  RequirementChecklist,
  hasStructuredContent,
  resolveJobIntel,
  SkillHoverProvider,
  SkillHoverZone,
} from '@jobs/shell/jobs/detail';
import type { useJobIntelligence } from '../useJobIntelligence';
import { jobAccent } from '../JobRoleArt';
import { JobApplicationKitPanel } from './JobApplicationKitPanel';
import { LinkOutNotice } from './LinkOutNotice';
import { JobMatchBreakdownPanel } from './JobMatchBreakdownPanel';
import type { useJobApplicationActions } from './useJobApplicationActions';
import { evaluationIsEmpty, type PostingFrictionSignal } from './jobDetailHelpers';

export function JobDetailPostingContent({
  job,
  match,
  application,
  applicantProfile,
  activeResumeId,
  canWrite,
  guestSave,
  loadError,
  intel,
  evidence,
  actions,
  detectedAts,
  fitScore,
  hasSkillBreakdown,
  frictionSignals,
  roleNote,
  roleNoteProblem,
  canOpenWithCompanion,
  onRoleNoteChange,
  onOpenPostingWithCompanion,
  onOpenResumes,
  onSelectJob,
}: {
  job: JobDetail;
  match: JobMatch | null;
  application: Application | null;
  applicantProfile: ApplicantProfile | null;
  activeResumeId: string | null;
  canWrite: boolean;
  guestSave: boolean;
  loadError: string | null;
  intel: ReturnType<typeof resolveJobIntel>;
  evidence: ReturnType<typeof useJobIntelligence>;
  actions: ReturnType<typeof useJobApplicationActions>;
  detectedAts: AtsInfo | null;
  fitScore: number | null;
  hasSkillBreakdown: boolean;
  frictionSignals: PostingFrictionSignal[];
  roleNote: string;
  roleNoteProblem: string | null;
  canOpenWithCompanion: boolean;
  onRoleNoteChange: (next: string) => void;
  onOpenPostingWithCompanion: (tab?: 'apply' | 'job') => void;
  onOpenResumes: () => void;
  onSelectJob: ((id: string) => void) | undefined;
}) {
  return (
    <SkillHoverProvider>
      <div
        data-hue={jobAccent(job)}
        className="jobs-detail-content grid gap-3 lg:grid-cols-[minmax(0,1fr)_18.5rem] lg:items-start lg:gap-4"
      >
        <div className="jobs-detail-rail space-y-3 lg:order-2">
          <SkillHoverZone>
            <JobFactsRail
              job={job}
              skills={intel?.skills ?? []}
              skillsSource={intel?.skillsSource ?? 'client'}
            />
          </SkillHoverZone>

          <JobSignalsCard
            job={job}
            signals={evidence.signals}
            sponsorship={evidence.sponsorship}
            sightings={evidence.sightings}
            compBenchmark={evidence.compBenchmark}
          />

          <section className="jobs-card space-y-3 p-4" data-testid="job-friction-and-notes-card">
            {frictionSignals.length > 0 ? (
              <div>
                <h3 className="text-xs font-semibold tracking-[-0.01em] text-ink">
                  Flags in the posting
                </h3>
                <ul className="mt-2 flex flex-wrap gap-1.5">
                  {frictionSignals.map((sig) => (
                    <li
                      key={sig.id}
                      title={sig.detail}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[length:var(--fs-2xs)] font-medium',
                        sig.tone === 'warn'
                          ? 'border-warn/30 bg-warn/10 text-warn'
                          : sig.tone === 'good'
                            ? 'border-good/30 bg-good/10 text-good'
                            : 'border-edge bg-panel2 text-ink2',
                      )}
                    >
                      <span>{sig.label}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div
              className={cn(
                frictionSignals.length > 0 && 'border-t border-[var(--jobs-hairline)] pt-2.5',
              )}
            >
              <label className="block text-xs font-semibold tracking-[-0.01em] text-ink">
                Private role note
                <textarea
                  rows={2}
                  value={roleNote}
                  maxLength={4000}
                  onChange={(e) => onRoleNoteChange(e.target.value)}
                  placeholder="Referral contact, comp target, or questions to ask…"
                  className="mt-1.5 w-full rounded-lg border border-edge bg-panel px-2.5 py-1.5 text-[length:var(--fs-xs)] font-normal text-ink placeholder:text-ink3 focus:border-[var(--jh-line)] focus:outline-none"
                />
              </label>
              {roleNoteProblem ? (
                <p role="alert" className="mt-1 text-[length:var(--fs-2xs)] text-bad">
                  This note is kept on this device only, not in your account: {roleNoteProblem}
                </p>
              ) : null}
            </div>
          </section>
        </div>

        <SkillHoverZone className="min-w-0 lg:order-1">
          {application && canWrite && !guestSave && job.status === 'active' && (
            <JobApplicationKitPanel
              job={job}
              application={application}
              applicantProfile={applicantProfile}
              firstPartyJob={actions.firstPartyJob}
              kitReadiness={actions.kitReadiness}
              coverLetters={actions.coverLetters}
              answers={actions.answers}
              selectedCoverLetterId={actions.selectedCoverLetterId}
              onSelectCoverLetterId={actions.setSelectedCoverLetterId}
              selectedAnswerIds={actions.selectedAnswerIds}
              onToggleAnswerSelection={actions.toggleAnswerSelection}
              screeningAnswers={actions.screeningAnswers}
              onChangeScreeningAnswers={actions.setScreeningAnswers}
              firstPartyConsent={actions.firstPartyConsent}
              onChangeFirstPartyConsent={actions.setFirstPartyConsent}
              kitBuilding={actions.kitBuilding}
              applying={actions.applying}
              canApply={actions.canApply}
              canOpenPosting={actions.canOpenPosting}
              canSubmitKit={actions.canSubmitKit}
              hasFirstPartyResume={actions.hasFirstPartyResume}
              requiredScreeningComplete={actions.requiredScreeningComplete}
              hasAutoApply={actions.hasAutoApply}
              credits={actions.credits}
              outOfCredits={actions.outOfCredits}
              creditsHeldByRuns={actions.creditsHeldByRuns}
              creditsUnavailableTitle={actions.creditsUnavailableTitle}
              matchingResumes={actions.matchingResumes}
              onSetMatchingResumes={actions.setMatchingResumes}
              resumeRecs={actions.resumeRecs}
              onSetResumeRecs={actions.setResumeRecs}
              chosenResumeId={actions.chosenResumeId}
              onSetChosenResumeId={actions.setChosenResumeId}
              manualApplyOpen={actions.manualApplyOpen}
              onSetManualApplyOpen={actions.setManualApplyOpen}
              detectedAts={detectedAts}
              onBuildKit={() => void actions.handleBuildKit()}
              onFirstPartyApply={() => void actions.handleFirstPartyApply()}
              onAIApply={actions.handleAIApply}
              onAssistedApply={() => void actions.handleAssistedApply()}
              onEmailApply={actions.emailApply.request}
              emailConfirmOpen={actions.emailApply.confirming}
              onConfirmEmailApply={actions.emailApply.confirm}
              onCancelEmailApply={actions.emailApply.cancel}
              onMove={(status) => void actions.handleMove(status)}
              onNotice={actions.setNotice}
            />
          )}

          {match && !evaluationIsEmpty(match) && (
            <JobMatchBreakdownPanel
              match={match}
              fitScore={fitScore}
              hasSkillBreakdown={hasSkillBreakdown}
              onOpenResumeStudio={() => {
                actions.seedTargetJobInStudio();
                onOpenResumes();
              }}
            />
          )}

          {match?.requirements && match.requirements.length > 0 && (
            <RequirementChecklist className="mb-4" verdicts={match.requirements} />
          )}

          {job.description && intel && (
            <JobSectionList
              className="mb-4"
              summary={hasStructuredContent(intel) ? intel.summary : undefined}
              responsibilities={hasStructuredContent(intel) ? intel.responsibilities : []}
              requirements={hasStructuredContent(intel) ? intel.requirements : []}
              niceToHave={hasStructuredContent(intel) ? intel.niceToHave : []}
              rawFallback={job.description}
              highlightSkills
            />
          )}
          {job.linkOut && job.linkOutUrl ? <LinkOutNotice url={job.linkOutUrl} /> : null}

          {!loadError && !job.description?.trim() && (
            <div className="jobs-card mb-4 flex items-start gap-2.5 p-4">
              <FileTextIcon className="mt-0.5 size-3.5 shrink-0 text-ink3" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold tracking-[-0.01em] text-ink">
                  Full description is on the employer’s site
                </p>
                <p className="mt-0.5 text-[length:var(--fs-xs)] text-ink3">
                  {job.source ? `${sourceLabel(job.source)} shared` : 'The source shared'} the
                  title, location, and apply link only.
                </p>
                {actions.canOpenPosting && (
                  <a
                    href={job.applyUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="jobs-card__link mt-2"
                    onClick={(event) => {
                      if (canOpenWithCompanion && isPlainPrimaryClick(event)) {
                        event.preventDefault();
                        onOpenPostingWithCompanion('job');
                      }
                    }}
                  >
                    Read the posting
                    <ExternalLinkIcon className="h-3 w-3" aria-hidden />
                  </a>
                )}
              </div>
            </div>
          )}

          {canWrite && (
            <RoleFastTrackPlaybookPanel
              jobId={job.id}
              applicationId={application?.id}
              title={job.title}
              company={job.companyName}
              location={job.location}
              employmentType={job.employmentType}
              contractType={job.contractType}
              workMode={job.workMode}
              description={job.description}
              skills={job.skills}
              status={application?.status}
              postedAt={job.postedAt}
              signedIn={canWrite}
              className="mb-4"
            />
          )}

          {detectedAts && (
            <details className="jobs-card group mb-4 p-4">
              <summary className="flex cursor-pointer list-none items-center gap-2.5 text-sm font-semibold tracking-[-0.01em] text-ink [&::-webkit-details-marker]:hidden">
                <ScanSearchIcon className="size-3.5 shrink-0 text-ink3" aria-hidden />
                Optimize for {detectedAts.name}
                <span className="ml-auto text-[length:var(--fs-xs)] font-normal text-ink3 group-open:hidden">
                  Show tips
                </span>
              </summary>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-[length:var(--fs-xs)] text-ink2">
                {detectedAts.tips.map((tip, i) => (
                  <li key={i}>{tip}</li>
                ))}
              </ul>
            </details>
          )}

          <JobIntelligenceSections
            job={job}
            activeResumeId={activeResumeId}
            signedIn={!guestSave && canWrite}
            intel={evidence}
            {...(onSelectJob ? { onSelectJob } : {})}
          />
          <JobLifeTimeline className="mt-3" events={job.events} />
        </SkillHoverZone>
      </div>
    </SkillHoverProvider>
  );
}
