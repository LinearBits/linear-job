import { platformFetchResult } from '@jobs/platform/api/platformClient';
import {
  ACTIVITY_CATEGORIES,
  type ManualActivityCategory,
  type ManualActivityMethod,
  type ManualWorkSearchActivity,
} from './manualActivities';

/**
 * The signed-in member's work-search log on the server
 * (`/api/jobs/work-search/activities`, migration 441). Activities are
 * addressed by the id the browser gave them, so every call here can be
 * retried without creating a duplicate.
 */

const BASE = '/api/jobs/work-search/activities';
const EMPTY_RESPONSE = 'The server sent an empty response. Try again.';

export type WorkSearchResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; error: string };

interface ServerActivity {
  id: string;
  date: string;
  category: string;
  organization: string;
  roleOrTopic: string;
  contactPerson?: string;
  method: string;
  result: string;
  notes?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface WorkSearchImport {
  imported: string[];
  existing: string[];
  /** Activities the account could not take, each with the reason. */
  rejected: Array<{ id: string; error: string }>;
  /** The member's whole log after the upload. */
  activities: ManualWorkSearchActivity[];
}

function fromServer(a: ServerActivity): ManualWorkSearchActivity {
  return {
    id: a.id,
    date: a.date,
    category: (a.category in ACTIVITY_CATEGORIES ? a.category : 'other') as ManualActivityCategory,
    organization: a.organization ?? '',
    roleOrTopic: a.roleOrTopic ?? '',
    contactPerson: a.contactPerson || undefined,
    method: (a.method || 'Online') as ManualActivityMethod,
    result: a.result ?? '',
    notes: a.notes || undefined,
    createdAt: a.createdAt ?? '',
    updatedAt: a.updatedAt || undefined,
  };
}

function toBody(a: ManualWorkSearchActivity) {
  return {
    id: a.id,
    date: a.date,
    category: a.category,
    organization: a.organization,
    roleOrTopic: a.roleOrTopic,
    contactPerson: a.contactPerson ?? '',
    method: a.method,
    result: a.result,
    notes: a.notes ?? '',
    createdAt: a.createdAt,
  };
}

function activityPath(id: string): string {
  return `${BASE}/${encodeURIComponent(id)}`;
}

export async function listWorkSearchActivities(): Promise<
  WorkSearchResult<ManualWorkSearchActivity[]>
> {
  const res = await platformFetchResult<{ activities?: ServerActivity[] }>(BASE);
  if (!res.ok) return res;
  if (!Array.isArray(res.data?.activities))
    return { ok: false, status: 502, error: EMPTY_RESPONSE };
  return { ok: true, data: res.data.activities.map(fromServer) };
}

/** Creates the activity or replaces the account's copy with the same id. */
export async function putWorkSearchActivity(
  activity: ManualWorkSearchActivity,
): Promise<WorkSearchResult<ManualWorkSearchActivity>> {
  const res = await platformFetchResult<{ activity?: ServerActivity }>(activityPath(activity.id), {
    method: 'PUT',
    body: JSON.stringify(toBody(activity)),
  });
  if (!res.ok) return res;
  if (!res.data?.activity) return { ok: false, status: 502, error: EMPTY_RESPONSE };
  return { ok: true, data: fromServer(res.data.activity) };
}

/** Succeeds whether or not the account still had the activity. */
export async function deleteWorkSearchActivity(id: string): Promise<WorkSearchResult<null>> {
  const res = await platformFetchResult<null>(activityPath(id), { method: 'DELETE' });
  return res.ok ? { ok: true, data: null } : res;
}

/** Adds the activities the account lacks; ones it already has stay as they are. */
export async function importWorkSearchActivities(
  activities: ManualWorkSearchActivity[],
): Promise<WorkSearchResult<WorkSearchImport>> {
  const res = await platformFetchResult<{
    imported?: string[];
    existing?: string[];
    rejected?: Array<{ id: string; error: string }>;
    activities?: ServerActivity[];
  }>(`${BASE}/import`, {
    method: 'POST',
    body: JSON.stringify({ activities: activities.map(toBody) }),
  });
  if (!res.ok) return res;
  const data = res.data;
  if (!data || !Array.isArray(data.activities)) {
    return { ok: false, status: 502, error: EMPTY_RESPONSE };
  }
  return {
    ok: true,
    data: {
      imported: data.imported ?? [],
      existing: data.existing ?? [],
      rejected: data.rejected ?? [],
      activities: data.activities.map(fromServer),
    },
  };
}
