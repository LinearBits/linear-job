import { useCallback, useEffect, useRef, useState } from 'react';
import { track } from '@/lib/analytics/track';
import { useAuth } from '@/platform/session/authContext';
import { JOBS_COUNTRY } from '@jobs/hooks/useJobsNavigation';
import { useJobsPrivateSurface } from '@jobs/hooks/useJobsPrivateSurface';
import { useJobsUiPrefs } from '@jobs/hooks/useJobsUiPrefs';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import {
  createApplication,
  getJobStats,
  listApplicationsForJobs,
  listJobs,
  matchJobs,
  type JobSummary,
} from '@jobs/shell/jobs/data/jobsApi';
import type { JobStats } from '@jobs/lib/types/jobTypes';
import {
  getCompanyDirectory,
  type DirectoryCompany,
} from '@jobs/shell/companies/companyDirectoryApi';
import { createGuestApplication, listGuestApplicationsAsApi } from '@jobs/store/guestPersistence';

const NEWEST_ROLES = 6;
/** Extra rows fetched so the same role posted in several places can be folded and still fill the grid. */
const NEWEST_FETCH = NEWEST_ROLES * 2;

/**
 * One tile per role: an employer often posts the same title for several
 * cities, and six tiles of "Manager, ML Engineering" read as a bug.
 */
