import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRightIcon,
  CalendarClockIcon,
  CheckIcon,
  ClipboardListIcon,
  ClockIcon,
  CopyIcon,
  Link2Icon,
  MessagesSquareIcon,
  StarIcon,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { Button } from '@linearbits/shared/ui/formControls';
import { Skeleton } from '@linearbits/design/components';
import { useKeyedCopyFeedback } from '@/shell/jobsHostSeam';
import { calendlyHashBody } from '@/lib/navigation/calendlyRoute';
import {
  CALENDLY_COPY_FEEDBACK_MS,
  durationLabel,
  publicBookingUrl,
} from '@/shell/jobsCalendlySeam';
import { useFeatureGate } from '@/platform/config/useSiteConfigFeatures';
import { JobsSegmented } from '@jobs/design/components/JobsCommandRow';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { DEFAULT_PAD, PAD_TEXT_LIMIT } from '@jobs/shell/deviceNotes/interviewPad';
import { useSyncedInterviewPad } from '@jobs/shell/deviceNotes/useSyncedNotes';
import { TextTemplateTools } from '@jobs/shell/hub/templates/TextTemplateTools';
import { SideSheet } from '../SideSheet';
import { useSchedulingAvailable } from '../useSchedulingAvailable';
import { useBookingLinks } from './useBookingLinks';
import {
  DEBRIEF_TEMPLATES,
  PITCH_CATEGORIES,
  PITCH_TEMPLATES,
  QUESTION_CATEGORIES,
  QUESTION_TEMPLATES,
} from './interviewNoteTemplates';
import { useNextJobsInterview, type UpcomingJobsInterview } from './learnInterviewBridge';

const MAX_LINKS = 3;
const PREP_FLAGS = ['jobs_interviews'] as const;

