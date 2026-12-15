import { useEffect, useMemo, useState } from 'react';
import { INTERVIEW_COMPANIES } from '@/content/interviewCompanies';
import {
  learningProfileWithEdit,
  type LearningProfile,
} from '@/surfaces/learning/learn/dashboard/learningInsights';
import { learnProfileSnapshot, saveLearnProfile } from '@/store/persistence/learnProfile';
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
  const today = localDay(now.toISOString());
  const upcoming = events
    .filter((event) => event.status === 'scheduled' && event.startsAt)
    .map((event) => ({ event, day: localDay(event.startsAt!) }))
    .filter((row): row is { event: InterviewEvent; day: string } =>
      Boolean(row.day && today && row.day >= today),
    )
    .sort((a, b) => Date.parse(a.event.startsAt!) - Date.parse(b.event.startsAt!));
  const first = upcoming[0];
  if (!first) return null;
  const companyName = first.event.applicationId
    ? (companyByApplication.get(first.event.applicationId) ?? null)
    : null;
  return {
    eventId: first.event.id,
    day: first.day,
    startsAt: first.event.startsAt!,
    title: first.event.title,
    companyName,
    learnCompanyId: learnCompanyIdFor(companyName),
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

/**
 * The viewer's next scheduled Jobs interview; null while loading, on error, or
 * when none. Reads the Interviews page's shared event list rather than its own.
 */
export function useNextJobsInterview(): JobsInterviewForLearn | null {
  const { events } = useInterviewEvents();
  const [companies, setCompanies] = useState<ReadonlyMap<string, string> | null>(null);
  useEffect(() => {
    let alive = true;
    void fetchApplicationsPage(50, 'interviewing')
      .catch(() => null)
      .then((page) => {
        if (!alive) return;
        const map = new Map<string, string>();
        for (const app of page?.applications ?? []) map.set(app.id, applicationCompany(app));
        setCompanies(map);
      });
    return () => {
      alive = false;
    };
  }, []);
  return useMemo(
    () => (events && companies ? nextJobsInterview(events, companies) : null),
    [events, companies],
  );
}
