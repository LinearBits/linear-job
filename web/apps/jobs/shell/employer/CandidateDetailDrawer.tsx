import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  CalendarPlus,
  Check,
  ChevronRight,
  ClipboardList,
  Copy,
  ExternalLink,
  FileText,
  Mail,
  MessageSquare,
  MessageSquarePlus,
  Phone,
  ShieldCheck,
  Video,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { Button } from '@linearbits/shared/ui/formControls';
import { useKeyedCopyFeedback } from '@/hooks/useCopyFeedback';
import { track } from '@/lib/analytics/track';
import { pagePath } from '@/lib/navigation/appRoute';
import { useBodyScrollLock } from '@/lib/utils/useBodyScrollLock';
import { useFocusTrap } from '@/lib/utils/useFocusTrap';
import { LearnLink } from '@jobs/shell/components/LearnLink';
import {
  APPLICANT_STAGES,
  addEmployerApplicantNote,
  getEmployerApplicant,
  listEmployerApplicantNotes,
  listEmployerInterviews,
  listEmployerMessageThreads,
  updateEmployerInterview,
  type ApplicantDetail,
  type ApplicantNote,
  type ApplicantStage,
  type ApplicantSummary,
  type EmployerInterview,
  type EmployerInterviewStatus,
  type EmployerMembership,
  type EmployerOrganization,
} from '@jobs/platform/api/employerApi';
import {
  STAGE_LABELS,
  candidateSummaryText,
  formatInterviewTime,
  isTerminalStage,
  shouldAdvanceToInterview,
} from './employerCandidatesHelpers';
import {
  EmployerField,
  ErrorState,
  InlineAlert,
  LoadingState,
  Monogram,
  StatusPill,
  compactError,
  formatEmployerDate,
  compactInputClass,
  inputClass,
  textareaClass,
} from './employerUi';
import { InterviewRoomScheduler } from './InterviewRoomScheduler';
import {
  INTERVIEW_ROOM_PREP_PATH,
  isInterviewRoomLink,
  seedInterviewRoomPrep,
} from './interviewRoomLink';

const NOTE_MAX_LENGTH = 10_000;

