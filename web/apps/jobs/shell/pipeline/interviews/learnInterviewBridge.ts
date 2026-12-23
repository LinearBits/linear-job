import { useCallback, useEffect, useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { onApplicationsChanged } from '@jobs/lib/events/applicationsChanged';
import { fetchApplicationsPage } from '@jobs/shell/jobs/data/jobsApi';
import type { InterviewEvent } from '@jobs/lib/types/jobTypes';
import { applicationCompany } from '../applications/applicationText';
import { useInterviewEvents } from './interviewEventsStore';

/** YYYY-MM-DD of an instant in the viewer's own calendar. */
function localDay(iso: string): string | null {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

export interface UpcomingJobsInterview {
  eventId: string;
  /** YYYY-MM-DD, local. */
  day: string;
  startsAt: string;
  title: string;
  companyName: string | null;
  location?: string | undefined;
  countdownLabel?: string | undefined;
}

export function formatInterviewCountdown(startsAt: string, now: Date = new Date()): string {
  const ms = Date.parse(startsAt) - now.getTime();
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const mins = Math.max(1, Math.round(ms / 60_000));
  if (mins < 60) return `In ${mins} min`;
  const hours = Math.round(ms / 3_600_000);
  if (hours < 24) return hours === 1 ? 'In 1 hour' : `In ${hours} hours`;
  const days = Math.round(ms / 86_400_000);
  return days === 1 ? 'Tomorrow' : `In ${days} days`;
}

/**
 * The soonest upcoming scheduled interview with a start time. Requests that
 * still need the candidate's answer have no agreed time yet, and past or
 * closed ones are nothing to prepare for.
 */
export function nextJobsInterview(
  events: readonly InterviewEvent[],
  companyByApplication: ReadonlyMap<string, string>,
  now: Date = new Date(),
): UpcomingJobsInterview | null {
  let first: InterviewEvent | undefined;
  let soonest = Infinity;
  for (const event of events) {
    if (event.status !== 'scheduled' || !event.startsAt) continue;
    const start = Date.parse(event.startsAt);
    if (start > now.getTime() && start < soonest) {
      first = event;
      soonest = start;
    }
  }
  if (!first?.startsAt) return null;
  const day = localDay(first.startsAt);
  if (!day) return null;
  const companyName = first.applicationId
    ? (companyByApplication.get(first.applicationId) ?? null)
    : null;
  const location = first.location?.trim() || undefined;
  const countdownLabel = formatInterviewCountdown(first.startsAt, now);
  return {
    eventId: first.id,
    day,
    startsAt: first.startsAt,
    title: first.title,
    companyName,
    ...(location ? { location } : {}),
    ...(countdownLabel ? { countdownLabel } : {}),
  };
}

export interface NextJobsInterviewState {
  interview: UpcomingJobsInterview | null;
  loading: boolean;
  error: string | null;
  retry: () => void;
}

/**
 * The viewer's next scheduled Jobs interview with loading, error, retry, and
 * reactive refresh whenever Jobs applications change.
 */
export function useNextJobsInterviewState(): NextJobsInterviewState {
  const runtime = useAppRuntime();
  const { events } = useInterviewEvents();
  const [emptyCompanies] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [refreshTick, setRefreshTick] = useState(0);
  const retry = useCallback(() => setRefreshTick((n) => n + 1), []);

  useEffect(() => onApplicationsChanged(() => setRefreshTick((n) => n + 1)), []);

  const companiesQuery = useQuery(
    {
      queryKey: ['jobs', 'interviewing-companies', events?.length ?? 0, refreshTick],
      queryFn: async () => {
        const map = new Map<string, string>();
        const pageSize = 100;
        const first = await fetchApplicationsPage(pageSize, 'interviewing');
        if (!first) throw new Error('Could not load interview details.');
        for (const app of first.applications) map.set(app.id, applicationCompany(app));
        let offset = first.applications.length;
        while (offset > 0 && offset < first.total && offset < 300) {
          const nextPage = await fetchApplicationsPage(pageSize, 'interviewing', offset);
          if (!nextPage || nextPage.applications.length === 0) break;
          for (const app of nextPage.applications) map.set(app.id, applicationCompany(app));
          offset += nextPage.applications.length;
        }
        return map;
      },
      staleTime: 0,
      placeholderData: keepPreviousData,
    },
    runtime.queryClient,
  );

  const companies: ReadonlyMap<string, string> | null = companiesQuery.data
    ? companiesQuery.data
    : companiesQuery.isError
      ? emptyCompanies
      : null;
  const error = companiesQuery.isError ? 'Could not load interview details.' : null;

  const [now, setNow] = useState(() => new Date());
  const next = useMemo(
    () => (events && companies ? nextJobsInterview(events, companies, now) : null),
    [events, companies, now],
  );
  useEffect(() => {
    if (!next) return;
    const delay = Math.min(Math.max(1_000, Date.parse(next.startsAt) - Date.now()), 60_000);
    const timer = window.setTimeout(() => setNow(new Date()), delay);
    return () => window.clearTimeout(timer);
  }, [next]);
  return {
    interview: next,
    loading: !events || companies === null,
    error,
    retry,
  };
}

/**
 * The viewer's next scheduled Jobs interview; null while loading, on error, or
 * when none. Reads the Interviews page's shared event list rather than its own.
 */
export function useNextJobsInterview(): UpcomingJobsInterview | null {
  return useNextJobsInterviewState().interview;
}