/** Upcoming scheduled interview card linking directly into Jobs Mock Interviews. */
function UpcomingInterviewCallout({ next }: { next: UpcomingJobsInterview }) {
  const when = new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(next.startsAt));

  return (
    <div
      role="note"
      className="grid min-w-0 gap-2 rounded-theme border border-[var(--jobs-hairline)] bg-[var(--jobs-muted-fill)] p-2.5 text-xs leading-5 text-ink2 [overflow-wrap:anywhere]"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-medium text-ink">{next.companyName || next.title}</p>
        {next.countdownLabel ? (
          <span className="text-[12px] font-medium text-accent">{next.countdownLabel}</span>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-x-2 text-[12px] text-ink3">
        <time dateTime={next.startsAt}>{when}</time>
        {next.location ? <span>· {next.location}</span> : null}
      </div>
      <Button size="xs" variant="primary" className="justify-self-start" asChild>
        <Link to={JOBS_PATHS.mockInterviews}>
          <MessagesSquareIcon className="h-3 w-3" aria-hidden />
          Practice in Mock Interviews
        </Link>
      </Button>
    </div>
  );
}

/** A titled block inside the Interviews rail: small icon, title, actions on the right. */
function RailSection({
  id,
  icon: Icon,
  title,
  actions,
  children,
}: {
  id: string;
  icon: LucideIcon;
  title: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="grid min-w-0 gap-2 p-3">
      <div className="flex min-h-7 items-center gap-1.5">
        <Icon className="size-3.5 shrink-0 text-ink3" aria-hidden />
        <h2 id={id} className="min-w-0 flex-1 text-[13px] font-semibold text-ink">
          {title}
        </h2>
        {actions ? <div className="flex shrink-0 items-center gap-1">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

/** Mock interview practice within Jobs + countdown to the soonest scheduled round. */
function MockPracticeSection() {
  const next = useNextJobsInterview();

  return (
    <RailSection id="interview-prep-mock" icon={CalendarClockIcon} title="Mock interviews">
      {next ? (
        <UpcomingInterviewCallout next={next} />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[length:var(--fs-xs)] text-ink3">
          <span className="min-w-0">Rehearse interview rounds and feedback inside Jobs.</span>
          <Button size="xs" asChild>
            <Link to={JOBS_PATHS.mockInterviews}>
              <MessagesSquareIcon className="h-3 w-3" aria-hidden />
              Open Mock Interviews
            </Link>
          </Button>
        </div>
      )}
    </RailSection>
  );
}

/** Shareable booking links, copyable without leaving the tracker. */
function BookingLinksSection() {
  const { state, retry } = useBookingLinks();
  const [copying, setCopying] = useState('');
  const [failedUrl, setFailedUrl] = useState('');
  const { copiedKey, copy, reset } = useKeyedCopyFeedback<string>(CALENDLY_COPY_FEEDBACK_MS);
  const shareable = state.status === 'ready' ? state.links.slice(0, MAX_LINKS) : [];

  async function copyLink(id: string, url: string) {
    reset();
    setCopying(id);
    setFailedUrl('');
    const copied = await copy(id, url).catch(() => false);
    if (!copied) setFailedUrl(url);
    setCopying('');
  }

  return (
    <RailSection
      id="interview-prep-links"
      icon={Link2Icon}
      title="Booking links"
      actions={
        <Link to={JOBS_PATHS.scheduler} className="jobs-card__link">
          Scheduler
          <ArrowRightIcon className="h-3 w-3" aria-hidden />
        </Link>
      }
    >
      {state.status === 'loading' ? (
        <div role="status" aria-label="Loading your booking links" className="grid gap-1.5">
          <Skeleton className="h-7 w-full" />
        </div>
      ) : state.status === 'error' ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 text-xs text-bad"
        >
          <span>Couldn’t load your booking links.</span>
          <Button variant="quiet" size="xs" onClick={retry}>
            Retry
          </Button>
        </div>
      ) : shareable.length === 0 ? (
        <p className="text-[length:var(--fs-xs)] text-ink3">
          No active booking links. Publish one in Scheduler so people can choose a time.
        </p>
      ) : (
        <ul className="divide-y divide-[var(--jobs-hairline)]">
          {shareable.map((et) => (
            <li
              key={et.id}
              className="flex items-center justify-between gap-2 py-1.5 first:pt-0 last:pb-0"
            >
              <span className="min-w-0">
                <span className="block truncate text-[13px] font-medium text-ink">{et.title}</span>
                <span className="inline-flex items-center gap-1 text-[length:var(--fs-xs)] text-ink3">
                  <ClockIcon className="h-3 w-3" aria-hidden />
                  {durationLabel(et.durationMinutes)}
                </span>
              </span>
              <Button
                variant="ghost"
                size="xs"
                loading={copying === et.id}
                disabled={Boolean(copying) && copying !== et.id}
                aria-label={
                  copiedKey === et.id ? `${et.title} link copied` : `Copy ${et.title} link`
                }
                onClick={() => void copyLink(et.id, publicBookingUrl(et.publicToken))}
              >
                {copiedKey === et.id ? (
                  <CheckIcon className="h-3.5 w-3.5" aria-hidden />
                ) : (
                  <CopyIcon className="h-3.5 w-3.5" aria-hidden />
                )}
                {copiedKey === et.id ? 'Copied' : 'Copy'}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {failedUrl ? (
        <label className="grid min-w-0 gap-1 text-xs text-ink2">
          <span role="alert">Couldn’t copy the link. Copy it from this field.</span>
          <input
            className="min-w-0 rounded-theme border border-edge bg-panel p-2 text-ink focus-visible:ring-2 focus-visible:ring-accent"
            readOnly
            value={failedUrl}
            onFocus={(event) => event.currentTarget.select()}
          />
        </label>
      ) : null}
      <div className="flex flex-wrap gap-2 border-t border-[var(--jobs-hairline)] pt-2">
        <Button asChild size="xs" variant="ghost">
          <Link to={`${JOBS_PATHS.scheduler}#${calendlyHashBody({ tab: 'availability' })}`}>
            Availability
          </Link>
        </Button>
        <Button asChild size="xs" variant="ghost">
          <Link to={`${JOBS_PATHS.scheduler}#${calendlyHashBody({ tab: 'bookings' })}`}>
            Bookings
          </Link>
        </Button>
      </div>
    </RailSection>
  );
}

const PAD_FIELD =
  'w-full rounded-lg border border-edge bg-panel px-2.5 py-1.5 font-normal leading-5 text-ink placeholder:text-ink3';

const PAD_STATUS = {
  device: 'Saved on this device',
  synced: 'Saved to your account',
  unsynced: 'Not saved to your account yet; kept on this device',
} as const;

/** The prep pad (pitch cues, questions to ask, debrief) in a side sheet, kept with the account. */
function InterviewPrepSheet({ onClose }: { onClose: () => void }) {
  const { pad, update: updatePad, status, problem } = useSyncedInterviewPad();
  const company = useNextJobsInterview()?.companyName;
  const context = company ? { company } : undefined;

  return (
    <SideSheet
      title="Prep notes"
      subtitle={problem ? `Not saved to your account: ${problem}` : PAD_STATUS[status]}
      icon={ClipboardListIcon}
      hue="violet"
      onClose={onClose}
      actions={
        <JobsSegmented
          label="Cheatsheet or post-interview debrief"
          size="sm"
          value={pad.mode}
          options={[
            { id: 'cheatsheet', label: 'Cheatsheet' },
            { id: 'debrief', label: 'Debrief' },
          ]}
          onChange={(mode) => updatePad({ mode })}
        />
      }
    >
      {pad.mode === 'cheatsheet' ? (
        <div
          className="grid gap-3 text-[length:var(--fs-xs)]"
          data-testid="interview-cheatsheet-view"
        >
          <label className="grid gap-1 font-medium text-ink2">
            <span>STAR stories and 60-second pitch</span>
            <textarea
              rows={6}
              value={pad.pitchNotes}
              onChange={(e) => updatePad({ pitchNotes: e.target.value })}
              placeholder="Checkout took nine seconds on phones. I measured it, removed two calls, and it dropped to three."
              maxLength={PAD_TEXT_LIMIT}
              className={PAD_FIELD}
            />
          </label>
          <TextTemplateTools
            surface="interview-pitch"
            templates={PITCH_TEMPLATES}
            categories={PITCH_CATEGORIES}
            context={context}
            noun="notes"
            value={pad.pitchNotes}
            onChange={(pitchNotes) => updatePad({ pitchNotes })}
            maxLength={PAD_TEXT_LIMIT}
            label="Pitch and story templates"
          />
          <label className="grid gap-1 font-medium text-ink2">
            <span>Questions to ask the interviewer</span>
            <textarea
              rows={5}
              value={pad.questionsToAsk}
              onChange={(e) => updatePad({ questionsToAsk: e.target.value })}
              placeholder="What should this person have done by the end of the first three months?"
              maxLength={PAD_TEXT_LIMIT}
              className={PAD_FIELD}
            />
          </label>
          <TextTemplateTools
            surface="interview-questions"
            templates={QUESTION_TEMPLATES}
            categories={QUESTION_CATEGORIES}
            context={context}
            noun="questions"
            value={pad.questionsToAsk}
            untouched={DEFAULT_PAD.questionsToAsk}
            onChange={(questionsToAsk) => updatePad({ questionsToAsk })}
            maxLength={PAD_TEXT_LIMIT}
            label="Question lists"
          />
        </div>
      ) : (
        <div className="grid gap-3 text-[length:var(--fs-xs)]" data-testid="interview-debrief-view">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-ink2">How it went</span>
            <div
              className="flex items-center gap-0.5"
              role="group"
              aria-label="Round confidence rating"
            >
              {[1, 2, 3, 4, 5].map((rating) => (
                <button
                  tabIndex={0}
                  key={rating}
                  type="button"
                  aria-label={`Rate confidence ${rating} of 5`}
                  aria-pressed={pad.confidence === rating}
                  onClick={() => updatePad({ confidence: rating })}
                  className="grid size-7 place-items-center rounded text-warn hover:bg-panel2"
                >
                  <StarIcon
                    className="h-3.5 w-3.5"
                    fill={rating <= pad.confidence ? 'currentColor' : 'none'}
                    aria-hidden
                  />
                </button>
              ))}
            </div>
          </div>
          <label className="grid gap-1 font-medium text-ink2">
            <span>Questions asked and takeaways</span>
            <textarea
              rows={8}
              value={pad.debriefTakeaways}
              onChange={(e) => updatePad({ debriefTakeaways: e.target.value })}
              placeholder="Asked: merge overlapping bookings. I missed the empty list. Thank Omar for being honest about on-call."
              maxLength={PAD_TEXT_LIMIT}
              className={PAD_FIELD}
            />
          </label>
          <TextTemplateTools
            surface="interview-debriefs"
            templates={DEBRIEF_TEMPLATES}
            context={context}
            noun="debrief"
            value={pad.debriefTakeaways}
            onChange={(debriefTakeaways) => updatePad({ debriefTakeaways })}
            maxLength={PAD_TEXT_LIMIT}
            label="Debrief templates"
          />
        </div>
      )}
    </SideSheet>
  );
}

/**
 * The Interviews rail: one card holding `leading` (the calendar), your
 * interview date, booking links, and a button to the prep notes sheet.
 * Nothing at all when it would be empty.
 */
export function InterviewSidebar({ leading }: { leading?: ReactNode } = {}) {
  const gate = useFeatureGate();
  const scheduling = useSchedulingAvailable();
  const setup = gate(PREP_FLAGS);
  const visible = scheduling || setup;
  const split = Boolean(leading && visible);
  const [prepOpen, setPrepOpen] = useState(false);
  if (!visible && !leading) return null;
  return (
    <aside
      className={cn(
        'jobs-card grid min-w-0 self-start overflow-hidden xl:sticky xl:top-3',
        split && 'md:grid-cols-2 xl:grid-cols-1',
      )}
      aria-label="Interview calendar and prep"
    >
      {leading ? (
        <div
          className={cn(
            'min-w-0 p-3',
            split && 'md:border-r md:border-[var(--jobs-hairline)] xl:border-r-0',
          )}
        >
          {leading}
        </div>
      ) : null}
      {visible ? (
        <div
          className={cn(
            'grid min-w-0 content-start divide-y divide-[var(--jobs-hairline)]',
            leading && 'border-t border-[var(--jobs-hairline)] md:border-t-0 xl:border-t',
          )}
        >
          {setup ? <MockPracticeSection /> : null}
          {scheduling ? <BookingLinksSection /> : null}
          <div className="flex items-center gap-2 px-3 py-2">
            <ClipboardListIcon className="size-3.5 shrink-0 text-ink3" aria-hidden />
            <span className="min-w-0 flex-1 truncate text-[length:var(--fs-xs)] text-ink3">
              Pitch, questions to ask, debrief
            </span>
            <Button size="xs" variant="quiet" onClick={() => setPrepOpen(true)}>
              Prep notes
              <ArrowRightIcon className="h-3 w-3" aria-hidden />
            </Button>
          </div>
        </div>
      ) : null}
      {prepOpen ? <InterviewPrepSheet onClose={() => setPrepOpen(false)} /> : null}
    </aside>
  );
}