/** A flat sheet section: a small heading over its content, no card. */
function SheetSection({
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

/**
 * One candidate's consented application: stage and owner, interviews (in a
 * LinearBits Interview Room by default), the submitted résumé, answers and
 * team notes. A modal side sheet with Learn's focus trap and scroll lock.
 */
export function CandidateDetailDrawer({
  organization,
  applicantKey,
  members,
  refreshVersion,
  onClose,
  onApplicantChange,
  onMove,
  onAssign,
  onOpenConversation,
}: {
  organization: EmployerOrganization;
  applicantKey: string;
  members: EmployerMembership[];
  refreshVersion: number;
  onClose: () => void;
  onApplicantChange: (next: ApplicantSummary) => void;
  onMove: (current: ApplicantSummary, stage: ApplicantStage) => Promise<ApplicantSummary | null>;
  onAssign: (current: ApplicantSummary, profileId: string) => Promise<ApplicantSummary | null>;
  /** Opens this application's conversation in the Hiring inbox. */
  onOpenConversation?: ((threadId: string) => void) | undefined;
}) {
  const panelRef = useRef<HTMLElement>(null);
  useFocusTrap(true, panelRef, { onEscape: onClose, initialFocusSelector: '[data-drawer-close]' });
  useBodyScrollLock(true);

  const [detail, setDetail] = useState<ApplicantDetail | null>(null);
  const [notes, setNotes] = useState<ApplicantNote[]>([]);
  const [interviews, setInterviews] = useState<EmployerInterview[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notesError, setNotesError] = useState('');
  const [interviewError, setInterviewError] = useState('');
  const [summaryError, setSummaryError] = useState('');
  const [messageError, setMessageError] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [busy, setBusy] = useState('');
  const [scheduling, setScheduling] = useState(false);
  const [rooms, setRooms] = useState<Record<string, string>>({});
  const { copiedKey: copied, copy } = useKeyedCopyFeedback<string>();
  const requestRef = useRef(0);

  const load = useCallback(
    async (quiet: boolean) => {
      const requestId = ++requestRef.current;
      if (!quiet) setLoading(true);
      setError('');
      const [detailResult, notesResult, interviewsResult] = await Promise.allSettled([
        getEmployerApplicant(organization.id, applicantKey),
        listEmployerApplicantNotes(organization.id, applicantKey),
        listEmployerInterviews(organization.id, applicantKey),
      ]);
      if (requestId !== requestRef.current) return;
      if (detailResult.status === 'fulfilled') setDetail(detailResult.value);
      else setError(compactError(detailResult.reason));
      if (notesResult.status === 'fulfilled') {
        setNotes(notesResult.value);
        setNotesError('');
      } else setNotesError(compactError(notesResult.reason));
      if (interviewsResult.status === 'fulfilled') {
        setInterviews(interviewsResult.value);
        setInterviewError('');
      } else setInterviewError(compactError(interviewsResult.reason));
      setLoading(false);
    },
    [applicantKey, organization.id],
  );

  const firstLoad = useRef(true);
  useEffect(() => {
    void load(!firstLoad.current);
    firstLoad.current = false;
  }, [load, refreshVersion]);

  const move = async (stage: ApplicantStage) => {
    if (!detail) return;
    setBusy('stage');
    const next = await onMove(detail, stage);
    setBusy('');
    if (next) setDetail((current) => (current ? { ...current, ...next } : current));
  };

  const assign = async (profileId: string) => {
    if (!detail) return;
    setBusy('assign');
    const next = await onAssign(detail, profileId);
    setBusy('');
    if (next) setDetail((current) => (current ? { ...current, ...next } : current));
  };

  const addNote = async () => {
    const body = noteBody.trim();
    if (!body) return;
    setBusy('note');
    setNotesError('');
    try {
      const note = await addEmployerApplicantNote(organization.id, applicantKey, body);
      setNotes((current) => [note, ...current]);
      setNoteBody((current) => (current.trim() === body ? '' : current));
    } catch (nextError) {
      setNotesError(compactError(nextError));
    } finally {
      setBusy('');
    }
  };

  // Every application has a conversation in the Hiring inbox; messaging there
  // keeps the thread shared with the team and notifies the candidate in app.
  const openConversation = async () => {
    if (!detail || !onOpenConversation) return;
    setBusy('message');
    setMessageError('');
    try {
      const page = await listEmployerMessageThreads(organization.id, {
        q: detail.candidateEmail || detail.candidateName,
        limit: 50,
      });
      const thread = page.items.find((item) => item.applicantId === applicantKey);
      if (thread) {
        track('jobs_candidate_message');
        onOpenConversation(thread.id);
      } else {
        setMessageError('This application has no conversation yet. Email the candidate instead.');
      }
    } catch (nextError) {
      setMessageError(compactError(nextError));
    } finally {
      setBusy('');
    }
  };

  const changeInterviewStatus = async (
    interview: EmployerInterview,
    status: EmployerInterviewStatus,
  ) => {
    setBusy(`interview:${interview.id}`);
    setInterviewError('');
    try {
      const updated = await updateEmployerInterview(organization.id, applicantKey, interview.id, {
        status,
      });
      setInterviews((current) => current.map((item) => (item.id === updated.id ? updated : item)));
    } catch (nextError) {
      setInterviewError(compactError(nextError));
    } finally {
      setBusy('');
    }
  };

  const copyLink = async (interview: EmployerInterview) => {
    if (!interview.meetingUrl) return;
    setInterviewError('');
    if (!(await copy(interview.id, interview.meetingUrl))) {
      setInterviewError('Could not copy the candidate link. Open the Interview Room to share it.');
    }
  };

  const terminal = detail ? isTerminalStage(detail.stage) : false;
  const assignable = members.filter((member) => member.profileId);
  const summaryKey = `summary:${applicantKey}`;

  const copySummary = async () => {
    if (!detail) return;
    const owner = assignable.find((member) => member.profileId === detail.assigneeProfileId);
    const text = candidateSummaryText(detail, {
      ownerName: detail.assigneeName || owner?.displayName || owner?.email,
      interviews,
    });
    setSummaryError('');
    if (!(await copy(summaryKey, text))) {
      setSummaryError('Could not copy the summary. Select the details on this page instead.');
    }
  };

  return (
    <div className="jobs-dialog-backdrop fixed inset-0 z-50 flex justify-end" role="presentation">
      <button
        type="button"
        tabIndex={-1}
        aria-hidden
        className="absolute inset-0 cursor-default"
        onClick={onClose}
      />
      <aside
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="candidate-detail-title"
        className="jobs-dialog relative z-10 h-full w-full max-w-xl overflow-y-auto overscroll-contain rounded-none border-y-0 border-r-0 bg-bg sm:rounded-l-[calc(var(--radius)+0.5rem)] xl:max-w-[62rem]"
      >
        <header className="jobs-dialog__head sticky top-0 z-10 bg-panel/95 backdrop-blur">
          <Monogram name={detail?.candidateName ?? 'Application'} size="md" />
          <div className="min-w-0 flex-1">
            <h2
              id="candidate-detail-title"
              className="truncate text-sm font-semibold leading-5 text-ink"
            >
              {detail?.candidateName ?? 'Application'}
            </h2>
            {detail ? (
              <p className="flex min-w-0 items-center gap-2 text-[length:var(--fs-xs)] text-ink3">
                <StatusPill status={detail.stage} />
                <span className="truncate">
                  {detail.jobTitle} · applied {formatEmployerDate(detail.submittedAt)}
                </span>
              </p>
            ) : null}
          </div>
          {detail ? (
            <Button
              size="icon"
              variant="quiet"
              aria-label={copied === summaryKey ? 'Summary copied' : 'Copy summary'}
              title="Copy a plain-text summary for your team"
              onClick={() => void copySummary()}
            >
              {copied === summaryKey ? (
                <Check className="size-4 text-good" aria-hidden />
              ) : (
                <ClipboardList className="size-4" aria-hidden />
              )}
            </Button>
          ) : null}
          <Button
            data-drawer-close
            size="icon"
            variant="quiet"
            aria-label="Close candidate"
            onClick={onClose}
          >
            <X className="size-4" aria-hidden />
          </Button>
        </header>

        {/* xl: the application on the left, everything you do with it on the right.
            Narrower: one column, in the order a reviewer works through it. */}
        <div className="jobs-dialog__body grid gap-4 xl:grid-cols-[minmax(0,1fr)_24rem] xl:items-start xl:gap-5">
          {loading ? (
            <div className="xl:col-span-2">
              <LoadingState label="Loading application" rows={4} />
            </div>
          ) : null}
          {!loading && error ? (
            <div className="xl:col-span-2">
              <ErrorState message={error} onRetry={() => void load(false)} />
            </div>
          ) : null}
          {!loading && detail ? (
            <>
              <div className="contents xl:grid xl:min-w-0 xl:content-start xl:gap-4">
                <div className="order-1 min-w-0 xl:order-none">
                  <dl
                    aria-label="Contact"
                    className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[length:var(--fs-xs)] text-ink2"
                  >
                    {detail.candidateEmail ? (
                      <div className="flex min-w-0 items-center gap-1.5">
                        <dt className="sr-only">Email</dt>
                        <Mail className="size-3.5 shrink-0 text-ink3" aria-hidden />
                        <dd className="truncate">
                          <a className="hover:underline" href={`mailto:${detail.candidateEmail}`}>
                            {detail.candidateEmail}
                          </a>
                        </dd>
                      </div>
                    ) : null}
                    {detail.candidatePhone ? (
                      <div className="flex items-center gap-1.5">
                        <dt className="sr-only">Phone</dt>
                        <Phone className="size-3.5 shrink-0 text-ink3" aria-hidden />
                        <dd>
                          <a
                            className="hover:underline"
                            href={`tel:${detail.candidatePhone.replace(/[^\d+]/g, '')}`}
                          >
                            {detail.candidatePhone}
                          </a>
                        </dd>
                      </div>
                    ) : null}
                    <div
                      className="flex items-center gap-1.5 text-ink3"
                      title="Only what the candidate chose to send is shown. Their private pipeline and mailbox are never visible to employers."
                    >
                      <dt className="sr-only">Consent</dt>
                      <ShieldCheck className="size-3.5 shrink-0 text-good" aria-hidden />
                      <dd>
                        Shared with consent
                        {formatEmployerDate(detail.consentedAt) !== '—'
                          ? ` · ${formatEmployerDate(detail.consentedAt)}`
                          : ''}
                      </dd>
                    </div>
                  </dl>
                </div>
                <div className="order-6 grid min-w-0 gap-4 xl:order-none">
                  {detail.submittedResume ? (
                    <SheetSection title="Submitted résumé">
                      <div className="flex items-center gap-2.5 rounded-theme border border-[var(--jobs-hairline)] px-3 py-1.5">
                        <FileText className="size-4 shrink-0 text-ink3" aria-hidden />
                        <span className="min-w-0 flex-1 truncate text-sm text-ink2">
                          {detail.submittedResume.filename || 'Résumé snapshot'}
                        </span>
                        {detail.submittedResume.downloadUrl ? (
                          <Button size="xs" asChild>
                            <a
                              href={detail.submittedResume.downloadUrl}
                              target="_blank"
                              rel="noreferrer"
                            >
                              Open
                            </a>
                          </Button>
                        ) : null}
                      </div>
                    </SheetSection>
                  ) : null}

                  {detail.coverLetter ? (
                    <SheetSection title="Cover letter">
                      <p className="whitespace-pre-wrap text-sm leading-6 text-ink2">
                        {detail.coverLetter}
                      </p>
                    </SheetSection>
                  ) : null}

                  {detail.answers.length ? (
                    <SheetSection
                      title="Screening answers"
                      {...(detail.answersQuestionsChanged
                        ? {
                            description:
                              'Worded as when they applied. This role’s questions have changed since.',
                          }
                        : {})}
                    >
                      <dl className="divide-y divide-[var(--jobs-hairline)] rounded-theme border border-[var(--jobs-hairline)]">
                        {detail.answers.map((answer, index) => (
                          <div key={`${answer.question}-${index}`} className="px-3 py-2">
                            <dt className="text-xs font-medium text-ink3">{answer.question}</dt>
                            <dd className="mt-1 whitespace-pre-wrap text-sm text-ink2">
                              {answer.answer}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    </SheetSection>
                  ) : null}
                </div>
              </div>
              <div className="contents xl:grid xl:min-w-0 xl:content-start xl:gap-4 xl:border-l xl:border-[var(--jobs-hairline)] xl:pl-5">
                <div className="order-2 grid min-w-0 gap-2.5 xl:order-none">
                  <div className="grid gap-2.5 rounded-theme bg-[var(--jobs-muted-fill)] p-2.5 sm:grid-cols-2">
                    <EmployerField
                      label="Stage"
                      hint={
                        terminal ? 'A final stage; this application cannot be reopened.' : undefined
                      }
                    >
                      <select
                        className={inputClass}
                        value={detail.stage}
                        disabled={busy === 'stage' || terminal}
                        onChange={(event) => void move(event.target.value as ApplicantStage)}
                      >
                        {APPLICANT_STAGES.map((stage) => (
                          <option key={stage} value={stage}>
                            {STAGE_LABELS[stage]}
                          </option>
                        ))}
                      </select>
                    </EmployerField>
                    <EmployerField label="Owner">
                      <select
                        className={inputClass}
                        value={detail.assigneeProfileId ?? ''}
                        disabled={busy === 'assign'}
                        onChange={(event) => void assign(event.target.value)}
                      >
                        <option value="">Unassigned</option>
                        {assignable.map((member) => (
                          <option key={member.id} value={member.profileId ?? ''}>
                            {member.displayName || member.email || 'Team member'}
                          </option>
                        ))}
                      </select>
                    </EmployerField>
                    {detail.stageHistory?.length ? (
                      <ol
                        aria-label="Stage history"
                        className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[length:var(--fs-xs)] text-ink3 sm:col-span-2"
                      >
                        {[...detail.stageHistory]
                          .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
                          .map((event, index) => (
                            <li
                              key={event.id ?? `${event.toStage}-${event.createdAt}`}
                              className="flex items-center gap-1.5"
                            >
                              {index > 0 ? <ChevronRight className="size-3" aria-hidden /> : null}
                              <span className="font-medium text-ink2">
                                {STAGE_LABELS[event.toStage] ?? event.toStage}
                              </span>
                              <time dateTime={event.createdAt}>
                                {formatEmployerDate(event.createdAt)}
                              </time>
                            </li>
                          ))}
                      </ol>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {onOpenConversation ? (
                      <Button
                        variant="primary"
                        loading={busy === 'message'}
                        onClick={() => void openConversation()}
                      >
                        {busy === 'message' ? null : (
                          <MessageSquare className="size-4" aria-hidden />
                        )}
                        Message
                      </Button>
                    ) : null}
                    {detail.candidateEmail ? (
                      <Button variant={onOpenConversation ? 'ghost' : 'primary'} asChild>
                        <a
                          href={`mailto:${detail.candidateEmail}`}
                          onClick={() => track('jobs_candidate_message')}
                        >
                          <Mail className="size-4" aria-hidden />
                          Email
                        </a>
                      </Button>
                    ) : null}
                    {!terminal ? (
                      <Button onClick={() => setScheduling(true)} disabled={scheduling}>
                        <CalendarPlus className="size-4" aria-hidden />
                        Schedule interview
                      </Button>
                    ) : null}
                  </div>
                  {summaryError ? <InlineAlert>{summaryError}</InlineAlert> : null}
                  {messageError ? <InlineAlert>{messageError}</InlineAlert> : null}
                </div>
                <div className="order-5 min-w-0 xl:order-none">
                  <SheetSection title="Interviews">
                    {interviewError ? <InlineAlert>{interviewError}</InlineAlert> : null}
                    {scheduling ? (
                      <InterviewRoomScheduler
                        organization={organization}
                        applicant={detail}
                        applicantKey={applicantKey}
                        onCancel={() => setScheduling(false)}
                        onScheduled={(created, roomSessionId) => {
                          setInterviews((current) => [created, ...current]);
                          if (roomSessionId) {
                            setRooms((current) => ({ ...current, [created.id]: roomSessionId }));
                          }
                          setScheduling(false);
                          track('jobs_interview_book', { signed_in: 'yes' });
                          // Scheduling advances an early-stage candidate; it never
                          // reopens a final stage or moves an offer back.
                          if (shouldAdvanceToInterview(detail.stage)) {
                            const next = { ...detail, stage: 'interview' as const };
                            setDetail(next);
                            onApplicantChange(next);
                          }
                        }}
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
                                    {[
                                      room ? 'Interview Room' : interview.location,
                                      interview.timezone,
                                    ]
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
                                      void changeInterviewStatus(
                                        interview,
                                        event.target.value as EmployerInterviewStatus,
                                      )
                                    }
                                  >
                                    <option value="scheduled">Scheduled</option>
                                    <option value="completed">Completed</option>
                                    <option value="cancelled">Cancelled</option>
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
                                          href={
                                            sessionId
                                              ? INTERVIEW_ROOM_PREP_PATH
                                              : pagePath('interviews')
                                          }
                                          onClick={() => {
                                            if (!sessionId) return;
                                            seedInterviewRoomPrep(sessionId, {
                                              role: detail.jobTitle,
                                              company: organization.name,
                                              candidate: detail.candidateName,
                                            });
                                          }}
                                        >
                                          <Video className="size-3.5" aria-hidden />
                                          Open Interview Room
                                        </LearnLink>
                                      </Button>
                                      <Button size="xs" onClick={() => void copyLink(interview)}>
                                        {copied === interview.id ? (
                                          <Check className="size-3.5 text-good" aria-hidden />
                                        ) : (
                                          <Copy className="size-3.5" aria-hidden />
                                        )}
                                        {copied === interview.id ? 'Copied' : 'Copy candidate link'}
                                      </Button>
                                    </>
                                  ) : (
                                    <Button size="xs" asChild>
                                      <a
                                        href={interview.meetingUrl}
                                        target="_blank"
                                        rel="noreferrer"
                                      >
                                        <ExternalLink className="size-3.5" aria-hidden />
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
                </div>
                <div className="order-7 min-w-0 xl:order-none">
                  <SheetSection title="Team notes" description="Visible to your hiring team only">
                    {notesError ? (
                      <div>
                        <InlineAlert
                          tone="warn"
                          action={
                            <Button size="xs" variant="quiet" onClick={() => void load(true)}>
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
                        onChange={(event) => setNoteBody(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                            event.preventDefault();
                            if (busy !== 'note') void addNote();
                          }
                        }}
                        placeholder="A factual, job-relevant note… (⌘↵ to add)"
                      />
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[length:var(--fs-xs)] tabular-nums text-ink3">
                          {noteBody.length > NOTE_MAX_LENGTH * 0.8
                            ? `${noteBody.length.toLocaleString()} / ${NOTE_MAX_LENGTH.toLocaleString()}`
                            : null}
                        </span>
                        <Button
                          variant="ghost"
                          loading={busy === 'note'}
                          disabled={!noteBody.trim()}
                          onClick={() => void addNote()}
                        >
                          <MessageSquarePlus className="size-4" aria-hidden />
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
                                <span className="font-medium text-ink2">
                                  {note.authorName || 'Team member'}
                                </span>{' '}
                                · {formatEmployerDate(note.createdAt)}
                              </p>
                              <p className="mt-0.5 whitespace-pre-wrap text-sm text-ink2">
                                {note.body}
                              </p>
                            </div>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </SheetSection>
                </div>
              </div>
            </>
          ) : null}
        </div>
      </aside>
    </div>
  );
}
