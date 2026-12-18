import { platformFetchResult } from '@jobs/platform/api/platformClient';
import { isRoleCategory, type RoleCategory } from '@jobs/shell/jobs/data/roleTaxonomy';

export const DIRECTORY_SORTS = ['open', 'new', 'name'] as const;
export type DirectorySort = (typeof DIRECTORY_SORTS)[number];

export interface DirectoryCompany {
  id: string;
  slug: string;
  name: string;
  logoUrl: string;
  openRoles: number;
  newRoles7d: number;
  topRoles: RoleCategory[];
  /** Share of the company's open tech roles that are remote, 0–1. */
  remoteShare: number;
  /** The canonical company has profile facts worth an "About" panel. */
  hasProfile: boolean;
  /**
   * Every board the card stands for (its own first): state kept per board,
   * like a company watch made from a role on a feed board, matches the card.
   * Always set by `getCompanyDirectory`; optional for hand-built rows.
   */
  boardIds?: string[];
}

export interface DirectoryQuery {
  q: string;
  role: RoleCategory | null;
  sort: DirectorySort;
  /** Market, as job search scopes it ('' = every market). */
  country?: string;
  /** Only these employers (board slugs or ids): starred or watched companies in one request. */
  keys?: readonly string[];
  limit: number;
  offset: number;
}

/** Most keys one directory request carries (the server's limit). */
export const DIRECTORY_KEYS_LIMIT = 50;

export type DirectoryResult =
  | { ok: true; companies: DirectoryCompany[]; total: number }
  | { ok: false };

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

function boardIds(raw: Partial<DirectoryCompany>): string[] {
  const own = String(raw.id ?? '');
  const listed = (Array.isArray(raw.boardIds) ? raw.boardIds : []).filter(
    (id): id is string => typeof id === 'string' && id !== '',
  );
  return [...new Set([own, ...listed].filter(Boolean))];
}

function normalizeCompany(raw: Partial<DirectoryCompany>): DirectoryCompany {
  return {
    id: String(raw.id ?? ''),
    slug: String(raw.slug ?? ''),
    name: String(raw.name ?? ''),
    logoUrl: typeof raw.logoUrl === 'string' ? raw.logoUrl : '',
    openRoles: count(raw.openRoles),
    newRoles7d: count(raw.newRoles7d),
    topRoles: (Array.isArray(raw.topRoles) ? raw.topRoles : []).filter(isRoleCategory),
    remoteShare: Math.min(1, count(raw.remoteShare)),
    hasProfile: raw.hasProfile === true,
    boardIds: boardIds(raw),
  };
}

/** One page of the catalog-wide employer directory (only companies with visible tech roles). */
export async function getCompanyDirectory(
  query: DirectoryQuery,
  signal?: AbortSignal,
): Promise<DirectoryResult> {
  const params = new URLSearchParams({
    sort: query.sort,
    limit: String(query.limit),
    offset: String(query.offset),
  });
  const q = query.q.trim();
  if (q) params.set('q', q);
  if (query.role) params.set('role', query.role);
  if (query.country) params.set('country', query.country);
  const keys = (query.keys ?? []).map((key) => key.trim()).filter(Boolean);
  if (keys.length > 0) params.set('keys', keys.slice(0, DIRECTORY_KEYS_LIMIT).join(','));
  const result = await platformFetchResult<{
    companies?: Partial<DirectoryCompany>[];
    total?: number;
  }>(`/api/jobs/companies/directory?${params}`, signal ? { signal } : {});
  if (!result.ok || !result.data) return { ok: false };
  const companies = (result.data.companies ?? [])
    .map(normalizeCompany)
    .filter((company) => company.name);
  return { ok: true, companies, total: Math.max(count(result.data.total), companies.length) };
}
