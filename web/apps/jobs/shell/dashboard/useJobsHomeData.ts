import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { useFeatureGate } from '@/platform/config/useSiteConfigFeatures';
import { useAuth } from '@/platform/session/authContext';
import type { ResumeSummary } from '@/platform/api/resumesApi';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { useGuestMigrationRefresh } from '@jobs/hooks/useGuestMigrationRefresh';
import { useJobsPrivateSurface } from '@jobs/hooks/useJobsPrivateSurface';
import type { Application, InterviewEvent } from '@jobs/lib/types/jobTypes';
import { onApplicationsChanged } from '@jobs/lib/events/applicationsChanged';
import { onCompanionApplicationsChanged } from '@jobs/shell/hub/shared/useCompanionBridge';
import { listSentDates } from '@jobs/shell/jobs/data/applicationReads';
import { inHistory } from '@jobs/shell/hub/applications/pipelineMeta';
import { fetchApplicationsPage } from '@jobs/shell/jobs/data/jobsApi';
import type { FollowUpQueueItem } from '@jobs/shell/jobs/data/featuresApi';
import { getOpenFollowUps } from '@jobs/shell/jobs/data/followUpsHistoryApi';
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
/** Jobs added in a burst (an import, several tabs) are read once. */
const CHANGE_BATCH_MS = 400;
const DAY_MS = 86_400_000;

const LOADING = { status: 'loading' } as const;
const SIGNED_OUT = { status: 'signed-out' } as const;
const PRIVATE = { status: 'private' } as const;
const ERROR = { status: 'error' } as const;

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

function useStickyValue<T>(value: T | undefined, resetKey: unknown): T | undefined {
  const ref = useRef<{ key: unknown; value: T } | undefined>(undefined);
  if (ref.current && ref.current.key !== resetKey) ref.current = undefined;
  if (value !== undefined) ref.current = { key: resetKey, value };
  return ref.current?.value;
}

function tileFromQuery<T>(
  data: T | undefined,
  isError: boolean,
  enabled: boolean,
  disabledTile: Tile<T>,
): Tile<T> {
  if (!enabled) return disabledTile;
  if (isError) return data !== undefined ? { status: 'ready', data, stale: true } : ERROR;
  if (data !== undefined) return { status: 'ready', data };
  return LOADING;
}

/**
 * Everything Home shows, loaded in parallel. Each card settles on its own, so
 * one failing endpoint never blanks the others; a guest still sees their
 * device-only pipeline. Interview requests stay unloaded while an admin
 * impersonates the member.
 */
