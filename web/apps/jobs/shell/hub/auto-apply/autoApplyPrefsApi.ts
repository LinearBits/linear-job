import { invalidateAccountQueries } from '@/platform/api/query/accountQuery';
import { apiRequestOrThrow } from '@jobs/platform/api/platformClient';
import { isLocalId } from '@jobs/lib/persistence/localId';
import { notifyApplicationsChanged } from '@jobs/lib/events/applicationsChanged';
import { activeRoleId, setActiveRole, withRoleQuery } from '@jobs/shell/roles/activeRole';
import type {
  Application,
  ApplyPreferences,
  LocationPref,
  RemotePref,
  ReviewCard,
  ReviewDecisionKind,
  WorkMode,
} from '@jobs/lib/types/jobTypes';

async function request<T>(path: string, init: RequestInit = {}): Promise<T | null> {
  return apiRequestOrThrow<T | null>(path, init);
}

// --- Apply preferences ---

const DEFAULT_APPLY_PREFERENCES: ApplyPreferences = {
  titles: [],
  locations: [],
  remotePref: 'any',
  matchFloor: 60,
  dailyCap: 5,
  sources: [],
  excludedCompanies: [],
  autopilotEnabled: false,
  experienceLevels: [],
  jobTypes: [],
  contractTypes: [],
  industries: [],
  locationPrefs: [],
  radiusKm: null,
  minSalary: null,
  minHourlyRate: null,
  salaryCurrency: 'USD',
  weeklyGoal: 10,
};

const REMOTE_PREFS: readonly RemotePref[] = ['any', 'remote', 'onsite', 'hybrid'];
const WORK_MODES: readonly WorkMode[] = ['remote', 'hybrid', 'on_site'];

function locationPrefList(value: unknown): LocationPref[] {
  if (!Array.isArray(value)) return [];
  const out: LocationPref[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Partial<LocationPref>;
    if (typeof raw.name !== 'string' || !raw.name.trim()) continue;
    const place: LocationPref = {
      name: raw.name,
      modes: Array.isArray(raw.modes)
        ? raw.modes.filter((m): m is WorkMode => WORK_MODES.includes(m))
        : [],
    };
    if (typeof raw.lat === 'number' && typeof raw.lng === 'number') {
      place.lat = raw.lat;
      place.lng = raw.lng;
    }
    out.push(place);
  }
  return out;
}

function optionalInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

function intIn(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
}

/**
 * The form reads `titles.join(', ')` and `matchFloor` as a percent; a null list
 * or out-of-range number from an older row must not crash or render NaN.
 */
export function normalizeApplyPreferences(raw: Partial<ApplyPreferences> | null | undefined) {
  if (!raw) return { ...DEFAULT_APPLY_PREFERENCES };
  const d = DEFAULT_APPLY_PREFERENCES;
  const prefs: ApplyPreferences = {
    titles: stringList(raw.titles),
    locations: stringList(raw.locations),
    remotePref: REMOTE_PREFS.includes(raw.remotePref as RemotePref)
      ? (raw.remotePref as RemotePref)
      : d.remotePref,
    matchFloor: intIn(raw.matchFloor, 0, 100, d.matchFloor),
    dailyCap: intIn(raw.dailyCap, 0, 50, d.dailyCap),
    sources: stringList(raw.sources),
    excludedCompanies: stringList(raw.excludedCompanies),
    autopilotEnabled: raw.autopilotEnabled === true,
    experienceLevels: stringList(raw.experienceLevels),
    jobTypes: stringList(raw.jobTypes),
    contractTypes: stringList(raw.contractTypes),
    industries: stringList(raw.industries),
    locationPrefs: locationPrefList(raw.locationPrefs),
    radiusKm: optionalInt(raw.radiusKm),
    minSalary: optionalInt(raw.minSalary),
    minHourlyRate: optionalInt(raw.minHourlyRate),
    salaryCurrency:
      typeof raw.salaryCurrency === 'string' && raw.salaryCurrency ? raw.salaryCurrency : 'USD',
    weeklyGoal: raw.weeklyGoal ? intIn(raw.weeklyGoal, 1, 200, 10) : 10,
  };
  if (raw.updatedAt) prefs.updatedAt = raw.updatedAt;
  return prefs;
}

/** A role removed elsewhere: fall back to the main search and retry once. */
async function withActiveRole<T>(run: (path: (p: string) => string) => Promise<T>): Promise<T> {
  try {
    return await run(withRoleQuery);
  } catch (err) {
    if (activeRoleId() && err instanceof Error && /role not found/i.test(err.message)) {
      setActiveRole(null);
      return run((p) => p);
    }
    throw err;
  }
}

