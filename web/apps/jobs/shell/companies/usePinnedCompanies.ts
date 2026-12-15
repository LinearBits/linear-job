import { useEffect, useMemo, useState } from 'react';
import type { RoleCategory } from '@jobs/shell/jobs/data/roleTaxonomy';
import {
  DIRECTORY_KEYS_LIMIT,
  getCompanyDirectory,
  type DirectoryCompany,
  type DirectorySort,
} from './companyDirectoryApi';

/** Most starred companies one view loads (newest stars first). */
export const PINNED_LIMIT = DIRECTORY_KEYS_LIMIT;

export type PinnedLoad =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error' }
  | {
      status: 'ready';
      companies: DirectoryCompany[];
      /** Keyed companies with no open roles under the current role and market. */
      notHiring: number;
    };

interface Fetched {
  scope: string;
  keys: readonly string[];
  companies: DirectoryCompany[] | null;
  failed: boolean;
}

function sortCompanies(companies: DirectoryCompany[], sort: DirectorySort): DirectoryCompany[] {
  const byName = (a: DirectoryCompany, b: DirectoryCompany) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  return [...companies].sort((a, b) => {
    if (sort === 'name') return byName(a, b);
    if (sort === 'new') {
      return b.newRoles7d - a.newRoles7d || b.openRoles - a.openRoles || byName(a, b);
    }
    return b.openRoles - a.openRoles || byName(a, b);
  });
}

/** A company one of the keys names: its card slug, or the id of any of its boards. */
function namedBy(company: DirectoryCompany, keys: ReadonlySet<string>): boolean {
  return (
    keys.has(company.slug) ||
    keys.has(company.id) ||
    (company.boardIds ?? []).some((id) => keys.has(id))
  );
}

/** The companies behind `keys` in one directory request; null when it fails. */
async function loadKeyed(
  keys: string[],
  role: RoleCategory | null,
  country: string,
  signal: AbortSignal,
): Promise<DirectoryCompany[] | null> {
  const result = await getCompanyDirectory(
    { q: '', role, sort: 'open', country, offset: 0, keys, limit: keys.length },
    signal,
  );
  return result.ok ? result.companies : null;
}

/**
 * A set of companies across the whole directory (starred or watched), not just
 * the page on screen, in one directory request filtered by their keys (board
 * slugs or ids). Results stay on screen while a changed set reloads, and a key
 * removed from the set drops its card at once.
 */
export function usePinnedCompanies({
  enabled,
  pins,
  role,
  sort,
  country,
  query,
  reload,
}: {
  enabled: boolean;
  /** Keys, oldest first: the newest PINNED_LIMIT are loaded. */
  pins: readonly string[];
  role: RoleCategory | null;
  sort: DirectorySort;
  country: string;
  query: string;
  reload: number;
}): PinnedLoad {
  const keys = useMemo(() => [...new Set(pins.slice(-PINNED_LIMIT))].reverse(), [pins]);
  const keyList = keys.join('\n');
  const scope = JSON.stringify([role, country, reload, keyList]);
  const [fetched, setFetched] = useState<Fetched>({
    scope: '',
    keys: [],
    companies: null,
    failed: false,
  });

  useEffect(() => {
    if (!enabled || keyList === '') return;
    const controller = new AbortController();
    const requested = keyList.split('\n');
    setFetched((current) => ({ ...current, failed: false }));
    loadKeyed(requested, role, country, controller.signal).then(
      (companies) => {
        if (controller.signal.aborted) return;
        setFetched(
          companies
            ? { scope, keys: requested, companies, failed: false }
            : (current) => ({ ...current, scope, failed: true }),
        );
      },
      () => {
        if (controller.signal.aborted) return;
        setFetched((current) => ({ ...current, scope, failed: true }));
      },
    );
    return () => controller.abort();
  }, [country, enabled, keyList, role, scope]);

  return useMemo<PinnedLoad>(() => {
    if (!enabled) return { status: 'idle' };
    if (keys.length === 0) return { status: 'ready', companies: [], notHiring: 0 };
    if (fetched.scope === scope && fetched.failed) return { status: 'error' };
    if (fetched.companies === null) return { status: 'loading' };
    const loaded = new Set(fetched.keys);
    // A whole new set (starred ⇄ watching) has nothing on screen to keep yet.
    if (fetched.scope !== scope && !keys.some((key) => loaded.has(key))) {
      return { status: 'loading' };
    }
    // While a changed set reloads, keep what is on screen minus removed keys.
    const current = new Set(keys);
    const removed = new Set(fetched.keys.filter((key) => !current.has(key)));
    const kept = fetched.companies.filter((company) => !namedBy(company, removed));
    // Keys the loaded cards stand for: two watched boards of one employer are
    // one card, not one card and one company "not hiring".
    const named = new Set(
      kept.flatMap((company) => [company.slug, company.id, ...(company.boardIds ?? [])]),
    );
    const notHiring = keys.filter((key) => loaded.has(key) && !named.has(key)).length;
    const needle = query.trim().toLocaleLowerCase();
    return {
      status: 'ready',
      companies: sortCompanies(
        kept.filter(
          (company) =>
            !needle ||
            company.name.toLocaleLowerCase().includes(needle) ||
            company.slug.toLocaleLowerCase().includes(needle),
        ),
        sort,
      ),
      notHiring,
    };
  }, [enabled, fetched, keys, query, scope, sort]);
}
