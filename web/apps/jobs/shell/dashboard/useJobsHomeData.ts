import { useCallback, useEffect, useRef, useState } from 'react';
import { useFeatureGate } from '@/platform/config/useSiteConfigFeatures';
import { useAuth } from '@/platform/session/authContext';
import type { ResumeSummary } from '@/platform/api/resumesApi';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { useGuestMigrationRefresh } from '@jobs/hooks/useGuestMigrationRefresh';
import { useJobsPrivateSurface } from '@jobs/hooks/useJobsPrivateSurface';
import type { Application, InterviewEvent } from '@jobs/lib/types/jobTypes';
import { onApplicationsChanged } from '@jobs/lib/events/applicationsChanged';
import { onCompanionApplicationsChanged } from '@jobs/shell/hub/shared/useCompanionBridge';
import { fetchApplicationsPage, listApplicationsStrict } from '@jobs/shell/jobs/data/jobsApi';
import type { FollowUpQueueItem } from '@jobs/shell/jobs/data/featuresApi';
import { getFollowUpHistory } from '@jobs/shell/jobs/data/followUpsHistoryApi';
import { listInterviewEvents } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { getMailCounts } from '@jobs/shell/pipeline/inbox/mailActionsApi';
import { listResumesResult } from '@jobs/shell/resumes/data/resumesApi';
import { useHubActiveResume } from '@jobs/shell/hub/resume-lab/hubActiveResumeStore';
import { listGuestApplicationsAsApi } from '@jobs/store/guestPersistence/applicationsStore';
import {
  ACTIVITY_WEEKS,
  stagesFromApplications,
  stagesFromCounts,
  type StageBreakdown,
} from './jobsHomeModel';

/**
 * One Home card's data: loading, loaded, not for this visitor (signed out, or
 * private while an admin impersonates the member), or failed.
 */
export type Tile<T> =
  | { status: 'loading' }
  | { status: 'ready'; data: T; stale?: boolean }
  | { status: 'signed-out' }
  | { status: 'private' }
  | { status: 'error' };

export interface PipelineTile {
  stages: StageBreakdown;
  recent: Application[];
  /** True when the pipeline lives only on this device (guest). */
  local: boolean;
}

export interface FollowUpsTile {
  /** What to chase now, most urgent first. */
  due: readonly FollowUpQueueItem[];
  /** Scheduled for later, soonest first. */
  upcoming: readonly FollowUpQueueItem[];
}

export interface ResumeTile {
  resume: ResumeSummary;
}

export interface JobsHomeData {
  followUps: Tile<FollowUpsTile>;
  pipeline: Tile<PipelineTile>;
  interviews: Tile<InterviewEvent[]>;
  /** Null data: signed in without a résumé yet. */
  resume: Tile<ResumeTile | null>;
  /** When each recent application was sent, for the weekly activity chart. */
  activity: Tile<readonly string[]>;
  /** Sent threads still waiting on a reply. */
  mail: Tile<number>;
  /** Changes whenever Home's data is read again. */
  version: number;
  retry: () => void;
  /** Reads only the follow-ups again, after one was finished or snoozed here. */
  refreshFollowUps: () => void;
}

const RECENT_APPLICATIONS = 5;
const UPCOMING_FOLLOW_UPS = 10;
const ACTIVITY_PAGE = 100;
/** Jobs added in a burst (an import, several tabs) are read once. */
const CHANGE_BATCH_MS = 400;
const DAY_MS = 86_400_000;

const LOADING = { status: 'loading' } as const;
const SIGNED_OUT = { status: 'signed-out' } as const;
const PRIVATE = { status: 'private' } as const;
const ERROR = { status: 'error' } as const;

function refreshFailure<T>(current: Tile<T>): Tile<T> {
  return current.status === 'ready' ? { ...current, stale: true } : ERROR;
}