export function useJobsHomeData(): JobsHomeData {
  const { queryClient } = useAppRuntime();
  const gate = useFeatureGate();
  const hasInterviews = gate(['jobs_interviews']);
  const hasResumes = gate(['jobs_resumes']);
  const hasInbox = gate(['jobs_inbox']);
  const { loading: authLoading, identityEpoch, userId } = useAuth();
  const account = `${identityEpoch}:${userId ?? 'guest'}`;
  const signedIn = useSignedIn();
  const { hidden: privateHidden } = useJobsPrivateSurface();
  const activeResumeId = useHubActiveResume();
  const lastReloadAt = useRef(Date.now());
  const [version, setVersion] = useState(0);
  const [followUpsVersion, setFollowUpsVersion] = useState(0);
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
    if (!authLoading) lastReloadAt.current = Date.now();
  }, [authLoading, signedIn, version]);

  const canLoadSignedIn = !authLoading && signedIn;
  const keepAccountData = <T>(previous: T | undefined, query?: { queryKey: readonly unknown[] }) =>
    query?.queryKey[2] === account ? previous : undefined;
  const followUpsQuery = useQuery(
    {
      queryKey: ['jobs', 'home', account, 'followUps', version, followUpsVersion],
      enabled: canLoadSignedIn && !privateHidden,
      staleTime: 0,
      placeholderData: keepAccountData,
      queryFn: async (): Promise<FollowUpsTile> => {
        const { due, upcoming } = await getOpenFollowUps(UPCOMING_FOLLOW_UPS);
        return { due, upcoming };
      },
    },
    queryClient,
  );
  const pipelineQuery = useQuery(
    {
      queryKey: ['jobs', 'home', account, 'pipeline', version],
      enabled: canLoadSignedIn,
      staleTime: 0,
      placeholderData: keepAccountData,
      queryFn: async (): Promise<PipelineTile> => {
        const page = await fetchApplicationsPage(100);
        if (!page) throw new Error('Pipeline unavailable');
        const applications = page.applications ?? [];
        return {
          stages: page.counts
            ? stagesFromCounts(page.counts)
            : stagesFromApplications(applications),
          recent: applications.filter((app) => !inHistory(app)).slice(0, RECENT_APPLICATIONS),
          local: false,
        };
      },
    },
    queryClient,
  );
  const mailQuery = useQuery(
    {
      queryKey: ['jobs', 'home', account, 'mail', version],
      enabled: canLoadSignedIn && !privateHidden && hasInbox,
      staleTime: 0,
      placeholderData: keepAccountData,
      queryFn: async () => (await getMailCounts()).awaiting,
    },
    queryClient,
  );
  const interviewsQuery = useQuery(
    {
      queryKey: ['jobs', 'home', account, 'interviews', version],
      enabled: canLoadSignedIn && !privateHidden && hasInterviews,
      staleTime: 0,
      placeholderData: keepAccountData,
      queryFn: () => listInterviewEvents(),
    },
    queryClient,
  );
  const activityQuery = useQuery(
    {
      queryKey: ['jobs', 'home', account, 'activity', version],
      enabled: canLoadSignedIn,
      staleTime: 0,
      placeholderData: keepAccountData,
      queryFn: () => listSentDates(new Date(Date.now() - ACTIVITY_WEEKS * 7 * DAY_MS)),
    },
    queryClient,
  );
  const resumeQuery = useQuery(
    {
      queryKey: ['jobs', 'home', account, 'resume', activeResumeId, version],
      enabled: canLoadSignedIn && hasResumes,
      staleTime: 0,
      placeholderData: (previous, previousQuery) =>
        previousQuery?.queryKey[2] === account && previousQuery.queryKey[4] === activeResumeId
          ? previous
          : undefined,
      queryFn: () => loadResume(activeResumeId),
    },
    queryClient,
  );

  const stickyFollowUps = useStickyValue(
    followUpsQuery.data,
    `${account}:${canLoadSignedIn}:${privateHidden}`,
  );
  const stickyPipeline = useStickyValue(pipelineQuery.data, `${account}:${canLoadSignedIn}`);
  const stickyMail = useStickyValue(
    mailQuery.data,
    `${account}:${canLoadSignedIn}:${privateHidden}:${hasInbox}`,
  );
  const stickyInterviews = useStickyValue(
    interviewsQuery.data,
    `${account}:${canLoadSignedIn}:${privateHidden}:${hasInterviews}`,
  );
  const stickyActivity = useStickyValue(activityQuery.data, `${account}:${canLoadSignedIn}`);
  const stickyResume = useStickyValue(
    resumeQuery.data,
    `${account}:${canLoadSignedIn}:${hasResumes}:${activeResumeId ?? ''}`,
  );

  const guestLocal = useMemo(() => {
    if (authLoading || signedIn) return null;
    const local = listGuestApplicationsAsApi();
    return {
      pipeline: {
        status: 'ready' as const,
        data: {
          stages: stagesFromApplications(local),
          recent: local
            .filter((app) => !inHistory(app))
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
            .slice(0, RECENT_APPLICATIONS),
          local: true,
        },
      },
      activity: { status: 'ready' as const, data: sentDates(local) },
    };
  }, [authLoading, signedIn, version]);

  if (authLoading) {
    return {
      followUps: LOADING,
      pipeline: LOADING,
      interviews: hasInterviews ? LOADING : PRIVATE,
      resume: hasResumes ? LOADING : PRIVATE,
      activity: LOADING,
      mail: hasInbox ? LOADING : PRIVATE,
      version,
      retry,
      refreshFollowUps,
    };
  }

  if (!signedIn && guestLocal) {
    return {
      followUps: SIGNED_OUT,
      pipeline: guestLocal.pipeline,
      interviews: hasInterviews ? SIGNED_OUT : PRIVATE,
      resume: hasResumes ? SIGNED_OUT : PRIVATE,
      activity: guestLocal.activity,
      mail: hasInbox ? SIGNED_OUT : PRIVATE,
      version,
      retry,
      refreshFollowUps,
    };
  }

  return {
    followUps: tileFromQuery(stickyFollowUps, followUpsQuery.isError, !privateHidden, PRIVATE),
    pipeline: tileFromQuery(stickyPipeline, pipelineQuery.isError, true, LOADING),
    interviews: tileFromQuery(
      stickyInterviews,
      interviewsQuery.isError,
      hasInterviews && !privateHidden,
      PRIVATE,
    ),
    resume: tileFromQuery(stickyResume, resumeQuery.isError, hasResumes, PRIVATE),
    activity: tileFromQuery(stickyActivity, activityQuery.isError, true, LOADING),
    mail: tileFromQuery(stickyMail, mailQuery.isError, hasInbox && !privateHidden, PRIVATE),
    version,
    retry,
    refreshFollowUps,
  };
}
