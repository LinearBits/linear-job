import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CalendarPlusIcon,
  CheckIcon,
  ChevronRightIcon,
  ClipboardListIcon,
  MailIcon,
  MessageSquareIcon,
  PhoneIcon,
  ShieldCheckIcon,
  XIcon,
} from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { useKeyedCopyFeedback } from '@/shell/jobsHostSeam';
import { track } from '@/lib/analytics/track';
import { useBodyScrollLock } from '@/lib/utils/useBodyScrollLock';
import { useFocusTrap } from '@/lib/utils/useFocusTrap';
import { PanelContext } from '@jobs/hooks/panelContext';
import { EmployerScorecardPanel } from './EmployerScorecardPanel';
import { useGuardedClose } from '@jobs/hooks/useGuardedClose';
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
  inputClass,
} from './employerUi';
import { SubmittedResume } from './SubmittedResume';
import {
  CandidateInterviewsSection,
  CandidateNotesSection,
  SheetSection,
} from './CandidateDetailSections';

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
  useBodyScrollLock(true);

  const [detail, setDetail] = useState<ApplicantDetail | null>(null);
  const detailRef = useRef<ApplicantDetail | null>(null);
  detailRef.current = detail;
  const addingNoteRef = useRef(false);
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
  const panel = useGuardedClose(onClose, {
    dirty: Boolean(noteBody.trim()),
    discardBody: 'What you wrote about this candidate has not been saved.',
    busy: busy === 'note',
  });
  const close = () => void panel.close();
  useFocusTrap(true, panelRef, { onEscape: close, initialFocusSelector: '[data-drawer-close]' });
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
    if (!body || addingNoteRef.current || busy === 'note') return;
    addingNoteRef.current = true;
    setBusy('note');
    setNotesError('');
    try {
      const note = await addEmployerApplicantNote(organization.id, applicantKey, body);
      setNotes((current) => [note, ...current]);
      setNoteBody((current) => (current.trim() === body ? '' : current));
    } catch (nextError) {
      setNotesError(compactError(nextError));
    } finally {
      addingNoteRef.current = false;
      setBusy('');
    }
  };

  const addQuestionToNote = (question: string) =>
    setNoteBody((current) => [current.trimEnd(), `Ask: ${question}`].filter(Boolean).join('\n'));

  // Every application has a conversation in the Hiring inbox; messaging there
  // keeps the thread shared with the team and notifies the candidate in app.
  const openConversation = async () => {
    if (!detail || !onOpenConversation) return;
    setBusy('message');
    setMessageError('');
    try {
      // Backend list endpoint only supports q/unreadOnly/limit/offset (no applicantId filter).
      const query = detail.candidateEmail || detail.candidateName;
      let offset = 0;
      let thread;
      while (!thread) {
        const page = await listEmployerMessageThreads(organization.id, {
          q: query,
          limit: 50,
          ...(offset > 0 ? { offset } : {}),
        });
        thread = page.items.find((item) => item.applicantId === applicantKey);
        if (thread || page.items.length === 0 || offset + page.items.length >= page.total) break;
        offset += page.items.length;
      }
      if (thread) {
        track('jobs_candidate_message');
        await panel.close(() => onOpenConversation(thread.id));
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
    <PanelContext.Provider value={panel}>
      <div
        className="jobs-dialog-backdrop fixed inset-0 z-[var(--z-modal,100)] flex justify-end"
        role="presentation"
      >
        <button
          type="button"
          tabIndex={-1}
          aria-hidden
          className="absolute inset-0 cursor-default"
          onClick={close}
        />
        <aside
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="candidate-detail-title"
          className="jobs-dialog relative z-10 h-full w-full max-w-xl overflow-y-auto overscroll-contain rounded-none border-y-0 border-e-0 bg-bg sm:rounded-s-[calc(var(--radius)+0.5rem)] xl:max-w-[62rem]"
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
                  <CheckIcon className="size-4 text-good" aria-hidden />
                ) : (
                  <ClipboardListIcon className="size-4" aria-hidden />
                )}
              </Button>
            ) : null}
            <Button
              data-drawer-close
              size="icon"
              variant="quiet"
              aria-label="Close candidate"
              onClick={close}
            >
              <XIcon className="size-4" aria-hidden />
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
                          <MailIcon className="size-3.5 shrink-0 text-ink3" aria-hidden />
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
                          <PhoneIcon className="size-3.5 shrink-0 text-ink3" aria-hidden />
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
                        <ShieldCheckIcon className="size-3.5 shrink-0 text-good" aria-hidden />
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
                        <SubmittedResume
                          organizationId={organization.id}
                          submissionId={applicantKey}
                          file={detail.submittedResume}
                          onAddQuestion={addQuestionToNote}
                          isAdded={(question) => noteBody.includes(question)}
                        />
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
                              <dt className="text-[12px] font-medium text-ink3">
                                {answer.question}
                              </dt>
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
                <div className="contents xl:grid xl:min-w-0 xl:content-start xl:gap-4 xl:border-s xl:border-[var(--jobs-hairline)] xl:ps-5">
                  <div className="order-2 grid min-w-0 gap-2.5 xl:order-none">
                    <div className="grid gap-2.5 rounded-theme bg-[var(--jobs-muted-fill)] p-2.5 sm:grid-cols-2">
                      <EmployerField
                        label="Stage"
                        hint={
                          terminal
                            ? 'A final stage; this application cannot be reopened.'
                            : undefined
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
                                {index > 0 ? (
                                  <ChevronRightIcon className="size-3" aria-hidden />
                                ) : null}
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
                            <MessageSquareIcon className="size-4" aria-hidden />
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
                            <MailIcon className="size-4" aria-hidden />
                            Email
                          </a>
                        </Button>
                      ) : null}
                      {!terminal ? (
                        <Button onClick={() => setScheduling(true)} disabled={scheduling}>
                          <CalendarPlusIcon className="size-4" aria-hidden />
                          Schedule interview
                        </Button>
                      ) : null}
                    </div>
                    {summaryError ? <InlineAlert>{summaryError}</InlineAlert> : null}
                    {messageError ? <InlineAlert>{messageError}</InlineAlert> : null}
                  </div>
                  <div className="order-5 min-w-0 xl:order-none">
                    <CandidateInterviewsSection
                      organization={organization}
                      detail={detail}
                      applicantKey={applicantKey}
                      interviews={interviews}
                      interviewError={interviewError}
                      scheduling={scheduling}
                      rooms={rooms}
                      busy={busy}
                      copied={copied}
                      onCancelScheduling={() => setScheduling(false)}
                      onScheduled={(created, roomSessionId) => {
                        setInterviews((current) => [created, ...current]);
                        if (roomSessionId) {
                          setRooms((current) => ({ ...current, [created.id]: roomSessionId }));
                        }
                        setScheduling(false);
                        track('jobs_interview_book', { signed_in: 'yes' });
                        // Scheduling advances an early-stage candidate; it never
                        // reopens a final stage or moves an offer back.
                        setDetail((curr) =>
                          curr && shouldAdvanceToInterview(curr.stage)
                            ? { ...curr, stage: 'interview' as const }
                            : curr,
                        );
                        const current = detailRef.current;
                        if (current && shouldAdvanceToInterview(current.stage)) {
                          onApplicantChange({ ...current, stage: 'interview' as const });
                        }
                      }}
                      onChangeStatus={(interview, status) =>
                        void changeInterviewStatus(interview, status)
                      }
                      onCopyLink={(interview) => void copyLink(interview)}
                    />
                  </div>
                  <div className="order-6 min-w-0 xl:order-none">
                    <EmployerScorecardPanel
                      organizationId={organization.id}
                      submissionId={applicantKey}
                    />
                  </div>
                  <div className="order-7 min-w-0 xl:order-none">
                    <CandidateNotesSection
                      notes={notes}
                      notesError={notesError}
                      noteBody={noteBody}
                      templateContext={{ candidate: detail.candidateName, role: detail.jobTitle }}
                      busy={busy}
                      onRetryNotes={() => void load(true)}
                      onNoteBodyChange={setNoteBody}
                      onAddNote={() => void addNote()}
                    />
                  </div>
                </div>
              </>
            ) : null}
          </div>
        </aside>
      </div>
    </PanelContext.Provider>
  );
}
