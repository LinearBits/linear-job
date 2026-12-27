import type { ReactNode } from 'react';
import {
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  MessageSquarePlusIcon,
  VideoIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { Button } from '@linearbits/shared/ui/formControls';
import { pagePath } from '@/lib/navigation/appRoute';
import { LearnLink } from '@jobs/shell/components/LearnLink';
import type {
  ApplicantDetail,
  ApplicantNote,
  EmployerInterview,
  EmployerInterviewStatus,
  EmployerOrganization,
} from '@jobs/platform/api/employerApi';
import type { TemplateValues } from '@linearbits/shared/templates';
import { TextTemplateTools } from '@jobs/shell/hub/templates/TextTemplateTools';
import { formatInterviewTime } from './employerCandidatesHelpers';
import {
  InlineAlert,
  Monogram,
  StatusPill,
  compactInputClass,
  formatEmployerDate,
  textareaClass,
} from './employerUi';
import { InterviewRoomScheduler } from './InterviewRoomScheduler';
import { CANDIDATE_NOTE_CATEGORIES, CANDIDATE_NOTE_TEMPLATES } from './interviewTemplates';
import {
  INTERVIEW_ROOM_PREP_PATH,
  isInterviewRoomLink,
  seedInterviewRoomPrep,
} from './interviewRoomLink';

export const NOTE_MAX_LENGTH = 10_000;

/** A flat sheet section: a small heading over its content, no card. */
export function SheetSection({
  title,
  description,
  children,
}: {
  title: string;
  description?: string | undefined;
  children: ReactNode;
}) {
  return (
    <section className="grid min-w-0 gap-1.5">
      <div>
        <h3 className="text-xs font-semibold text-ink">{title}</h3>
        {description ? (
          <p className="text-[length:var(--fs-2xs)] leading-snug text-ink3">{description}</p>
        ) : null}
      </div>
      {children}
    </section>
  );
}

export function CandidateInterviewsSection({
  organization,
  detail,
  applicantKey,
  interviews,
  interviewError,
  scheduling,
  rooms,
  busy,
  copied,
  onCancelScheduling,
  onScheduled,
  onChangeStatus,
  onCopyLink,
}: {
  organization: EmployerOrganization;
  detail: ApplicantDetail;
  applicantKey: string;
  interviews: EmployerInterview[];
  interviewError: string;
  scheduling: boolean;
  rooms: Record<string, string>;
  busy: string;
  copied: string | null;
  onCancelScheduling: () => void;
  onScheduled: (created: EmployerInterview, roomSessionId: string | null) => void;
  onChangeStatus: (interview: EmployerInterview, status: EmployerInterviewStatus) => void;
  onCopyLink: (interview: EmployerInterview) => void;
}) {
  return (
    <SheetSection title="Interviews">
      {interviewError ? <InlineAlert>{interviewError}</InlineAlert> : null}
      {scheduling ? (
        <InterviewRoomScheduler
          organization={organization}
          applicant={detail}
          applicantKey={applicantKey}
          onCancel={onCancelScheduling}
          onScheduled={onScheduled}
        />
      ) : null}
      {interviews.length ? (
        <ul className="divide-y divide-[var(--jobs-hairline)] rounded-theme border border-[var(--jobs-hairline)]">
          {interviews.map((interview) => {
            const when = formatInterviewTime(interview.startsAt, interview.timezone);
            const room = isInterviewRoomLink(interview.meetingUrl);
            const sessionId = rooms[interview.id];
            return (
              <li key={interview.id} className="grid gap-2 px-3 py-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-ink">{when}</p>
                    <p className="mt-0.5 text-[length:var(--fs-xs)] text-ink3">
                      {[room ? 'Interview Room' : interview.location, interview.timezone]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                  {interview.status === 'scheduled' ? (
                    <select
                      aria-label={`Status for the interview on ${when}`}
                      className={cn(compactInputClass, 'w-auto')}
                      value={interview.status}
                      disabled={busy === `interview:${interview.id}`}
                      onChange={(event) =>
                        onChangeStatus(interview, event.target.value as EmployerInterviewStatus)
                      }
                    >
                      <option value="scheduled">Scheduled</option>
                      <option value="completed">Completed</option>
                      <option value="cancelled">Canceled</option>
                    </select>
                  ) : (
                    // Completed and cancelled are final; the server refuses to reopen them.
                    <StatusPill status={interview.status} />
                  )}
                </div>
                {interview.meetingUrl ? (
                  <div className="flex flex-wrap gap-2">
                    {room ? (
                      <>
                        <Button size="xs" variant="primary" asChild>
                          <LearnLink
                            href={sessionId ? INTERVIEW_ROOM_PREP_PATH : pagePath('interviews')}
                            onClick={() => {
                              if (!sessionId) return;
                              seedInterviewRoomPrep(sessionId, {
                                role: detail.jobTitle,
                                company: organization.name,
                                candidate: detail.candidateName,
                              });
                            }}
                          >
                            <VideoIcon className="size-3.5" aria-hidden />
                            Open Interview Room
                          </LearnLink>
                        </Button>
                        <Button size="xs" onClick={() => onCopyLink(interview)}>
                          {copied === interview.id ? (
                            <CheckIcon className="size-3.5 text-good" aria-hidden />
                          ) : (
                            <CopyIcon className="size-3.5" aria-hidden />
                          )}
                          {copied === interview.id ? 'Copied' : 'Copy candidate link'}
                        </Button>
                      </>
                    ) : (
                      <Button size="xs" asChild>
                        <a href={interview.meetingUrl} target="_blank" rel="noreferrer">
                          <ExternalLinkIcon className="size-3.5" aria-hidden />
                          Open meeting link
                        </a>
                      </Button>
                    )}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : !scheduling ? (
        <p className="text-[length:var(--fs-xs)] text-ink3">
          No interviews yet. Scheduling one emails the candidate a room link.
        </p>
      ) : null}
    </SheetSection>
  );
}

export function CandidateNotesSection({
  notes,
  notesError,
  noteBody,
  templateContext,
  busy,
  onRetryNotes,
  onNoteBodyChange,
  onAddNote,
}: {
  notes: ApplicantNote[];
  notesError: string;
  noteBody: string;
  /** What a note template can fill by itself: the candidate and the role. */
  templateContext: TemplateValues;
  busy: string;
  onRetryNotes: () => void;
  onNoteBodyChange: (next: string) => void;
  onAddNote: () => void;
}) {
  return (
    <SheetSection title="Team notes" description="Visible to your hiring team only">
      {notesError ? (
        <div>
          <InlineAlert
            tone="warn"
            action={
              <Button size="xs" variant="quiet" onClick={onRetryNotes}>
                Retry
              </Button>
            }
          >
            Notes could not be loaded: {notesError}
          </InlineAlert>
        </div>
      ) : null}
      <div className="grid gap-2">
        <label className="sr-only" htmlFor="candidate-note">
          New note
        </label>
        <textarea
          id="candidate-note"
          className={textareaClass}
          value={noteBody}
          maxLength={NOTE_MAX_LENGTH}
          onChange={(event) => onNoteBodyChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              if (busy !== 'note') onAddNote();
            }
          }}
          placeholder="A factual, job-relevant note… (⌘↵ to add)"
        />
        <div className="flex flex-wrap items-center gap-2">
          <TextTemplateTools
            surface="employer-candidate-notes"
            templates={CANDIDATE_NOTE_TEMPLATES}
            categories={CANDIDATE_NOTE_CATEGORIES}
            context={templateContext}
            noun="note"
            value={noteBody}
            onChange={onNoteBodyChange}
            maxLength={NOTE_MAX_LENGTH}
            disabled={busy === 'note'}
            label="Scorecards and notes"
          />
          <span className="ms-auto text-[length:var(--fs-xs)] tabular-nums text-ink3">
            {noteBody.length > NOTE_MAX_LENGTH * 0.8
              ? `${noteBody.length.toLocaleString()} / ${NOTE_MAX_LENGTH.toLocaleString()}`
              : null}
          </span>
          <Button
            variant="ghost"
            loading={busy === 'note'}
            disabled={!noteBody.trim()}
            onClick={onAddNote}
          >
            <MessageSquarePlusIcon className="size-4" aria-hidden />
            Add note
          </Button>
        </div>
      </div>
      {notes.length ? (
        <ul className="divide-y divide-[var(--jobs-hairline)]">
          {notes.map((note) => (
            <li key={note.id} className="flex gap-2.5 py-2">
              <Monogram name={note.authorName || 'Team member'} />
              <div className="min-w-0 flex-1">
                <p className="text-xs text-ink3">
                  <span className="font-medium text-ink2">{note.authorName || 'Team member'}</span>{' '}
                  · {formatEmployerDate(note.createdAt)}
                </p>
                <p className="mt-0.5 whitespace-pre-wrap text-sm text-ink2">{note.body}</p>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </SheetSection>
  );
}
