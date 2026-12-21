import { useCallback, useMemo, useState } from 'react';
import {
  accountQuery,
  invalidateAccountQueries,
  platformData,
  useAccountQuery,
} from '@/platform/api/query/accountQuery';
import { useAuthOptional } from '@/platform/session/authContext';
import { platformFetchResult } from '@jobs/platform/api/platformClient';

export interface RoleCount {
  label: string;
  count: number;
}

/**
 * What is known about one employer's open roles. From a `board` the numbers are
 * the employer's own totals; from the `companion` they count the titles members
 * came across while browsing.
 */
export interface OpeningStats {
  slug: string;
  source: 'board' | 'companion';
  openRoles: number | null;
  newRoles: number | null;
  remoteRoles: number | null;
  roleMix?: RoleCount[];
  checkedAt: string | null;
  /** The last read failed; the numbers are from the one before it. */
  failed?: boolean;
}

export interface Opening {
  companySlug: string;
  title: string;
  location: string;
  remote: boolean;
  url: string;
  postedAt: string | null;
}

export interface OpeningSearch {
  q: string;
  place: string;
  type: string;
  remote: boolean;
  /** Only these employers; undefined means all of them. */
  companies?: readonly string[] | undefined;
}

const COUNT_TIMEOUT_MS = 35_000;
/** The server reads a board at most once a day. */
const FRESH_MS = 24 * 60 * 60_000;
const NO_STATS: readonly OpeningStats[] = [];

const allStats = accountQuery(
  ['jobs', 'opening-stats'],
  async () => {
    const data = await platformData(
      platformFetchResult<{ companies: OpeningStats[] }>('/api/jobs/companies/openings'),
    );
    return data?.companies ?? [];
  },
  { staleTime: 5 * 60_000 },
);

export function companyOpenings(slug: string) {
  return accountQuery(
    ['jobs', 'company-openings', slug],
    async () => {
      const data = await platformData(
        platformFetchResult<{ company: OpeningStats | null; roles: Opening[] }>(
          `/api/jobs/companies/${encodeURIComponent(slug)}/openings`,
        ),
      );
      return { company: data?.company ?? null, roles: data?.roles ?? [] };
    },
    { staleTime: 5 * 60_000 },
  );
}

export function openingSearch(search: OpeningSearch, offset: number) {
  const params = new URLSearchParams();
  if (search.q) params.set('q', search.q);
  if (search.place) params.set('place', search.place);
  if (search.type) params.set('type', search.type);
  if (search.remote) params.set('remote', 'true');
  if (search.companies) params.set('companies', search.companies.join(','));
  if (offset) params.set('offset', String(offset));
  const query = params.toString();
  return accountQuery(
    ['jobs', 'openings', query],
    async () => {
      const data = await platformData(
        platformFetchResult<{ roles: Opening[]; more: boolean }>(`/api/jobs/openings?${query}`),
      );
      return { roles: data?.roles ?? [], more: data?.more ?? false };
    },
    { staleTime: 5 * 60_000 },
  );
}

export function isCountedToday(stats: OpeningStats | undefined): boolean {
  return Boolean(stats?.checkedAt && Date.now() - Date.parse(stats.checkedAt) < FRESH_MS);
}

/**
 * The open-role numbers of every employer someone has looked at, and a way to
 * count the ones on screen. `loaded` is what the page opened with, so a list can
 * sort by it without rows jumping as `stats` fills in.
 */
export function useOpeningCounts() {
  const auth = useAuthOptional();
  const canRead = Boolean(auth?.configured && !auth.loading && auth.userId);
  const canCount = canRead && !auth?.isAnonymous && !auth?.impersonating;
  const query = useAccountQuery(canRead ? allStats : null);
  const [counted, setCounted] = useState<ReadonlyMap<string, OpeningStats>>(new Map());
  const [counting, setCounting] = useState<ReadonlySet<string>>(new Set());
  const [waiting, setWaiting] = useState<ReadonlySet<string>>(new Set());

  const data = query.data ?? NO_STATS;
  const loaded = useMemo(() => new Map(data.map((item) => [item.slug, item])), [data]);
  const stats = useMemo(() => new Map([...loaded, ...counted]), [loaded, counted]);

  const count = useCallback(async (slugs: readonly string[], force = false): Promise<boolean> => {
    setCounting((now) => new Set([...now, ...slugs]));
    const result = await platformFetchResult<{ companies: OpeningStats[] }>(
      '/api/jobs/companies/openings/refresh',
      {
        method: 'POST',
        body: JSON.stringify({ companies: slugs, force }),
        timeoutMs: COUNT_TIMEOUT_MS,
      },
    );
    if (result.ok) {
      const found = new Map((result.data?.companies ?? []).map((item) => [item.slug, item]));
      setCounted((now) => new Map([...now, ...found]));
      setWaiting((now) => {
        const next = new Set(now);
        for (const slug of slugs) {
          const item = found.get(slug);
          if (item?.failed || isCountedToday(item)) next.delete(slug);
          else next.add(slug);
        }
        return next;
      });
      for (const slug of slugs) void invalidateAccountQueries(['jobs', 'company-openings', slug]);
    }
    setCounting((now) => new Set([...now].filter((slug) => !slugs.includes(slug))));
    return result.ok;
  }, []);

  return {
    canRead,
    canCount,
    ready: query.isSuccess,
    error: query.isError,
    retry: query.refetch,
    loaded,
    stats,
    counting,
    /** Asked for, but their hiring platform is taking no more requests right now. */
    waiting,
    count,
  };
}

export type OpeningCounts = ReturnType<typeof useOpeningCounts>;
