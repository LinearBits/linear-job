import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRightIcon, CalendarClockIcon, CheckIcon, CopyIcon, VideoIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { Button } from '@linearbits/shared/ui/formControls';
import { useKeyedCopyFeedback } from '@/shell/jobsHostSeam';
import { createInterviewSession, deleteInterviewSession } from '@/platform/api/interviewApi';
import { publicBookingUrl } from '@/shell/jobsCalendlySeam';
import { useFeatureGate } from '@/shell/config/FeatureGate';
import { buildInterviewInviteUrl } from '@/shell/jobsShareStateSeam';
import { useEdited } from '@jobs/hooks/useEdited';
import { useUnsavedGuard } from '@jobs/hooks/useUnsavedGuard';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { useBookingLinks } from '@jobs/shell/pipeline/interviews/useBookingLinks';
import { useSchedulingAvailable } from '@jobs/shell/pipeline/useSchedulingAvailable';
import { SuggestionChips, SuggestionList } from '@jobs/shell/hub/templates/Suggestions';
import { TextTemplateTools } from '@jobs/shell/hub/templates/TextTemplateTools';
import { localTimezone } from '@jobs/lib/format';
import {
  createEmployerInterview,
  listEmployerInterviews,
  type ApplicantDetail,
  type EmployerInterview,
  type EmployerOrganization,
} from '@jobs/platform/api/employerApi';
import { defaultInterviewTimes, localDateTimeValue } from './employerCandidatesHelpers';
import { EmployerField, InlineAlert, compactError, inputClass, textareaClass } from './employerUi';
import { settleRoomAfterFailedSchedule } from './interviewRoomBooking';
import {
  INTERVIEW_LENGTHS,
  INTERVIEW_PLACES,
  INTERVIEW_ROUNDS,
  ROUND_NOTE_TEMPLATES,
  lengthLabel,
} from './interviewTemplates';

type Where = 'room' | 'link';

const NOTES_MAX_LENGTH = 10_000;

/**
 * Schedule an interview for one applicant. The default creates a LinearBits
 * Interview Room (a board with a shared editor and whiteboard) and sends the
 * candidate its invite link; a plain video link is the fallback when Interview
 * Room is not open to this account. Instead of fixing a time, the interviewer
 * can share their Scheduling booking link so the candidate picks one.
 *
 * The room is made before the interview is saved (the invite link goes in the
 * interview). When the save fails the room is removed, or, when the save may
 * have landed, checked first and kept for the next attempt.
 */