export function distinctRoles(jobs: readonly JobSummary[], limit: number): JobSummary[] {
  const seen = new Set<string>();
  const out: JobSummary[] = [];
  for (const job of jobs) {
    const key = `${(job.companySlug || job.companyName).trim().toLowerCase()}\u0000${job.title
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(job);
    if (out.length >= limit) break;
  }
  return out;
}
/** The server reads only the first 50 excluded companies; the newest hides are the ones sent. */
const MAX_EXCLUDED_COMPANIES = 50;
const TOP_COMPANIES = 8;
/** Extra directory rows fetched so hidden companies can be dropped and still fill the row. */
const HIDDEN_COMPANY_SLACK = 12;
const NO_MATCHES: Readonly<Record<string, number>> = {};
const NO_SAVED: ReadonlySet<string> = new Set();

type DiscoverSlot<T> = { status: 'loading' } | { status: 'ready'; data: T } | { status: 'error' };

export interface HomeDiscoverData {
  /** Board totals for the hero's subline; null until (or unless) they load. */
  stats: JobStats | null;
  newest: DiscoverSlot<JobSummary[]>;
  companies: DiscoverSlot<{ items: DirectoryCompany[]; total: number }>;
  /** Résumé fit (0–100) for the newest roles; empty without a scored résumé. */
  matches: Readonly<Record<string, number>>;
  /** Newest roles already in the tracker (or saved on this device). */
  savedJobIds: ReadonlySet<string>;
  /** Saves a role; resolves to an error message or null. Null when saving is not allowed. */
  saveRole: ((job: JobSummary) => Promise<string | null>) | null;
  retry: () => void;
}

/**
 * The public catalog behind Home's discovery rows: board totals, the newest
 * roles (minus companies the seeker hid) with their résumé fit and saved
 * state, and the employers hiring most. Each part settles on its own, so one
 * slow read never blanks the others. An admin viewing a member's account can
 * browse but never save, and nothing saves until the session is known (a
 * member's Save must never land on the device instead).
 */
export function useHomeDiscover({
  resumeId = null,
  onSaved,
}: {
  resumeId?: string | null;
  onSaved?: () => void;
} = {}): HomeDiscoverData {
  const signedIn = useSignedIn();
  const { impersonating, loading: authLoading } = useAuth();
  const { hidden: privateHidden } = useJobsPrivateSurface();
  const canSave = !authLoading && !impersonating && !privateHidden;
  const { prefs } = useJobsUiPrefs();
  const hiddenKey = prefs.hiddenCompanies.join('\n');
  const [attempt, setAttempt] = useState(0);
  const [stats, setStats] = useState<JobStats | null>(null);
  const [newest, setNewest] = useState<HomeDiscoverData['newest']>({ status: 'loading' });
  const [companies, setCompanies] = useState<HomeDiscoverData['companies']>({
    status: 'loading',
  });
  const [matches, setMatches] = useState<Readonly<Record<string, number>>>(NO_MATCHES);
  const [savedJobIds, setSavedJobIds] = useState<ReadonlySet<string>>(NO_SAVED);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  useEffect(() => {
    let live = true;
    void getJobStats()
      .then((next) => {
        if (live && next) setStats(next);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [attempt]);

  useEffect(() => {
    const controller = new AbortController();
    const excluded = hiddenKey ? hiddenKey.split('\n').slice(-MAX_EXCLUDED_COMPANIES) : [];
    setNewest((current) => (current.status === 'ready' ? current : { status: 'loading' }));
    listJobs(
      {
        country: JOBS_COUNTRY,
        // Newest postings first: 'fresh' orders by when we first saw a role, so
        // a year-old posting found yesterday led the list with "357d ago".
        sort: 'posted',
        limit: NEWEST_FETCH,
        ...(excluded.length ? { excludedCompanies: excluded } : {}),
      },
      { signal: controller.signal },
    )
      .then((page) => {
        if (controller.signal.aborted) return;
        setNewest(
          page.error
            ? { status: 'error' }
            : { status: 'ready', data: distinctRoles(page.jobs, NEWEST_ROLES) },
        );
      })
      .catch(() => {
        if (!controller.signal.aborted) setNewest({ status: 'error' });
      });
    return () => controller.abort();
  }, [attempt, hiddenKey]);

  // The directory has no exclusion filter, so companies the seeker hid are
  // dropped here (by the lower-cased name the board hides them under).
  useEffect(() => {
    const controller = new AbortController();
    const hidden = new Set(hiddenKey ? hiddenKey.split('\n') : []);
    setCompanies((current) => (current.status === 'ready' ? current : { status: 'loading' }));
    getCompanyDirectory(
      {
        q: '',
        role: null,
        sort: 'open',
        country: JOBS_COUNTRY,
        limit: TOP_COMPANIES + Math.min(hidden.size, HIDDEN_COMPANY_SLACK),
        offset: 0,
      },
      controller.signal,
    )
      .then((result) => {
        if (controller.signal.aborted) return;
        if (!result.ok) {
          setCompanies({ status: 'error' });
          return;
        }
        const items = result.companies
          .filter((company) => !hidden.has(company.name.trim().toLowerCase()))
          .slice(0, TOP_COMPANIES);
        setCompanies({ status: 'ready', data: { items, total: result.total } });
      })
      .catch(() => {
        if (!controller.signal.aborted) setCompanies({ status: 'error' });
      });
    return () => controller.abort();
  }, [attempt, hiddenKey]);

  const newestIds = newest.status === 'ready' ? newest.data.map((job) => job.id).join(',') : '';

  // Fit scores ride on the résumé Home already shows; no résumé, no scores.
  useEffect(() => {
    if (!signedIn || privateHidden || !resumeId || !newestIds) {
      setMatches(NO_MATCHES);
      return;
    }
    let live = true;
    // Another résumé's scores never show against this one while it loads.
    setMatches(NO_MATCHES);
    void matchJobs(resumeId, newestIds.split(','))
      .then((map) => {
        if (!live || !map) return;
        const scores: Record<string, number> = {};
        for (const [jobId, match] of Object.entries(map)) {
          if (match && Number.isFinite(match.score)) scores[jobId] = Math.round(match.score);
        }
        setMatches(scores);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [newestIds, privateHidden, resumeId, signedIn]);

  // Which of the newest roles are already saved: the account's tracker, or this device's.
  useEffect(() => {
    if (!newestIds || privateHidden || authLoading) {
      setSavedJobIds(NO_SAVED);
      return;
    }
    const ids = newestIds.split(',');
    if (!signedIn) {
      const local = new Set(listGuestApplicationsAsApi().map((app) => app.jobId));
      setSavedJobIds(new Set(ids.filter((id) => local.has(id))));
      return;
    }
    let live = true;
    void listApplicationsForJobs(ids)
      .then((apps) => {
        // Merge, never replace: a Save that finished first must stay saved.
        if (live && apps) {
          setSavedJobIds((current) => new Set([...current, ...apps.map((app) => app.jobId)]));
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [authLoading, newestIds, privateHidden, signedIn]);

  const saveRole = useCallback(
    async (job: JobSummary): Promise<string | null> => {
      if (signedIn) {
        const result = await createApplication(job.id);
        if (!result.ok) return result.error;
      } else {
        createGuestApplication(job);
      }
      track('jobs_job_save', { signed_in: signedIn ? 'yes' : 'no' });
      setSavedJobIds((current) => new Set(current).add(job.id));
      onSavedRef.current?.();
      return null;
    },
    [signedIn],
  );

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return {
    stats,
    newest,
    companies,
    matches,
    savedJobIds,
    saveRole: canSave ? saveRole : null,
    retry,
  };
}
