import { useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { LIVE_READ } from '@jobs/platform/api/liveRead';
import { Link } from 'react-router-dom';
import { CalendarClockIcon, CalendarCogIcon, ClockIcon, Share2Icon } from 'lucide-react';
import {
  createEventType,
  getAvailability,
  listEventTypes,
  replaceRules,
  type CalendlyEventType,
} from '@/platform/api/calendlyApi';
import { Button } from '@linearbits/shared/ui/formControls';
import { Notice, Skeleton } from '@linearbits/design/components';
import { PillChoiceGroup, SyntaxClauseChip } from '@linearbits/design/ui/DialogStudio';
import { ShareEventModal } from '@/shell/jobsCalendlyShareSeam';
import type { Application, JobSummary } from '@jobs/shell/jobs/data/jobsApi';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { SideSheet } from '../SideSheet';
import '../playCards.css';

/** Mon–Fri, 9–5 — a fresh link with no weekly hours would offer no times at all. */
const DEFAULT_RULES = [1, 2, 3, 4, 5].map((dayOfWeek) => ({
  dayOfWeek,
  startMinute: 9 * 60,
  endMinute: 17 * 60,
}));

export function findInterviewEventType(
  list: readonly CalendlyEventType[],
  job: JobSummary,
): CalendlyEventType | undefined {
  return list.find(
    (eventType) =>
      eventType.kind === 'interview' &&
      (job.source !== 'local'
        ? eventType.jobId === job.id
        : eventType.jobTitle === job.title && eventType.jobCompany === job.companyName),
  );
}

type Phase =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; eventType: CalendlyEventType | null; hasHours: boolean };

/**
 * Create (or reopen) this job's interview booking link, then share it. The link
 * itself — hours, bookings, reminders — is managed in the Scheduler tab.
 */
