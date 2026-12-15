import {
  createSavedSearch,
  listSavedSearchSettings,
  type JobSearchQuery,
  type SavedSearch,
  type SavedSearchCadence,
  type SavedSearchPreview,
} from '@jobs/shell/jobs/data/jobsApi';
import type { SavedSearchFeedConfig } from '@jobs/shell/jobs/data/featuresApi';
import { roleLabel } from '@jobs/shell/jobs/data/roleTaxonomy';
import { removeJobsSavedSearches } from '@jobs/platform/api/jobsSettingsApi';
import {
  removeLocalSavedSearches,
  type LocalSavedSearch,
} from '@jobs/store/guestPersistence/savedSearchesLocal';
import { isLocalId } from '@jobs/lib/persistence/localId';
import { sourceLabel } from './hubUi';

/** Cloud create/update must never send a guest `local-…` resume id. */
export function cloudSavedSearchResumeId(resumeId: string | null | undefined): string | null {
  if (!resumeId || isLocalId(resumeId)) return null;
  return resumeId;
}

export const CADENCE_OPTIONS: { value: SavedSearchCadence; label: string }[] = [
  { value: 'instant', label: 'As found' },
  { value: 'hourly', label: 'Hourly digest' },
  { value: 'daily', label: 'Daily digest' },
  { value: 'off', label: 'Muted' },
];

/** Device-store cap, enforced here so a guest is told instead of silently trimmed on sign-in. */
export const GUEST_SAVED_SEARCH_LIMIT = 12;

export const THRESHOLD_OPTIONS = [
  { value: 0, label: 'Any match' },
  { value: 40, label: '40%+' },
  { value: 60, label: '60%+' },
  { value: 80, label: '80%+' },
];

/** Human-readable chips summarizing a stored filter. */
export function describeSavedFilter(filter: JobSearchQuery): string[] {
  const chips: string[] = [];
  if (filter.q) chips.push(`"${filter.q}"`);
  for (const role of filter.roles ?? []) chips.push(roleLabel(role));
  if (filter.company) chips.push(filter.company);
  if (filter.country) chips.push(filter.country);
  if (filter.remote === 'true') chips.push('Remote');
  if (filter.location) chips.push(filter.location);
  if (filter.department) chips.push(filter.department);
  if (filter.source) chips.push(sourceLabel(filter.source));
  if (filter.ghostRisk === 'fresh') chips.push('Fresh only');
  for (const skill of filter.skills ?? []) chips.push(skill);
  if (chips.length === 0) chips.push('All tech roles');
  return chips;
}

/**
 * The saved-search list carries the row's feed state (token, feed URLs,
 * webhook). Without it a reloaded panel treated an existing feed as new:
 * "Enable & Save" rotated the token (old RSS/JSON links 404) and wiped the
 * webhook.
 */
export type SavedSearchWithFeed = SavedSearch & Partial<Omit<SavedSearchFeedConfig, 'id'>>;

export function feedConfigFromSearch(search: SavedSearchWithFeed): SavedSearchFeedConfig | null {
  if (!search.feedToken && !search.webhookUrl) return null;
  return {
    id: search.id,
    ...(search.feedToken ? { feedToken: search.feedToken } : {}),
    ...(search.webhookUrl ? { webhookUrl: search.webhookUrl } : {}),
    ...(search.jsonFeedUrl ? { jsonFeedUrl: search.jsonFeedUrl } : {}),
    ...(search.rssFeedUrl ? { rssFeedUrl: search.rssFeedUrl } : {}),
  };
}

export function cadenceLabel(cadence: SavedSearchCadence): string {
  return CADENCE_OPTIONS.find((option) => option.value === cadence)?.label ?? cadence;
}

