import { useCallback, useMemo, useRef, useState } from 'react';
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
  if (!stats?.checkedAt) return false;
  const age = Date.now() - Date.parse(stats.checkedAt);
  return age >= 0 && age < FRESH_MS;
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
  const [counted, setCounted] = useState<ReadonlyMap<string, OpeningStats>>(() => new Map());
  const [counting, setCounting] = useState<ReadonlySet<string>>(() => new Set());
  const [waiting, setWaiting] = useState<ReadonlySet<string>>(() => new Set());
  const pending = useRef(new Map<string, Promise<boolean>>());

  const data = query.data ?? NO_STATS;
  const loaded = useMemo(() => new Map(data.map((item) => [item.slug, item])), [data]);
  const stats = useMemo(() => {
    if (!counted.size) return loaded;
    const next = new Map(loaded);
    for (const [slug, item] of counted) {
      const prior = loaded.get(slug);
      if (
        !prior?.checkedAt ||
        (item.checkedAt && Date.parse(item.checkedAt) >= Date.parse(prior.checkedAt))
      ) {
        next.set(slug, item);
      }
    }
    return next;
  }, [loaded, counted]);

  const refresh = useCallback(
    async (slugs: readonly string[], force: boolean): Promise<boolean> => {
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
      return result.ok;
    },
    [],
  );

  const count = useCallback(
    async (slugs: readonly string[], force = false): Promise<boolean> => {
      const requests = new Set<Promise<boolean>>();
      const fresh: string[] = [];
      for (const slug of new Set(slugs)) {
        const request = pending.current.get(slug);
        if (request) requests.add(request);
        else fresh.push(slug);
      }
      if (fresh.length) {
        const request = refresh(fresh, force).finally(() => {
          for (const slug of fresh) pending.current.delete(slug);
          setCounting(new Set(pending.current.keys()));
        });
        for (const slug of fresh) pending.current.set(slug, request);
        setCounting(new Set(pending.current.keys()));
        requests.add(request);
      }
      return (await Promise.all(requests)).every(Boolean);
    },
    [refresh],
  );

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