export function InterviewRoomScheduler({
  organization,
  applicant,
  applicantKey,
  onScheduled,
  onCancel,
}: {
  organization: EmployerOrganization;
  applicant: ApplicantDetail;
  applicantKey: string;
  onScheduled: (interview: EmployerInterview, roomSessionId: string | null) => void;
  onCancel: () => void;
}) {
  const gate = useFeatureGate();
  const roomAvailable = gate(['interview']);
  const schedulingAvailable = useSchedulingAvailable();
  const timezone = useMemo(() => localTimezone(), []);
  const [start, setStart] = useState(() => defaultInterviewTimes().start);
  const [end, setEnd] = useState(() => defaultInterviewTimes().end);
  const [where, setWhere] = useState<Where>(roomAvailable ? 'room' : 'link');
  const [meetingUrl, setMeetingUrl] = useState('');
  const [location, setLocation] = useState('');
  const [notes, setNotes] = useState('');
  const [roundId, setRoundId] = useState('');
  const round = INTERVIEW_ROUNDS.find((item) => item.id === roundId);
  const minutes = Math.round((new Date(end).getTime() - new Date(start).getTime()) / 60_000);
  const elsewhere = where === 'link' ? [meetingUrl.trim(), location.trim()] : ['', ''];
  useUnsavedGuard(useEdited(start, end, where, elsewhere, notes.trim()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // A room whose interview save failed in a way that could not be settled.
  const pendingRoomRef = useRef<{ id: string; link: string } | null>(null);
  // While the interview is being saved its room is in use: schedule() settles
  // it, then runs a discard asked for meanwhile (the form closed mid-save).
  const savingRef = useRef(false);
  const discardAfterSaveRef = useRef(false);
  const organizationId = organization.id;

  /** Remove a room left from a failed attempt unless an interview links to it. */
  const discardPendingRoom = useCallback(() => {
    const room = pendingRoomRef.current;
    if (!room) return;
    if (savingRef.current) {
      discardAfterSaveRef.current = true;
      return;
    }
    pendingRoomRef.current = null;
    void settleRoomAfterFailedSchedule({
      error: null,
      roomId: room.id,
      link: room.link,
      listInterviews: () => listEmployerInterviews(organizationId, applicantKey),
      deleteRoom: deleteInterviewSession,
    });
  }, [applicantKey, organizationId]);

  useEffect(() => discardPendingRoom, [discardPendingRoom]);

  /** Moving the start keeps the interview's length, so the end never lands before it. */
  const moveStart = (next: string) => {
    const length = new Date(end).getTime() - new Date(start).getTime();
    const nextStart = new Date(next).getTime();
    setStart(next);
    if (Number.isFinite(length) && length > 0 && Number.isFinite(nextStart)) {
      setEnd(localDateTimeValue(new Date(nextStart + length)));
    }
  };

  const setLength = (next: number) => {
    const from = new Date(start).getTime();
    if (Number.isFinite(from)) setEnd(localDateTimeValue(new Date(from + next * 60_000)));
  };

  /** Sets the length and the plan. A note someone wrote stays as it is. */
  const pickRound = (title: string) => {
    const next = INTERVIEW_ROUNDS.find((item) => item.title === title);
    if (!next) return;
    if (!notes.trim() || notes === round?.agenda) setNotes(next.agenda);
    setRoundId(next.id);
    setLength(next.minutes);
  };

  const schedule = async () => {
    if (savingRef.current || busy) return;
    const startsAt = new Date(start);
    const endsAt = new Date(end);
    if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) {
      setError('Choose an end time after the interview starts.');
      return;
    }
    if (startsAt.getTime() < Date.now()) {
      setError('Choose a start time in the future.');
      return;
    }
    if (where === 'link' && meetingUrl.trim() && !/^https:\/\//i.test(meetingUrl.trim())) {
      setError('Use an https:// meeting link.');
      return;
    }
    savingRef.current = true;
    setBusy(true);
    setError('');
    let roomSessionId: string | null = null;
    let link = meetingUrl.trim();
    try {
      if (where === 'room') {
        // A room kept from a failed attempt is reused, never doubled.
        if (!pendingRoomRef.current) {
          const room = await createInterviewSession(
            [round?.title, applicant.jobTitle, applicant.candidateName].filter(Boolean).join(' · '),
          );
          if (!room.ok || !room.data) {
            setError(
              room.ok
                ? 'The Interview Room could not be created. Try again.'
                : `${room.error || 'The Interview Room could not be created.'} You can use another video link instead.`,
            );
            return;
          }
          pendingRoomRef.current = {
            id: room.data.id,
            link: buildInterviewInviteUrl(
              { focus: 'canvas', sessionKind: 'interview' },
              room.data.roomCode ?? '',
              room.data.guestToken,
            ),
          };
        }
        roomSessionId = pendingRoomRef.current.id;
        link = pendingRoomRef.current.link;
      } else {
        discardPendingRoom();
      }
      const created = await createEmployerInterview(organizationId, applicantKey, {
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        timezone,
        ...(link ? { meetingUrl: link } : {}),
        ...(elsewhere[1] ? { location: elsewhere[1] } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      });
      pendingRoomRef.current = null;
      onScheduled(created, roomSessionId);
    } catch (nextError) {
      if (roomSessionId) {
        const settled = await settleRoomAfterFailedSchedule({
          error: nextError,
          roomId: roomSessionId,
          link,
          listInterviews: () => listEmployerInterviews(organizationId, applicantKey),
          deleteRoom: deleteInterviewSession,
        });
        if (settled.kind !== 'kept') pendingRoomRef.current = null;
        if (settled.kind === 'scheduled') {
          onScheduled(settled.interview, roomSessionId);
          return;
        }
      }
      setError(compactError(nextError));
    } finally {
      savingRef.current = false;
      setBusy(false);
      if (discardAfterSaveRef.current) {
        discardAfterSaveRef.current = false;
        discardPendingRoom();
      }
    }
  };

  return (
    <div className="grid gap-3 border-b border-edge p-4">
      <div className="grid gap-1.5">
        <h4 className="text-[length:var(--fs-sm)] font-medium text-ink2">Round</h4>
        <SuggestionChips
          label="Interview round"
          options={INTERVIEW_ROUNDS.map((item) => item.title)}
          value={round?.title ?? ''}
          onPick={pickRound}
        />
        <p className="text-[length:var(--fs-xs)] text-ink3">
          {round
            ? `${round.when}. ${round.minutes} minutes, with a plan in your team’s note.`
            : 'Sets the length and a plan for your team. You can change both.'}
        </p>
      </div>
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-[length:var(--fs-sm)] font-medium text-ink2">Where</legend>
        {roomAvailable ? (
          <label className="flex items-start gap-2 rounded-theme border border-[var(--jobs-hairline)] p-2.5 text-[length:var(--fs-sm)] text-ink transition-colors has-[:checked]:border-accent">
            <input
              type="radio"
              name={`interview-where-${applicantKey}`}
              checked={where === 'room'}
              onChange={() => setWhere('room')}
              className="mt-1"
            />
            <span>
              <span className="flex items-center gap-1.5 font-medium">
                <VideoIcon className="size-3.5 text-ink3" aria-hidden />
                LinearBits Interview Room
              </span>
              <span className="block text-[length:var(--fs-xs)] text-ink3">
                Shared code editor, whiteboard and notes. The candidate gets the invite link.
              </span>
            </span>
          </label>
        ) : null}
        <label className="flex items-start gap-2 rounded-theme border border-[var(--jobs-hairline)] p-2.5 text-[length:var(--fs-sm)] text-ink transition-colors has-[:checked]:border-accent">
          <input
            type="radio"
            name={`interview-where-${applicantKey}`}
            checked={where === 'link'}
            onChange={() => setWhere('link')}
            className="mt-1"
          />
          <span>
            <span className="font-medium">Another video link or in person</span>
            <span className="block text-[length:var(--fs-xs)] text-ink3">
              Paste a meeting link or add a location.
            </span>
          </span>
        </label>
      </fieldset>

      <div className="grid gap-3 sm:grid-cols-2">
        <EmployerField label="Starts" required>
          <input
            className={inputClass}
            type="datetime-local"
            value={start}
            onChange={(event) => moveStart(event.target.value)}
          />
        </EmployerField>
        <EmployerField label="Ends" required hint={`Times are in ${timezone}.`}>
          <input
            className={inputClass}
            type="datetime-local"
            value={end}
            onChange={(event) => setEnd(event.target.value)}
          />
        </EmployerField>
        <SuggestionChips
          label="Interview length"
          className="sm:col-span-2"
          options={INTERVIEW_LENGTHS.map(lengthLabel)}
          value={lengthLabel(minutes)}
          onPick={(option) => setLength(Number.parseInt(option, 10))}
        />
        {where === 'link' ? (
          <>
            <EmployerField label="Meeting link">
              <input
                className={inputClass}
                type="url"
                inputMode="url"
                value={meetingUrl}
                onChange={(event) => setMeetingUrl(event.target.value)}
                placeholder="https://meet.google.com/abc-defg-hij"
              />
            </EmployerField>
            <EmployerField label="Location">
              <input
                className={inputClass}
                value={location}
                onChange={(event) => setLocation(event.target.value)}
                placeholder="Our office. Ask for the hiring team at reception."
                list={`interview-places-${applicantKey}`}
              />
            </EmployerField>
            <SuggestionList id={`interview-places-${applicantKey}`} options={INTERVIEW_PLACES} />
          </>
        ) : null}
        <div className="sm:col-span-2">
          <EmployerField label="Note for your team" hint="Only your hiring team sees this.">
            <textarea
              className={cn(textareaClass, 'min-h-20')}
              value={notes}
              maxLength={NOTES_MAX_LENGTH}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="Omar leads, Lina takes notes. Go deep on the billing project."
            />
          </EmployerField>
          <TextTemplateTools
            className="mt-1.5"
            surface="employer-interview-plans"
            templates={ROUND_NOTE_TEMPLATES}
            context={{ candidate: applicant.candidateName, role: applicant.jobTitle }}
            noun="note"
            value={notes}
            onChange={setNotes}
            maxLength={NOTES_MAX_LENGTH}
            untouched={round?.agenda}
            label="Interview plans"
            editorPlaceholder={
              '- 5 min: introductions\n- 30 min: {{topic}}\n- 10 min: their questions'
            }
          />
        </div>
      </div>
      {error ? <InlineAlert>{error}</InlineAlert> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          variant="quiet"
          onClick={() => {
            discardPendingRoom();
            onCancel();
          }}
        >
          Cancel
        </Button>
        <Button variant="primary" loading={busy} onClick={() => void schedule()}>
          {where === 'room' ? 'Create room and notify' : 'Schedule and notify'}
        </Button>
      </div>
      {roomAvailable && schedulingAvailable && gate(['jobs_interviews']) ? (
        <BookingLinkOffer
          organizationName={organization.name}
          jobTitle={applicant.jobTitle}
          jobId={applicant.jobId}
        />
      ) : null}
    </div>
  );
}

/** Let the candidate choose the time: the interviewer's Learn Scheduling booking links. */
function BookingLinkOffer({
  organizationName,
  jobTitle,
  jobId,
}: {
  organizationName: string;
  jobTitle: string;
  jobId: string;
}) {
  const { state, retry } = useBookingLinks();
  const { copiedKey: copiedId, copy } = useKeyedCopyFeedback<string>();
  const [copyFailed, setCopyFailed] = useState(false);
  const [copying, setCopying] = useState(false);

  if (state.status === 'loading') {
    return (
      <p role="status" className="text-xs text-ink3">
        Loading booking links…
      </p>
    );
  }
  if (state.status === 'error') {
    return (
      <InlineAlert
        action={
          <Button variant="quiet" size="xs" onClick={retry}>
            Retry
          </Button>
        }
      >
        Couldn’t load your booking links.
      </InlineAlert>
    );
  }
  const links = state.links.filter(
    (type) =>
      type.kind === 'interview' &&
      !type.applicationId &&
      (!type.jobCompany || type.jobCompany === organizationName) &&
      (type.jobId ? type.jobId === jobId : !type.jobTitle || type.jobTitle === jobTitle),
  );
  const preferred =
    links.find((type) => type.jobId === jobId) ??
    links.find((type) => type.jobTitle === jobTitle) ??
    links[0];

  return (
    <div className="grid min-w-0 gap-2 border-t border-edge pt-3 text-xs text-ink2 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="flex items-center gap-1.5 font-medium text-ink">
          <CalendarClockIcon className="size-3.5 shrink-0 text-ink3" aria-hidden />
          Let the candidate choose a time
        </h4>
        <Button asChild size="xs" variant="quiet">
          <Link to={JOBS_PATHS.scheduler} target="_blank" rel="noopener noreferrer">
            Open Scheduler
            <ArrowUpRightIcon className="size-3.5" aria-hidden />
          </Link>
        </Button>
      </div>
      {preferred ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 flex-1 basis-40">
            Share your booking link “{preferred.title}” with the candidate.
          </span>
          <Button
            size="xs"
            loading={copying}
            onClick={async () => {
              setCopyFailed(false);
              setCopying(true);
              const copied = await copy(
                preferred.id,
                publicBookingUrl(preferred.publicToken),
              ).catch(() => false);
              setCopyFailed(!copied);
              setCopying(false);
            }}
          >
            {copiedId === preferred.id ? (
              <CheckIcon className="size-3.5 text-good" aria-hidden />
            ) : (
              <CopyIcon className="size-3.5" aria-hidden />
            )}
            {copiedId === preferred.id ? 'Copied' : 'Copy booking link'}
          </Button>
          {copyFailed ? (
            <span role="alert" className="basis-full text-bad">
              Could not copy the booking link. Open it in the Scheduler to share it.
            </span>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <p className="min-w-0 flex-1 basis-40">
            Create or enable an interview booking link for this role in Scheduler.
          </p>
          <Button size="xs" onClick={retry}>
            Refresh links
          </Button>
        </div>
      )}
    </div>
  );
}