export async function getApplyPreferences(): Promise<ApplyPreferences> {
  return withActiveRole(async (path) => {
    const res = await request<{ preferences: ApplyPreferences }>(
      path('/api/jobs/apply-preferences'),
    );
    return normalizeApplyPreferences(res?.preferences);
  });
}

export async function saveApplyPreferences(
  prefs: Partial<ApplyPreferences>,
): Promise<ApplyPreferences> {
  return withActiveRole(async (path) => {
    const res = await request<{ preferences: ApplyPreferences }>(
      path('/api/jobs/apply-preferences'),
      {
        method: 'PUT',
        body: JSON.stringify(prefs),
      },
    );
    if (!res) throw new Error('Save failed');
    // The company and role lists leave out the excluded companies.
    void invalidateAccountQueries(['jobs', 'excluded-companies']);
    void invalidateAccountQueries(['jobs', 'openings']);
    return normalizeApplyPreferences(res.preferences);
  });
}

// --- Review deck ---

export async function fetchReviewDeck(resumeId: string, limit = 10): Promise<ReviewCard[]> {
  if (isLocalId(resumeId)) return [];
  return withActiveRole(async (path) => {
    const res = await request<{ cards: ReviewCard[] }>(
      path(`/api/jobs/review?resumeId=${encodeURIComponent(resumeId)}&limit=${limit}`),
    );
    return res?.cards ?? [];
  });
}

/**
 * An approval's outcome: `queued` only when AI Apply took a run. With
 * `skipReason` the role was saved but not queued (not-authorized-country,
 * no-sponsorship, clearance-required, citizenship-required,
 * eligibility-unchecked).
 */
export interface ReviewDecisionResult {
  application: Application | null;
  queued: boolean;
  skipReason?: string;
}

export async function submitReviewDecision(
  jobId: string,
  decision: ReviewDecisionKind,
  reason?: string,
  queueAiApply?: boolean,
  /** The résumé the deck scored against; a decline learns its gaps from it. */
  resumeId?: string,
): Promise<ReviewDecisionResult | null> {
  if (isLocalId(jobId)) return null;
  const res = await request<{
    decision: string;
    application?: Application;
    run?: unknown;
    skipReason?: string;
  }>('/api/jobs/review/decision', {
    method: 'POST',
    body: JSON.stringify({
      jobId,
      decision,
      reason,
      queueAiApply,
      ...(resumeId && !isLocalId(resumeId) ? { resumeId } : {}),
      ...(activeRoleId() ? { roleId: activeRoleId() } : {}),
    }),
  });
  if (res?.application) notifyApplicationsChanged();
  return {
    application: res?.application ?? null,
    queued: Boolean(res?.run),
    ...(typeof res?.skipReason === 'string' && res.skipReason
      ? { skipReason: res.skipReason }
      : {}),
  };
}

// --- Application kit + assisted apply ---

interface KitReadinessItem {
  key: string;
  label: string;
  status: 'ready' | 'missing' | 'stale';
}

export interface KitReadiness {
  items: KitReadinessItem[];
  ready: number;
  total: number;
  percent: number;
}

export async function buildApplicationKit(
  applicationId: string,
  input: { resumeVariantId?: string; coverLetterId?: string; answerIds?: string[] },
): Promise<{ application: Application; readiness: KitReadiness }> {
  if (isLocalId(applicationId)) throw new Error('not found');
  const body = {
    ...input,
    ...(input.resumeVariantId && isLocalId(input.resumeVariantId)
      ? { resumeVariantId: undefined }
      : {}),
    ...(input.coverLetterId && isLocalId(input.coverLetterId) ? { coverLetterId: undefined } : {}),
    ...(input.answerIds ? { answerIds: input.answerIds.filter((id) => !isLocalId(id)) } : {}),
  };
  if (body.resumeVariantId === undefined) {
    delete (body as { resumeVariantId?: string }).resumeVariantId;
  }
  if (body.coverLetterId === undefined) delete (body as { coverLetterId?: string }).coverLetterId;
  const res = await request<{ application: Application; readiness: KitReadiness }>(
    `/api/jobs/applications/${encodeURIComponent(applicationId)}/kit`,
    {
      method: 'POST',
      body: JSON.stringify(body),
    },
  );
  if (!res) throw new Error('Kit build failed');
  return res;
}

export async function submitApplication(
  applicationId: string,
): Promise<{ application: Application; applyUrl: string; creditsBalance: number }> {
  if (isLocalId(applicationId)) throw new Error('not found');
  const res = await request<{ application: Application; applyUrl: string; creditsBalance: number }>(
    `/api/jobs/applications/${encodeURIComponent(applicationId)}/submit`,
    { method: 'POST' },
  );
  if (!res) throw new Error('Submit failed');
  return res;
}