export function ScheduleInterviewDrawer({
  job,
  application,
  onClose,
}: {
  job: JobSummary;
  application: Application | null;
  onClose: () => void;
}) {
  const runtime = useAppRuntime();
  const [busy, setBusy] = useState(false);
  const creatingRef = useRef(false);
  const [durationMinutes, setDurationMinutes] = useState<'30' | '45' | '60'>('45');
  const [notice, setNotice] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const durationOptions = useMemo(
    () => [
      { value: '30' as const, label: '30 min' },
      { value: '45' as const, label: '45 min' },
      { value: '60' as const, label: '60 min' },
    ],
    [],
  );

  // Keyed on what identifies the posting: the parent hands a fresh job object
  // on every application update, which used to refetch and flash the loader.
  const jobRef = useRef(job);
  jobRef.current = job;
  const jobKey = `${job.source}:${job.id}:${job.title}:${job.companyName}`;
  const scheduleQuery = useQuery(
    {
      queryKey: ['jobs', 'schedule-interview-drawer', jobKey],
      queryFn: async () => {
        const [eventTypes, availability] = await Promise.all([listEventTypes(), getAvailability()]);
        if (!eventTypes || !availability) {
          throw new Error('Scheduling could not be loaded.');
        }
        return {
          eventType: findInterviewEventType(eventTypes, jobRef.current) ?? null,
          hasHours: availability.rules.length > 0,
        };
      },
      ...LIVE_READ,
    },
    runtime.queryClient,
  );
  const phase: Phase =
    scheduleQuery.isPending || (scheduleQuery.isFetching && !scheduleQuery.data)
      ? { kind: 'loading' }
      : scheduleQuery.isError
        ? { kind: 'error', message: 'Scheduling could not be loaded.' }
        : { kind: 'ready', ...scheduleQuery.data };

  const create = async () => {
    if (phase.kind !== 'ready' || creatingRef.current || busy) return;
    creatingRef.current = true;
    setBusy(true);
    setNotice(null);
    try {
      if (!phase.hasHours) {
        const saved = await replaceRules(DEFAULT_RULES);
        if (!saved || saved.rules.length === 0) {
          setNotice(
            'Your weekly hours could not be set. Set them in the Scheduler, then try again.',
          );
          return;
        }
        runtime.queryClient.setQueryData(['jobs', 'schedule-interview-drawer', jobKey], {
          eventType: phase.eventType,
          hasHours: true,
        });
      }
      const eventType = await createEventType({
        title: `Interview — ${job.companyName || job.title}`,
        kind: 'interview',
        durationMinutes: Number(durationMinutes),
        ...(job.source !== 'local' ? { jobId: job.id } : {}),
        ...(application ? { applicationId: application.id } : {}),
        jobTitle: job.title,
        jobCompany: job.companyName,
      });
      if (!eventType) {
        setNotice('The booking link could not be created. Try again.');
        return;
      }
      runtime.queryClient.setQueryData(['jobs', 'schedule-interview-drawer', jobKey], {
        eventType,
        hasHours: true,
      });
      setSharing(true);
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : 'The booking link could not be created. Try again.',
      );
    } finally {
      creatingRef.current = false;
      setBusy(false);
    }
  };

  return (
    <SideSheet
      title="Interview booking link"
      subtitle={[job.title, job.companyName].filter(Boolean).join(' · ')}
      icon={CalendarClockIcon}
      hue="amber"
      loading={busy || scheduleQuery.isFetching}
      onClose={onClose}
      busy={busy}
    >
      {phase.kind === 'loading' ? (
        <div className="grid gap-2" role="status" aria-label="Loading scheduling">
          <Skeleton className="h-6 w-2/3" />
          <Skeleton className="h-20 w-full" />
        </div>
      ) : phase.kind === 'error' ? (
        <Notice
          badge="Unavailable"
          badgeTone="warning"
          title={phase.message}
          actions={
            <Button size="xs" onClick={() => void scheduleQuery.refetch()}>
              Retry
            </Button>
          }
        />
      ) : (
        <div className="grid gap-3">
          <p className="text-[length:var(--fs-xs)] text-ink3">
            One link; the recruiter picks a time inside your weekly hours.
          </p>
          {phase.eventType ? (
            <div className="grid gap-2.5 rounded-lg border border-edge p-3">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold tracking-[-0.01em] text-ink">
                    {phase.eventType.title}
                  </p>
                  <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[length:var(--fs-xs)] text-ink3">
                    <span className="inline-flex items-center gap-1">
                      <ClockIcon className="h-3 w-3" aria-hidden />
                      {phase.eventType.durationMinutes} minutes
                    </span>
                    <span className="jobs-tag">
                      <span
                        className={`jobs-dot ${phase.eventType.linkEnabled ? 'jobs-dot--good' : 'jobs-dot--neutral'}`}
                        aria-hidden
                      />
                      {phase.eventType.linkEnabled ? 'Link is live' : 'Link is turned off'}
                    </span>
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" size="sm" onClick={() => setSharing(true)}>
                  <Share2Icon className="h-3.5 w-3.5" aria-hidden />
                  Share link
                </Button>
                <Button asChild size="sm" variant="quiet">
                  <Link to={JOBS_PATHS.scheduler}>
                    <CalendarCogIcon className="h-3.5 w-3.5" aria-hidden />
                    Manage in Scheduler
                  </Link>
                </Button>
              </div>
            </div>
          ) : (
            <div className="grid gap-3">
              <div className="grid gap-1.5">
                <div className="flex items-center gap-1.5 text-[length:var(--fs-xs)] font-medium text-ink2">
                  <span id="schedule-interview-duration-label">Interview length</span>
                  <SyntaxClauseChip>for</SyntaxClauseChip>
                </div>
                <PillChoiceGroup
                  aria-labelledby="schedule-interview-duration-label"
                  options={durationOptions}
                  value={durationMinutes}
                  onChange={setDurationMinutes}
                  disabled={busy}
                  size="sm"
                />
              </div>
              {!phase.hasHours ? (
                <p className="text-[length:var(--fs-xs)] text-ink2">
                  No weekly hours yet: we start you on weekdays, 9 to 5. Change them in the
                  Scheduler.
                </p>
              ) : null}
              <div>
                <Button variant="primary" size="sm" loading={busy} onClick={() => void create()}>
                  {busy ? null : <CalendarClockIcon className="h-3.5 w-3.5" aria-hidden />}
                  Create booking link
                </Button>
              </div>
            </div>
          )}
          {notice ? <Notice badge="Not saved" badgeTone="warning" title={notice} /> : null}
        </div>
      )}
      <ShareEventModal
        open={sharing && phase.kind === 'ready' && Boolean(phase.eventType)}
        eventType={phase.kind === 'ready' ? phase.eventType : null}
        onClose={() => setSharing(false)}
      />
    </SideSheet>
  );
}
