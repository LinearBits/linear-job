import { useCallback, useEffect, useMemo, useState } from 'react';
import { INTERVIEW_COMPANIES } from '@/content/interviewCompanies';
import {
  learningProfileWithEdit,
  type LearningProfile,
} from '@/surfaces/learning/learn/dashboard/learningInsights';
import { learnProfileSnapshot, saveLearnProfile } from '@/store/persistence/learnProfile';
import { onApplicationsChanged } from '@jobs/lib/events/applicationsChanged';
import { fetchApplicationsPage } from '@jobs/shell/jobs/data/jobsApi';
import type { InterviewEvent } from '@jobs/lib/types/jobTypes';
import { applicationCompany } from '../applications/applicationText';
import { useInterviewEvents } from './interviewEventsStore';

/**
 * The bridge from a real Jobs interview to Learn's interview prep: Learn's
 * countdowns, daily plan and "practice the next problem" all read the target
 * company and date on the learn profile, which the learner otherwise types in
 * by hand even though Jobs already knows when the interview is.
 */

const norm = (value: string) =>
  value
    .toLowerCase()
    .replace(/\b(inc|llc|ltd|corp|corporation|co|plc|gmbh|technologies|labs)\b\.?/g, '')
    .replace(/[^a-z0-9]/g, '');

const ALIASES: Readonly<Record<string, string>> = {
  facebook: 'meta',
  metaplatforms: 'meta',
  alphabet: 'google',
  amazonwebservices: 'amazon',
  aws: 'amazon',
};

/** Learn's interview company (target-company id) for an employer name, or null. */
export function learnCompanyIdFor(companyName: string | null | undefined): string | null {
  if (!companyName) return null;
  const key = norm(companyName);
  if (!key) return null;
  const aliased = ALIASES[key] ?? key;
  const hit = INTERVIEW_COMPANIES.find(
    (company) => company.id === aliased || norm(company.name) === aliased,
  );
  return hit?.id ?? null;
}

/** YYYY-MM-DD of an instant in the viewer's own calendar (what the date input stores). */
function localDay(iso: string): string | null {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

export interface JobsInterviewForLearn {
  eventId: string;
  /** YYYY-MM-DD, local. */
  day: string;
  startsAt: string;
  title: string;
  companyName: string | null;
  /** Learn's target-company id, when Learn has a plan for this employer. */
  learnCompanyId: string | null;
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
): JobsInterviewForLearn | null {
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
    learnCompanyId: learnCompanyIdFor(companyName),
    ...(location ? { location } : {}),
    ...(countdownLabel ? { countdownLabel } : {}),
  };
}

/** Whether Learn's saved interview already says what this Jobs interview says. */
export function learnProfileMatches(
  profile: LearningProfile,
  next: JobsInterviewForLearn,
): boolean {
  if (profile.interviewDate !== next.day) return false;
  return !next.learnCompanyId || profile.targetCompanyId === next.learnCompanyId;
}

/** Writes the interview's date (and company, when Learn has one) to the learn profile. */
export function adoptJobsInterview(next: JobsInterviewForLearn): void {
  const edit: Partial<LearningProfile> = { interviewDate: next.day };
  if (next.learnCompanyId) edit.targetCompanyId = next.learnCompanyId;
  saveLearnProfile(learningProfileWithEdit(learnProfileSnapshot().profile, edit));
}

export interface NextJobsInterviewState {
  interview: JobsInterviewForLearn | null;
  loading: boolean;
  error: string | null;
  retry: () => void;
}

/**
 * The viewer's next scheduled Jobs interview with loading, error, retry, and
 * reactive refresh whenever Jobs applications change.
 */
export function useNextJobsInterviewState(): NextJobsInterviewState {
  const { events } = useInterviewEvents();
  const [companies, setCompanies] = useState<ReadonlyMap<string, string> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const retry = useCallback(() => setRefreshTick((n) => n + 1), []);

  useEffect(() => onApplicationsChanged(() => setRefreshTick((n) => n + 1)), []);

  useEffect(() => {
    let alive = true;
    setError(null);
    const loadCompanies = async () => {
      const map = new Map<string, string>();
      const pageSize = 100;
      const first = await fetchApplicationsPage(pageSize, 'interviewing');
      if (!first) return null;
      for (const app of first.applications) map.set(app.id, applicationCompany(app));
      let offset = first.applications.length;
      while (offset > 0 && offset < first.total && offset < 300) {
        const nextPage = await fetchApplicationsPage(pageSize, 'interviewing', offset);
        if (!nextPage || nextPage.applications.length === 0) break;
        for (const app of nextPage.applications) map.set(app.id, applicationCompany(app));
        offset += nextPage.applications.length;
      }
      return map;
    };
    void loadCompanies()
      .then((map) => {
        if (!alive) return;
        if (!map) {
          setError('Could not load interview details.');
          setCompanies((prev) => prev ?? new Map());
          return;
        }
        setCompanies(map);
      })
      .catch(() => {
        if (!alive) return;
        setError('Could not load interview details.');
        setCompanies((prev) => prev ?? new Map());
      });
    return () => {
      alive = false;
    };
  }, [events?.length, refreshTick]);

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
export function useNextJobsInterview(): JobsInterviewForLearn | null {
  return useNextJobsInterviewState().interview;
}
