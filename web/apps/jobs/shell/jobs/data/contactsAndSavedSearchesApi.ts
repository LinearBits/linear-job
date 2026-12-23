import { platformFetch, platformFetchResult } from '@jobs/platform/api/platformClient';
import { isLocalId } from '@jobs/lib/persistence/localId';
import type { JobSearchQuery, JobSummary, JobsResult, MatchMap } from '@jobs/lib/types/jobTypes';
import { jobsRequest } from './jobsRequest';

export type ContactRelationship =
  | 'unknown'
  | 'recruiter'
  | 'hiring_manager'
  | 'referral'
  | 'colleague'
  | 'alum'
  | 'friend'
  | 'staffing_agency'
  | 'founder';

export type ContactLeadStatus = 'new' | 'reached_out' | 'replied' | 'referred' | 'active' | 'cold';

export interface JobContact {
  id: string;
  companyId?: string;
  companyName: string;
  fullName: string;
  role: string;
  email: string;
  linkedinUrl: string;
  relationship: ContactRelationship;
  source: 'manual' | 'import' | 'mail_thread' | 'interview_event' | 'extension' | 'linkedin';
  leadStatus?: ContactLeadStatus | string;
  nextFollowUpAt?: string | null;
  tags?: string[];
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface ContactTouch {
  id: number;
  contactId: string;
  applicationId?: string;
  channel: 'email' | 'linkedin' | 'call' | 'meeting' | 'other';
  direction: 'inbound' | 'outbound';
  summary: string;
  occurredAt: string;
  followUpAt?: string;
}

export interface FollowUp {
  id: number;
  contactId: string;
  applicationId?: string;
  channel: string;
  summary: string;
  followUpAt: string;
  contactName: string;
  companyName: string;
}

const CONTACTS_PAGE_MAX = 200;

export async function listContacts(
  filter: {
    applicationId?: string;
    companyId?: string;
    requireFresh?: boolean;
  } = {},
): Promise<JobContact[]> {
  // The list is paged (50 by default); one application's or company's contacts fit in the largest page.
  const qs = new URLSearchParams({ limit: String(CONTACTS_PAGE_MAX) });
  if (filter.applicationId) qs.set('applicationId', filter.applicationId);
  if (filter.companyId) qs.set('companyId', filter.companyId);
  const result = await platformFetch<{ contacts: JobContact[] }>(`/api/jobs/contacts?${qs}`);
  if (filter.requireFresh && !result) {
    throw new Error('Could not read contacts.');
  }
  return result?.contacts ?? [];
}

export async function createContact(
  input: Pick<JobContact, 'companyName' | 'fullName'> &
    Partial<
      Pick<
        JobContact,
        | 'companyId'
        | 'role'
        | 'email'
        | 'linkedinUrl'
        | 'relationship'
        | 'leadStatus'
        | 'nextFollowUpAt'
        | 'tags'
        | 'notes'
      >
    >,
): Promise<JobsResult<JobContact>> {
  const res = await jobsRequest<{ contact: JobContact }>('/api/jobs/contacts', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return res.ok ? { ok: true, data: res.data.contact } : res;
}

/** Patches only the fields given; the contact changes on every application it is attached to. */
export async function updateContact(
  contactId: string,
  patch: Partial<
    Pick<
      JobContact,
      | 'companyId'
      | 'companyName'
      | 'fullName'
      | 'role'
      | 'email'
      | 'linkedinUrl'
      | 'relationship'
      | 'leadStatus'
      | 'nextFollowUpAt'
      | 'tags'
      | 'notes'
    >
  >,
): Promise<JobsResult<JobContact>> {
  if (isLocalId(contactId)) return { ok: false, status: 404, error: 'not found' };
  const res = await jobsRequest<{ contact: JobContact }>(
    `/api/jobs/contacts/${encodeURIComponent(contactId)}`,
    { method: 'PATCH', body: JSON.stringify(patch) },
  );
  return res.ok ? { ok: true, data: res.data.contact } : res;
}

/** Deletes the contact from the account — every application loses it, unlike a detach. */
export async function deleteContact(contactId: string): Promise<JobsResult<null>> {
  if (isLocalId(contactId)) return { ok: false, status: 404, error: 'not found' };
  const res = await jobsRequest<{ deleted: boolean }>(
    `/api/jobs/contacts/${encodeURIComponent(contactId)}`,
    { method: 'DELETE' },
  );
  return res.ok ? { ok: true, data: null } : res;
}

export async function setApplicationContact(
  applicationId: string,
  contactId: string,
  action: 'attach' | 'detach' = 'attach',
): Promise<JobsResult<null>> {
  if (isLocalId(applicationId) || isLocalId(contactId)) {
    return { ok: false, status: 404, error: 'not found' };
  }
  return jobsRequest<null>(`/api/jobs/applications/${encodeURIComponent(applicationId)}/contacts`, {
    method: 'POST',
    body: JSON.stringify({ contactId, action }),
  });
}

export async function createContactTouch(
  contactId: string,
  input: {
    applicationId?: string;
    channel: ContactTouch['channel'];
    direction?: ContactTouch['direction'];
    summary: string;
    followUpAt?: string;
  },
): Promise<JobsResult<ContactTouch>> {
  if (isLocalId(contactId)) return { ok: false, status: 404, error: 'not found' };
  const body = {
    ...input,
    ...(input.applicationId && isLocalId(input.applicationId) ? { applicationId: undefined } : {}),
  };
  if (body.applicationId === undefined) delete (body as { applicationId?: string }).applicationId;
  const res = await jobsRequest<{ touch: ContactTouch }>(
    `/api/jobs/contacts/${encodeURIComponent(contactId)}/touches`,
    {
      method: 'POST',
      body: JSON.stringify(body),
    },
  );
  return res.ok ? { ok: true, data: res.data.touch } : res;
}

export async function listFollowUps(
  applicationId?: string,
  { requireFresh = false }: { requireFresh?: boolean } = {},
): Promise<FollowUp[]> {
  // Scope to one application when known so an expanded card fetches only its own
  // reminders instead of the user's entire follow-up set.
  const query = applicationId ? `?applicationId=${encodeURIComponent(applicationId)}` : '';
  const result = await platformFetch<{ followUps: FollowUp[] }>(`/api/jobs/follow-ups${query}`);
  if (requireFresh && !result) {
    throw new Error('Could not read follow-ups.');
  }
  return result?.followUps ?? [];
}

export async function matchJobs(resumeId: string, jobIds: string[]): Promise<MatchMap | null> {
  if (isLocalId(resumeId)) return null;
  const ids = Array.from(new Set(jobIds.filter((id) => !isLocalId(id))));
  if (ids.length === 0) return {};
  const batches = Array.from({ length: Math.ceil(ids.length / 100) }, (_, index) =>
    ids.slice(index * 100, index * 100 + 100),
  );
  const results = await Promise.all(
    batches.map((jobIds) =>
      platformFetch<{ matches: MatchMap }>('/api/jobs/match', {
        method: 'POST',
        body: JSON.stringify({ resumeId, jobIds }),
      }),
    ),
  );
  if (results.every((result) => result === null)) return null;
  return Object.assign(
    {},
    ...results
      .filter((result): result is { matches: MatchMap } => !!result)
      .map((result) => result.matches),
  );
}

// ---------------------------------------------------------------------------
// Saved searches (server-backed subscriptions with independent alerting).
// ---------------------------------------------------------------------------

export type SavedSearchCadence = 'instant' | 'hourly' | 'daily' | 'off';

/** A named, independently-alerting search subscription. `filter` is a serialized JobSearchQuery. */
export interface SavedSearch {
  id: string;
  name: string;
  filter: JobSearchQuery;
  resumeId?: string;
  matchFloor: number;
  channels: string[];
  cadence: SavedSearchCadence;
  priorityAlerts?: boolean;
  quietStart?: number;
  quietEnd?: number;
  timezone: string;
  dailyCap: number;
  lastAlertAt?: string;
  cursorAt: string;
  active: boolean;
  hitCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface SavedSearchInput {
  name: string;
  filter?: JobSearchQuery;
  resumeId?: string | null;
  matchFloor?: number;
  channels?: string[];
  cadence?: SavedSearchCadence;
  priorityAlerts?: boolean;
  quietStart?: number | null;
  quietEnd?: number | null;
  timezone?: string;
  dailyCap?: number;
  active?: boolean;
}

export async function listSavedSearches(): Promise<SavedSearch[]> {
  const res = await platformFetch<{ savedSearches: SavedSearch[] }>('/api/jobs/saved-searches', {
    auth: true,
  });
  return res?.savedSearches ?? [];
}

export async function listSavedSearchSettings(): Promise<{
  savedSearches: SavedSearch[];
  priorityAlertsAvailable: boolean;
}> {
  const res = await platformFetchResult<{
    savedSearches: SavedSearch[];
    priorityAlertsAvailable?: boolean;
  }>('/api/jobs/saved-searches', { auth: true });
  if (!res.ok) throw new Error(res.error);
  return {
    savedSearches: res.data?.savedSearches ?? [],
    priorityAlertsAvailable: res.data?.priorityAlertsAvailable === true,
  };
}

/** Like {@link listSavedSearches}, but rejects when the list could not be read. */
export async function listSavedSearchesStrict(): Promise<SavedSearch[]> {
  return (await listSavedSearchSettings()).savedSearches;
}

export async function createSavedSearch(input: SavedSearchInput): Promise<JobsResult<SavedSearch>> {
  const body = {
    ...input,
    ...(input.resumeId && isLocalId(input.resumeId) ? { resumeId: null } : {}),
  };
  const res = await jobsRequest<{ savedSearch: SavedSearch }>('/api/jobs/saved-searches', {
    method: 'POST',
    body: JSON.stringify(body),
  });
  if (!res.ok) return res;
  return { ok: true, data: res.data.savedSearch };
}

export async function updateSavedSearch(
  id: string,
  patch: Partial<SavedSearchInput>,
): Promise<JobsResult<SavedSearch>> {
  if (isLocalId(id)) return { ok: false, status: 404, error: 'not found' };
  const body = {
    ...patch,
    ...(patch.resumeId && isLocalId(patch.resumeId) ? { resumeId: null } : {}),
  };
  const res = await jobsRequest<{ savedSearch: SavedSearch }>(
    `/api/jobs/saved-searches/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(body),
    },
  );
  if (!res.ok) return res;
  return { ok: true, data: res.data.savedSearch };
}

export async function deleteSavedSearch(id: string): Promise<boolean> {
  if (isLocalId(id)) return false;
  const res = await jobsRequest<{ deleted: boolean }>(
    `/api/jobs/saved-searches/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
    },
  );
  return res.ok;
}

export interface SavedSearchPreview {
  jobs: JobSummary[];
  total: number;
}

/** The jobs that would trigger this saved search's alert right now (read-only, capped server-side). */
export async function previewSavedSearch(id: string): Promise<JobsResult<SavedSearchPreview>> {
  if (isLocalId(id)) return { ok: false, status: 404, error: 'Sign in to preview matches' };
  const res = await jobsRequest<{ jobs?: JobSummary[] | null; total?: number }>(
    `/api/jobs/saved-searches/${encodeURIComponent(id)}/preview`,
  );
  if (!res.ok) return res;
  const jobs = res.data?.jobs ?? [];
  return { ok: true, data: { jobs, total: res.data?.total ?? jobs.length } };
}