export function lastFiredLabel(iso?: string): string {
  if (!iso) return 'Never fired';
  const when = new Date(iso);
  const mins = Math.round((Date.now() - when.getTime()) / 60000);
  if (mins < 1) return 'Fired just now';
  if (mins < 60) return `Fired ${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `Fired ${hours}h ago`;
  return `Fired ${Math.round(hours / 24)}d ago`;
}

function canonicalGuestFilter(raw: object): JobSearchQuery {
  const value = raw as Record<string, unknown>;
  if ('query' in value || 'remoteOnly' in value || 'freshness' in value) {
    const result: JobSearchQuery = {};
    if (typeof value.query === 'string') result.q = value.query;
    if (typeof value.company === 'string') result.company = value.company;
    if (value.remoteOnly === true) result.remote = 'true';
    if (typeof value.source === 'string') result.source = value.source;
    if (typeof value.location === 'string') result.location = value.location;
    if (typeof value.department === 'string') result.department = value.department;
    if (['1', '3', '7', '30'].includes(String(value.freshness))) {
      result.changedWithinDays = Number(value.freshness) as 1 | 3 | 7 | 30;
    }
    if (['fresh', 'aging', 'stale'].includes(String(value.ghostRisk))) {
      result.ghostRisk = value.ghostRisk as 'fresh' | 'aging' | 'stale';
    }
    if (['fresh', 'posted', 'match', 'ghost', 'company', 'distance'].includes(String(value.sort))) {
      result.sort = value.sort as NonNullable<JobSearchQuery['sort']>;
    }
    if (
      typeof value.nearLat === 'number' &&
      typeof value.nearLng === 'number' &&
      typeof value.radiusMi === 'number'
    ) {
      result.lat = value.nearLat;
      result.lng = value.nearLng;
      result.radiusKm = Math.round(value.radiusMi * 1.60934);
    }
    return result;
  }
  return { ...(raw as JobSearchQuery) };
}

export function localToSavedSearch(row: LocalSavedSearch): SavedSearch {
  const now = row.createdAt ?? new Date().toISOString();
  return {
    id: row.id,
    name: row.name,
    filter: canonicalGuestFilter(row.filter),
    ...(row.resumeId ? { resumeId: row.resumeId } : {}),
    matchFloor: row.matchFloor ?? 0,
    channels: row.channels ?? ['inbox'],
    cadence: row.cadence ?? 'daily',
    timezone: row.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC',
    dailyCap: row.dailyCap ?? 20,
    cursorAt: now,
    active: row.active ?? true,
    hitCount: 0,
    createdAt: now,
    updatedAt: now,
  };
}

export function savedToLocal(search: SavedSearch): LocalSavedSearch {
  return {
    id: search.id,
    name: search.name,
    filter: search.filter,
    ...(search.resumeId ? { resumeId: search.resumeId } : {}),
    matchFloor: search.matchFloor,
    channels: search.channels,
    cadence: search.cadence,
    timezone: search.timezone,
    dailyCap: search.dailyCap,
    active: search.active,
    createdAt: search.createdAt,
  };
}

// Name only: the server normalizes/reorders filters, so a filter-based key
// would never match the server's copy and the same search would re-sync forever.
// The server enforces per-user name uniqueness, so the name is the identity.
export function savedSearchKey(search: Pick<SavedSearch, 'name'>): string {
  return search.name.trim().toLowerCase();
}

export type PreviewState =
  | { status: 'loading' }
  | { status: 'error'; error: string }
  | ({ status: 'ready' } & SavedSearchPreview);

/**
 * Creates each search in `local` on the signed-in account (the saved-search
 * table every list and alert reads) unless the account already has its name.
 * Each device copy is deleted once its search is on the account, and the
 * settings presets older clients kept are dropped with it; a failed one stays.
 */
export async function loadAndMigrateSavedSearches(
  local: SavedSearch[],
  isCancelled: () => boolean,
): Promise<{
  searches: SavedSearch[];
  remaining: SavedSearch[];
  priorityAlertsAvailable: boolean;
} | null> {
  const { savedSearches: remote, priorityAlertsAvailable } = await listSavedSearchSettings();
  const known = new Set(remote.map(savedSearchKey));
  const migrated: SavedSearch[] = [];
  const remaining: SavedSearch[] = [];
  const synced = new Set<string>();
  const onAccount = (search: SavedSearch) => {
    synced.add(search.id);
    removeLocalSavedSearches(new Set([search.id]));
  };
  for (const search of local) {
    // Re-check between awaits: a StrictMode/remount overlap would otherwise
    // run two copies of this loop and double-create server rows.
    if (isCancelled()) break;
    if (known.has(savedSearchKey(search))) {
      onAccount(search);
      continue;
    }
    const result = await createSavedSearch({
      name: search.name,
      filter: search.filter,
      resumeId: cloudSavedSearchResumeId(search.resumeId),
      matchFloor: search.matchFloor,
      channels: search.channels,
      cadence: search.cadence,
      timezone: search.timezone,
      dailyCap: search.dailyCap,
      active: search.active,
    });
    if (result.ok) {
      migrated.push(result.data);
      known.add(savedSearchKey(result.data));
      onAccount(search);
    } else if (result.status === 409) {
      // Name already taken on the account — the search is synced (the server
      // copy is in `remote`); drop the local one instead of retrying forever.
      known.add(savedSearchKey(search));
      onAccount(search);
    } else {
      remaining.push(search);
    }
  }
  if (synced.size > 0) void removeJobsSavedSearches(synced);
  if (isCancelled()) return null;
  return {
    searches: [...migrated, ...remote],
    remaining,
    priorityAlertsAvailable,
  };
}
