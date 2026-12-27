import { platformFetch } from '@jobs/platform/api/platformClient';
import { isLocalId } from '@jobs/lib/persistence/localId';
import type { JobsResult } from '@jobs/lib/types/jobTypes';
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
