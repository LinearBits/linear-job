import { platformFetchResult } from '@jobs/platform/api/platformClient';
import { isRoleCategory, type RoleCategory } from '@jobs/shell/jobs/data/roleTaxonomy';

const PULSE_WINDOWS = ['7d', '30d'] as const;
export type PulseWindow = (typeof PULSE_WINDOWS)[number];

type RoleCounts = Partial<Record<RoleCategory, number>>;

export interface PulseCompany {
  companyId: string;
  slug: string;
  name: string;
  logoUrl: string;
  newRoles: number;
  openRoles: number;
}

export interface PulseSkill {
  skill: string;
  count: number;
  /** Change in new roles naming the skill against the previous window of the same length: a role count, not a percent. */
  delta: number | null;
}

interface PulseCompBand {
  p25: number;
  p50: number;
  p75: number;
  currency: string;
  sample: number;
}

export interface MarketPulse {
  window: PulseWindow;
  generatedAt: string;
  newRoles: { total: number; byRole: RoleCounts };
  openRoles: { total: number; byRole: RoleCounts };
  topHiring: PulseCompany[];
  trendingSkills: PulseSkill[];
  /** Share of open roles that are remote, 0–1. */
  remoteShare: number;
  compByRole: Partial<Record<RoleCategory, PulseCompBand>>;
  /** Market the pulse covers ('' = every market). */
  country: string;
  /** Open roles across every market, for the scope note. */
  allMarketsOpen: number;
  /** Every complete disclosed range behind the pay bands (small roles included). */
  compSample: number;
}

export function isPulseWindow(value: unknown): value is PulseWindow {
  return typeof value === 'string' && (PULSE_WINDOWS as readonly string[]).includes(value);
}

function finite(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function roleCounts(raw: unknown): RoleCounts {
  const counts: RoleCounts = {};
  if (!raw || typeof raw !== 'object') return counts;
  for (const [key, value] of Object.entries(raw)) {
    if (isRoleCategory(key) && finite(value) > 0) counts[key] = finite(value);
  }
  return counts;
}

function compBands(raw: unknown): MarketPulse['compByRole'] {
  const bands: MarketPulse['compByRole'] = {};
  if (!raw || typeof raw !== 'object') return bands;
  for (const [key, value] of Object.entries(raw as Record<string, Partial<PulseCompBand>>)) {
    if (!isRoleCategory(key) || !value) continue;
    const band = {
      p25: finite(value.p25),
      p50: finite(value.p50),
      p75: finite(value.p75),
      currency: typeof value.currency === 'string' && value.currency ? value.currency : 'USD',
      sample: finite(value.sample),
    };
    if (band.p50 > 0 && band.sample > 0) bands[key] = band;
  }
  return bands;
}

/**
 * Coerce the wire shape defensively: a category the client does not know, a
 * missing map or a non-numeric count must never render as NaN or "other".
 */
export function normalizeMarketPulse(raw: Partial<MarketPulse>, window: PulseWindow): MarketPulse {
  return {
    window: isPulseWindow(raw.window) ? raw.window : window,
    generatedAt: typeof raw.generatedAt === 'string' ? raw.generatedAt : '',
    newRoles: { total: finite(raw.newRoles?.total), byRole: roleCounts(raw.newRoles?.byRole) },
    openRoles: { total: finite(raw.openRoles?.total), byRole: roleCounts(raw.openRoles?.byRole) },
    topHiring: (raw.topHiring ?? [])
      .filter((company) => company && company.name)
      .map((company) => ({
        companyId: String(company.companyId ?? ''),
        slug: String(company.slug ?? ''),
        name: company.name,
        logoUrl: company.logoUrl ?? '',
        newRoles: finite(company.newRoles),
        openRoles: finite(company.openRoles),
      })),
    trendingSkills: (raw.trendingSkills ?? [])
      .filter((entry) => entry && typeof entry.skill === 'string' && entry.skill.trim())
      .map((entry) => ({
        skill: entry.skill.trim(),
        count: finite(entry.count),
        delta: typeof entry.delta === 'number' && Number.isFinite(entry.delta) ? entry.delta : null,
      })),
    remoteShare: Math.min(1, Math.max(0, finite(raw.remoteShare))),
    compByRole: compBands(raw.compByRole),
    country: typeof raw.country === 'string' ? raw.country : '',
    allMarketsOpen: finite(raw.allMarketsOpen),
    compSample: finite(raw.compSample),
  };
}

export type PulseResult = { ok: true; data: MarketPulse } | { ok: false; status: number };

export async function getMarketPulse(
  window: PulseWindow,
  signal?: AbortSignal,
  country = '',
): Promise<PulseResult> {
  const params = new URLSearchParams({ window });
  if (country) params.set('country', country);
  const result = await platformFetchResult<Partial<MarketPulse>>(
    `/api/jobs/market/pulse?${params}`,
    signal ? { signal } : {},
  );
  if (!result.ok || !result.data) return { ok: false, status: result.ok ? 204 : result.status };
  return { ok: true, data: normalizeMarketPulse(result.data, window) };
}
