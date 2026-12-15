import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarClock, Check, Copy, Video } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { Button } from '@linearbits/shared/ui/formControls';
import { useKeyedCopyFeedback } from '@/hooks/useCopyFeedback';
import { createInterviewSession, deleteInterviewSession } from '@/platform/api/interviewApi';
import { listEventTypes, type CalendlyEventType } from '@/platform/api/calendlyApi';
import { publicBookingUrl } from '@/surfaces/career/calendly/calendlyUi';
import { useFeatureGate } from '@/shell/config/FeatureGate';
import { buildInterviewInviteUrl } from '@/store/navigation/shareState';
import { JOBS_PATHS } from '@jobs/jobsPaths';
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

type Where = 'room' | 'link';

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
  const timezone = useMemo(() => localTimezone(), []);
  const [start, setStart] = useState(() => defaultInterviewTimes().start);
  const [end, setEnd] = useState(() => defaultInterviewTimes().end);
  const [where, setWhere] = useState<Where>(roomAvailable ? 'room' : 'link');
  const [meetingUrl, setMeetingUrl] = useState('');
  const [location, setLocation] = useState('');
  const [notes, setNotes] = useState('');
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

  const schedule = async () => {
    if (busy) return;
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
    setBusy(true);
    setError('');
    let roomSessionId: string | null = null;
    let link = meetingUrl.trim();
    if (where === 'room') {
      // A room kept from a failed attempt is reused, never doubled.
      if (!pendingRoomRef.current) {
        const room = await createInterviewSession(
          `${applicant.jobTitle} · ${applicant.candidateName}`,
        );
        if (!room.ok || !room.data) {
          setBusy(false);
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
    savingRef.current = true;
    try {
      const created = await createEmployerInterview(organizationId, applicantKey, {
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        timezone,
        ...(link ? { meetingUrl: link } : {}),
        ...(location.trim() ? { location: location.trim() } : {}),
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
                <Video className="size-3.5 text-ink3" aria-hidden />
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
        {where === 'link' ? (
          <>
            <EmployerField label="Meeting link">
              <input
                className={inputClass}
                type="url"
                inputMode="url"
                value={meetingUrl}
                onChange={(event) => setMeetingUrl(event.target.value)}
                placeholder="https://"
              />
            </EmployerField>
            <EmployerField label="Location">
              <input
                className={inputClass}
                value={location}
                onChange={(event) => setLocation(event.target.value)}
                placeholder="Office, room or phone"
              />
            </EmployerField>
          </>
        ) : null}
        <div className="sm:col-span-2">
          <EmployerField label="Note for your team" hint="Only your hiring team sees this.">
            <textarea
              className={cn(textareaClass, 'min-h-20')}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="Panel, focus areas (system design, coding), anything to prepare…"
            />
          </EmployerField>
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
      <BookingLinkOffer organizationName={organization.name} jobTitle={applicant.jobTitle} />
    </div>
  );
}

/** Let the candidate choose the time: the interviewer's Learn Scheduling booking links. */
function BookingLinkOffer({
  organizationName,
  jobTitle,
}: {
  organizationName: string;
  jobTitle: string;
}) {
  const gate = useFeatureGate();
  const schedulingOpen = gate(['interview']);
  const [links, setLinks] = useState<CalendlyEventType[] | null>(null);
  const { copiedKey: copiedId, copy } = useKeyedCopyFeedback<string>();
  const [copyFailed, setCopyFailed] = useState(false);

  useEffect(() => {
    if (!schedulingOpen) return;
    let alive = true;
    void listEventTypes().then((types) => {
      if (!alive) return;
      setLinks(
        (types ?? []).filter(
          (type) => type.status === 'active' && type.linkEnabled && type.kind === 'interview',
        ),
      );
    });
    return () => {
      alive = false;
    };
  }, [schedulingOpen]);

  if (!schedulingOpen || links === null) return null;
  const preferred =
    links.find(
      (type) =>
        type.jobTitle === jobTitle && (!type.jobCompany || type.jobCompany === organizationName),
    ) ?? links[0];

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-theme border border-dashed border-edge p-2.5 text-[length:var(--fs-xs)] text-ink3">
      <CalendarClock className="size-3.5 shrink-0" aria-hidden />
      {preferred ? (
        <>
          <span className="min-w-0 flex-1">
            Or let the candidate pick a time with your booking link “{preferred.title}”.
          </span>
          <Button
            size="xs"
            onClick={() => {
              setCopyFailed(false);
              void copy(preferred.id, publicBookingUrl(preferred.publicToken)).then((ok) =>
                setCopyFailed(!ok),
              );
            }}
          >
            {copiedId === preferred.id ? (
              <Check className="size-3.5 text-good" aria-hidden />
            ) : (
              <Copy className="size-3.5" aria-hidden />
            )}
            {copiedId === preferred.id ? 'Copied' : 'Copy booking link'}
          </Button>
          {copyFailed ? (
            <span role="alert" className="basis-full text-bad">
              Could not copy the booking link. Open it in the Scheduler to share it.
            </span>
          ) : null}
        </>
      ) : (
        <span className="min-w-0 flex-1">
          Want candidates to pick a time?{' '}
          <Link to={JOBS_PATHS.scheduler} className="font-medium text-accent hover:underline">
            Create an interview booking link in the Scheduler
          </Link>
          .
        </span>
      )}
    </div>
  );
}