async function loadResume(activeResumeId: string | null): Promise<ResumeTile | null> {
  const listed = await listResumesResult();
  if (!listed.ok) throw new Error(listed.error);
  const resumes = listed.data;
  const resume = resumes.find((item) => item.id === activeResumeId) ?? resumes[0];
  if (!resume) return null;
  return { resume };
}

function sentDates(applications: readonly Application[]): string[] {
  return applications.flatMap((application) =>
    application.appliedAt ? [application.appliedAt] : [],
  );
}

/**
 * Sent dates inside the activity window. Pages arrive newest-updated first and
 * an application is never sent after its last update, so the walk stops at
 * the first page reaching past the window.
 */
async function loadActivity(now: number, wanted: () => boolean): Promise<string[]> {
  const since = now - ACTIVITY_WEEKS * 7 * DAY_MS;
  const dates: string[] = [];
  for (let offset = 0; wanted(); offset += ACTIVITY_PAGE) {
    const { applications, total } = await listApplicationsStrict({
      limit: ACTIVITY_PAGE,
      offset,
    });
    dates.push(...sentDates(applications));
    const oldest = applications.at(-1);
    if (
      offset + applications.length >= total ||
      applications.length < ACTIVITY_PAGE ||
      !oldest ||
      Date.parse(oldest.updatedAt) < since
    ) {
      break;
    }
  }
  return dates;
}

/**
 * Everything Home shows, loaded in parallel. Each card settles on its own, so
 * one failing endpoint never blanks the others; a guest still sees their
 * device-only pipeline. Interview requests stay unloaded while an admin
 * impersonates the member.
 */
export function useJobsHomeData(): JobsHomeData {
  const gate = useFeatureGate();
  const hasInterviews = gate(['jobs_interviews']);
  const hasResumes = gate(['jobs_resumes']);
  const hasInbox = gate(['jobs_inbox']);
  const { loading: authLoading } = useAuth();
  const signedIn = useSignedIn();
  const { hidden: privateHidden } = useJobsPrivateSurface();
  const activeResumeId = useHubActiveResume();
  const lastReloadAt = useRef(Date.now());
  const previousResumeId = useRef(activeResumeId);
  const [version, setVersion] = useState(0);
  const [followUps, setFollowUps] = useState<Tile<FollowUpsTile>>(LOADING);
  const [followUpsVersion, setFollowUpsVersion] = useState(0);
  const [pipeline, setPipeline] = useState<Tile<PipelineTile>>(LOADING);
  const [interviews, setInterviews] = useState<Tile<InterviewEvent[]>>(LOADING);
  const [resume, setResume] = useState<Tile<ResumeTile | null>>(LOADING);
  const [activity, setActivity] = useState<Tile<readonly string[]>>(LOADING);
  const [mail, setMail] = useState<Tile<number>>(LOADING);
  const retry = useCallback(() => {
    lastReloadAt.current = Date.now();
    setVersion((value) => value + 1);
  }, []);
  const refreshFollowUps = useCallback(() => setFollowUpsVersion((value) => value + 1), []);
  useGuestMigrationRefresh(retry);

  // A job Companion (or another part of Jobs) just added belongs here right away.
  useEffect(() => {
    let timer: number | undefined;
    const refreshSoon = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(retry, CHANGE_BATCH_MS);
    };
    const stopLocal = onApplicationsChanged(refreshSoon);
    const stopCompanion = onCompanionApplicationsChanged(refreshSoon);
    return () => {
      window.clearTimeout(timer);
      stopLocal();
      stopCompanion();
    };
  }, [retry]);

  useEffect(() => {
    const refreshWhenDue = () => {
      if (document.visibilityState === 'hidden') return;
      if (Date.now() - lastReloadAt.current < 5 * 60_000) return;
      retry();
    };
    const timer = window.setInterval(refreshWhenDue, 5 * 60_000);
    document.addEventListener('visibilitychange', refreshWhenDue);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshWhenDue);
    };
  }, [retry]);

  useEffect(() => {
    if (authLoading) return;
    // Names of the member's contacts: hidden, like mail, from an impersonating admin.
    if (!signedIn || privateHidden) {
      setFollowUps(signedIn ? PRIVATE : SIGNED_OUT);
      return;
    }
    let alive = true;
    setFollowUps((current) => (current.status === 'ready' ? current : LOADING));
    void getFollowUpHistory(UPCOMING_FOLLOW_UPS)
      .then(({ due, upcoming }) => {
        if (alive) setFollowUps({ status: 'ready', data: { due, upcoming } });
      })
      .catch(() => {
        if (alive) setFollowUps(refreshFailure);
      });
    return () => {
      alive = false;
    };
  }, [authLoading, signedIn, privateHidden, version, followUpsVersion]);

  useEffect(() => {
    if (authLoading) return;
    lastReloadAt.current = Date.now();
    if (!signedIn) {
      const local = listGuestApplicationsAsApi();
      setPipeline({
        status: 'ready',
        data: {
          stages: stagesFromApplications(local),
          recent: [...local]
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
            .slice(0, RECENT_APPLICATIONS),
          local: true,
        },
      });
      setActivity({ status: 'ready', data: sentDates(local) });
      setInterviews(SIGNED_OUT);
      setResume(SIGNED_OUT);
      setMail(SIGNED_OUT);
      return;
    }
    let alive = true;
    const resumeChanged = previousResumeId.current !== activeResumeId;
    previousResumeId.current = activeResumeId;
    setPipeline((current) => (current.status === 'ready' ? current : LOADING));
    setInterviews((current) =>
      !hasInterviews || privateHidden ? PRIVATE : current.status === 'ready' ? current : LOADING,
    );
    setResume((current) =>
      !hasResumes ? PRIVATE : !resumeChanged && current.status === 'ready' ? current : LOADING,
    );
    setActivity((current) => (current.status === 'ready' ? current : LOADING));
    void fetchApplicationsPage(RECENT_APPLICATIONS)
      .then((page) => {
        if (!alive) return;
        const applications = page?.applications ?? [];
        setPipeline((current) =>
          page
            ? {
                status: 'ready',
                data: {
                  stages: page.counts
                    ? stagesFromCounts(page.counts)
                    : stagesFromApplications(applications),
                  recent: applications.slice(0, RECENT_APPLICATIONS),
                  local: false,
                },
              }
            : refreshFailure(current),
        );
      })
      .catch(() => {
        if (alive) setPipeline(refreshFailure);
      });
    if (privateHidden || !hasInbox) setMail(PRIVATE);
    else {
      setMail((current) => (current.status === 'ready' ? current : LOADING));
      void getMailCounts()
        .then((counts) => {
          if (alive) setMail({ status: 'ready', data: counts.awaiting });
        })
        .catch(() => {
          if (alive) setMail(refreshFailure);
        });
    }
    if (!privateHidden && hasInterviews) {
      void listInterviewEvents()
        .then((events) => {
          if (alive) setInterviews({ status: 'ready', data: events });
        })
        .catch(() => {
          if (alive) setInterviews(refreshFailure);
        });
    }
    void loadActivity(Date.now(), () => alive)
      .then((dates) => {
        if (alive) setActivity({ status: 'ready', data: dates });
      })
      .catch(() => {
        if (alive) setActivity(refreshFailure);
      });
    if (hasResumes)
      void loadResume(activeResumeId)
        .then((nextResume) => {
          if (alive) setResume({ status: 'ready', data: nextResume });
        })
        .catch(() => {
          if (alive) setResume(refreshFailure);
        });
    return () => {
      alive = false;
    };
  }, [
    activeResumeId,
    authLoading,
    privateHidden,
    signedIn,
    version,
    hasInterviews,
    hasResumes,
    hasInbox,
  ]);

  return {
    followUps,
    pipeline,
    interviews: hasInterviews ? interviews : PRIVATE,
    resume: hasResumes ? resume : PRIVATE,
    activity,
    mail: hasInbox ? mail : PRIVATE,
    version,
    retry,
    refreshFollowUps,
  };
}
