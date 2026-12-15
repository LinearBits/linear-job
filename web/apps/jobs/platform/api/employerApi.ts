import {
  jobInputForWire,
  normalizeApplicant,
  normalizeJob,
  normalizeMember,
  normalizeMessage,
  normalizeOrganization,
  normalizeThread,
  type WireAnalytics,
  type WireApplicant,
  type WireJob,
  type WireMembership,
  type WireMessage,
  type WireMessageThread,
  type WireOrganization,
} from './employerApi.normalize';
import { apiRequestOrThrow, ApiRequestError } from './platformClient';
import type {
  NotificationCadence,
  NotificationChannel,
  NotificationPreference,
} from './notificationTypes';

import {
  APPLICANT_STAGES,
  EMPLOYER_ROLES,
  type ApplicantAnswerSnapshot,
  type ApplicantDetail,
  type ApplicantNote,
  type ApplicantStage,
  type ApplicantSummary,
  type ApplicationRoute,
  type EmployerAnalytics,
  type EmployerClaimChallenge,
  type EmployerInterview,
  type EmployerInterviewInput,
  type EmployerInterviewStatus,
  type EmployerInvitation,
  type EmployerJob,
  type EmployerJobInput,
  type EmployerJobStatus,
  type EmployerMembership,
  type EmployerMessage,
  type EmployerMessageThread,
  type EmployerMessageThreadDetail,
  type EmployerOrganization,
  type EmployerRole,
  type EmployerVerificationResult,
  type OrganizationVerificationStatus,
  type ScreeningQuestion,
  type WorkMode,
} from './employerApi.types';

export { APPLICANT_STAGES, EMPLOYER_ROLES };
export type {
  ApplicantAnswerSnapshot,
  ApplicantDetail,
  ApplicantNote,
  ApplicantStage,
  ApplicantSummary,
  ApplicationRoute,
  EmployerAnalytics,
  EmployerClaimChallenge,
  EmployerInterview,
  EmployerInterviewInput,
  EmployerInterviewStatus,
  EmployerInvitation,
  EmployerJob,
  EmployerJobInput,
  EmployerJobStatus,
  EmployerMembership,
  EmployerMessage,
  EmployerMessageThread,
  EmployerMessageThreadDetail,
  EmployerOrganization,
  EmployerRole,
  EmployerVerificationResult,
  NotificationCadence,
  NotificationChannel,
  NotificationPreference,
  OrganizationVerificationStatus,
  ScreeningQuestion,
  WorkMode,
};

export class EmployerApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'EmployerApiError';
    this.status = status;
  }
}

type Pagination = {
  total: number;
  limit: number;
  offset: number;
};

export type Paginated<T> = Pagination & { items: T[] };

function orgPath(organizationId: string, suffix = ''): string {
  return `/api/employer/organizations/${encodeURIComponent(organizationId)}${suffix}`;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  try {
    return await apiRequestOrThrow<T>(path, init);
  } catch (error) {
    if (error instanceof ApiRequestError) {
      throw new EmployerApiError(error.message, error.status);
    }
    throw error;
  }
}

function pagination(
  value: { total?: number; limit?: number; offset?: number },
  itemCount: number,
): Pagination {
  return {
    total: value.total ?? itemCount,
    limit: value.limit ?? itemCount,
    offset: value.offset ?? 0,
  };
}

export function isEmployerCapabilityUnavailable(error: unknown): boolean {
  return error instanceof EmployerApiError && [404, 405, 501].includes(error.status);
}

export async function listEmployerOrganizations(): Promise<EmployerOrganization[]> {
  const body = await request<{ organizations?: WireOrganization[] }>('/api/employer/organizations');
  return (body.organizations ?? []).map(normalizeOrganization);
}

export async function createEmployerOrganization(input: {
  name: string;
  website?: string;
}): Promise<EmployerOrganization> {
  const body = await request<{ organization: WireOrganization }>('/api/employer/organizations', {
    method: 'POST',
    body: JSON.stringify({
      name: input.name,
      ...(input.website ? { websiteUrl: input.website } : {}),
    }),
  });
  return normalizeOrganization(body.organization);
}

export async function updateEmployerOrganization(
  organizationId: string,
  patch: Partial<Pick<EmployerOrganization, 'name' | 'website'>>,
): Promise<EmployerOrganization> {
  const body = await request<{ organization: WireOrganization }>(orgPath(organizationId), {
    method: 'PATCH',
    body: JSON.stringify({
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.website !== undefined ? { websiteUrl: patch.website } : {}),
    }),
  });
  return normalizeOrganization(body.organization);
}

export async function claimEmployerOrganization(
  organizationId: string,
  input: { domain: string },
): Promise<EmployerClaimChallenge> {
  const body = await request<{ challenge: EmployerClaimChallenge }>(
    orgPath(organizationId, '/claim'),
    { method: 'POST', body: JSON.stringify(input) },
  );
  return body.challenge;
}

export async function verifyEmployerDomain(
  organizationId: string,
): Promise<EmployerVerificationResult> {
  return request<EmployerVerificationResult>(orgPath(organizationId, '/verify-domain'), {
    method: 'POST',
  });
}

export async function requestManualEmployerVerification(
  organizationId: string,
  domain: string,
): Promise<EmployerVerificationResult> {
  return request<EmployerVerificationResult>(orgPath(organizationId, '/manual-verification'), {
    method: 'POST',
    body: JSON.stringify({ domain }),
  });
}

export async function listEmployerMembers(organizationId: string): Promise<EmployerMembership[]> {
  const body = await request<{ members?: WireMembership[] }>(orgPath(organizationId, '/members'));
  return (body.members ?? []).map(normalizeMember);
}

/**
 * What happened to the invitation email: `sent`; `unavailable` (this server
 * sends no mail); `recent` (emailed minutes ago, so no second copy);
 * `limited` (a daily invitation-mail limit); `failed`. Null when an older
 * server does not say.
 */
type InviteEmailStatus = 'sent' | 'unavailable' | 'recent' | 'limited' | 'failed';

export interface EmployerInviteResult {
  member: EmployerMembership;
  emailStatus: InviteEmailStatus | null;
}

const INVITE_EMAIL_STATUSES: readonly InviteEmailStatus[] = [
  'sent',
  'unavailable',
  'recent',
  'limited',
  'failed',
];

function inviteResult(body: {
  member: WireMembership;
  emailStatus?: unknown;
}): EmployerInviteResult {
  const status = INVITE_EMAIL_STATUSES.find((value) => value === body.emailStatus) ?? null;
  return { member: normalizeMember(body.member), emailStatus: status };
}

export async function inviteEmployerMember(
  organizationId: string,
  input: { email: string; role: EmployerRole; profileId?: string },
): Promise<EmployerInviteResult> {
  const body = await request<{ member: WireMembership; emailStatus?: unknown }>(
    orgPath(organizationId, '/members'),
    { method: 'POST', body: JSON.stringify(input) },
  );
  return inviteResult(body);
}

/** Email a pending invitation again. 429 carries when it can be resent. */
export async function resendEmployerInvite(
  organizationId: string,
  memberId: string,
): Promise<EmployerInviteResult> {
  const body = await request<{ member: WireMembership; emailStatus?: unknown }>(
    orgPath(organizationId, `/members/${encodeURIComponent(memberId)}/resend`),
    { method: 'POST' },
  );
  return inviteResult(body);
}

export async function updateEmployerMember(
  organizationId: string,
  memberId: string,
  patch: { role: EmployerRole },
): Promise<EmployerMembership> {
  const body = await request<{ member: WireMembership }>(
    orgPath(organizationId, `/members/${encodeURIComponent(memberId)}`),
    { method: 'PATCH', body: JSON.stringify(patch) },
  );
  return normalizeMember(body.member);
}

export async function removeEmployerMember(
  organizationId: string,
  memberId: string,
): Promise<void> {
  await request<void>(orgPath(organizationId, `/members/${encodeURIComponent(memberId)}`), {
    method: 'DELETE',
  });
}

/** The signed-in account's pending hiring-team invitations. */
export async function listEmployerInvitations(): Promise<EmployerInvitation[]> {
  const body = await request<{ invitations?: EmployerInvitation[] }>('/api/employer/invitations');
  return body.invitations ?? [];
}

/** Accept an invitation; the company it opens comes back. */
export async function acceptEmployerInvitation(
  invitationId: string,
): Promise<EmployerOrganization> {
  const body = await request<{ organization: WireOrganization }>(
    `/api/employer/invitations/${encodeURIComponent(invitationId)}/accept`,
    { method: 'POST' },
  );
  return normalizeOrganization(body.organization);
}

export async function declineEmployerInvitation(invitationId: string): Promise<void> {
  await request<void>(`/api/employer/invitations/${encodeURIComponent(invitationId)}/decline`, {
    method: 'POST',
  });
}

export async function listEmployerJobs(organizationId: string): Promise<EmployerJob[]> {
  const body = await request<{ jobs?: WireJob[] }>(orgPath(organizationId, '/jobs'));
  return (body.jobs ?? []).map(normalizeJob);
}

export async function createEmployerJob(
  organizationId: string,
  input: EmployerJobInput,
  idempotencyKey?: string,
): Promise<EmployerJob> {
  const body = await request<{ job: WireJob }>(orgPath(organizationId, '/jobs'), {
    method: 'POST',
    body: JSON.stringify({
      ...jobInputForWire(input),
      ...(idempotencyKey ? { idempotencyKey } : {}),
    }),
  });
  return normalizeJob(body.job);
}

export async function updateEmployerJob(
  organizationId: string,
  jobId: string,
  patch: Partial<EmployerJobInput>,
  expectedVersion: number,
): Promise<EmployerJob> {
  const body = await request<{ job: WireJob }>(
    orgPath(organizationId, `/jobs/${encodeURIComponent(jobId)}`),
    {
      method: 'PATCH',
      body: JSON.stringify({
        ...jobInputForWire(patch),
        expectedVersion,
      }),
    },
  );
  return normalizeJob(body.job);
}

async function runEmployerJobAction(
  organizationId: string,
  jobId: string,
  action: 'publish' | 'pause' | 'close' | 'duplicate',
): Promise<EmployerJob> {
  const body = await request<{ job: WireJob }>(
    orgPath(organizationId, `/jobs/${encodeURIComponent(jobId)}/${action}`),
    { method: 'POST' },
  );
  return normalizeJob(body.job);
}

export function publishEmployerJob(organizationId: string, jobId: string): Promise<EmployerJob> {
  return runEmployerJobAction(organizationId, jobId, 'publish');
}

export function pauseEmployerJob(organizationId: string, jobId: string): Promise<EmployerJob> {
  return runEmployerJobAction(organizationId, jobId, 'pause');
}

export function closeEmployerJob(organizationId: string, jobId: string): Promise<EmployerJob> {
  return runEmployerJobAction(organizationId, jobId, 'close');
}

export function duplicateEmployerJob(organizationId: string, jobId: string): Promise<EmployerJob> {
  return runEmployerJobAction(organizationId, jobId, 'duplicate');
}

export interface ApplicantListFilters {
  jobId?: string;
  stage?: ApplicantStage;
  assigneeId?: string;
  q?: string;
  limit?: number;
  offset?: number;
  signal?: AbortSignal;
}

export async function listEmployerApplicants(
  organizationId: string,
  filters: ApplicantListFilters = {},
): Promise<Paginated<ApplicantSummary>> {
  const query = new URLSearchParams();
  if (filters.jobId) query.set('jobId', filters.jobId);
  if (filters.stage) query.set('stage', filters.stage);
  if (filters.assigneeId) query.set('assigneeId', filters.assigneeId);
  if (filters.q?.trim()) query.set('q', filters.q.trim());
  if (filters.limit !== undefined) query.set('limit', String(filters.limit));
  if (filters.offset !== undefined) query.set('offset', String(filters.offset));
  const suffix = query.size ? `?${query.toString()}` : '';
  const body = await request<{
    applicants?: WireApplicant[];
    total?: number;
    limit?: number;
    offset?: number;
  }>(
    orgPath(organizationId, `/applicants${suffix}`),
    filters.signal ? { signal: filters.signal } : {},
  );
  const items = (body.applicants ?? []).map(normalizeApplicant);
  return { items, ...pagination(body, items.length) };
}

export async function getEmployerApplicant(
  organizationId: string,
  submissionId: string,
): Promise<ApplicantDetail> {
  const body = await request<{ applicant: WireApplicant }>(
    orgPath(organizationId, `/applicants/${encodeURIComponent(submissionId)}`),
  );
  return normalizeApplicant(body.applicant);
}

export async function updateEmployerApplicantStage(
  organizationId: string,
  submissionId: string,
  stage: ApplicantStage,
): Promise<ApplicantDetail> {
  const body = await request<{ applicant: WireApplicant }>(
    orgPath(organizationId, `/applicants/${encodeURIComponent(submissionId)}/stage`),
    { method: 'PATCH', body: JSON.stringify({ stage }) },
  );
  return normalizeApplicant(body.applicant);
}

export async function assignEmployerApplicant(
  organizationId: string,
  submissionId: string,
  assigneeProfileId: string | null,
): Promise<ApplicantDetail> {
  const body = await request<{ applicant: WireApplicant }>(
    orgPath(organizationId, `/applicants/${encodeURIComponent(submissionId)}/assignment`),
    { method: 'PATCH', body: JSON.stringify({ assigneeProfileId }) },
  );
  return normalizeApplicant(body.applicant);
}

export async function listEmployerApplicantNotes(
  organizationId: string,
  submissionId: string,
): Promise<ApplicantNote[]> {
  const body = await request<{ notes?: ApplicantNote[] }>(
    orgPath(organizationId, `/applicants/${encodeURIComponent(submissionId)}/notes`),
  );
  return body.notes ?? [];
}

export async function addEmployerApplicantNote(
  organizationId: string,
  submissionId: string,
  note: string,
): Promise<ApplicantNote> {
  const body = await request<{ note: ApplicantNote }>(
    orgPath(organizationId, `/applicants/${encodeURIComponent(submissionId)}/notes`),
    { method: 'POST', body: JSON.stringify({ body: note }) },
  );
  return body.note;
}

export async function listEmployerInterviews(
  organizationId: string,
  submissionId: string,
): Promise<EmployerInterview[]> {
  const body = await request<{ interviews?: EmployerInterview[] }>(
    orgPath(organizationId, `/applicants/${encodeURIComponent(submissionId)}/interviews`),
  );
  return body.interviews ?? [];
}

export async function createEmployerInterview(
  organizationId: string,
  submissionId: string,
  input: EmployerInterviewInput,
): Promise<EmployerInterview> {
  const body = await request<{ interview: EmployerInterview }>(
    orgPath(organizationId, `/applicants/${encodeURIComponent(submissionId)}/interviews`),
    { method: 'POST', body: JSON.stringify(input) },
  );
  return body.interview;
}

export async function updateEmployerInterview(
  organizationId: string,
  submissionId: string,
  interviewId: string,
  patch: Partial<EmployerInterviewInput> & { status?: EmployerInterviewStatus },
): Promise<EmployerInterview> {
  const body = await request<{ interview: EmployerInterview }>(
    orgPath(
      organizationId,
      `/applicants/${encodeURIComponent(submissionId)}/interviews/${encodeURIComponent(
        interviewId,
      )}`,
    ),
    { method: 'PATCH', body: JSON.stringify(patch) },
  );
  return body.interview;
}

export async function getEmployerAnalytics(organizationId: string): Promise<EmployerAnalytics> {
  const body = await request<{ analytics: WireAnalytics }>(orgPath(organizationId, '/analytics'));
  const analytics = body.analytics;
  return {
    activeJobs: analytics.activeJobs ?? analytics.openJobs ?? 0,
    totalApplicants: analytics.totalApplicants ?? analytics.totalApplications ?? 0,
    interviews: analytics.interviews ?? analytics.stageCounts?.interview ?? 0,
    offers: analytics.offers ?? analytics.stageCounts?.offer ?? 0,
    hires: analytics.hires ?? analytics.hired ?? analytics.stageCounts?.hired ?? 0,
    stageCounts: analytics.stageCounts ?? {},
    unassigned: typeof analytics.unassigned === 'number' ? analytics.unassigned : null,
    recentApplicants: analytics.recentApplicants ?? [],
  };
}

export async function getEmployerNotificationPreferences(
  organizationId: string,
): Promise<NotificationPreference[]> {
  const body = await request<{ preferences?: NotificationPreference[] }>(
    orgPath(organizationId, '/notification-preferences'),
  );
  return body.preferences ?? [];
}

export async function putEmployerNotificationPreferences(
  organizationId: string,
  preferences: NotificationPreference[],
): Promise<NotificationPreference[]> {
  const body = await request<{ preferences?: NotificationPreference[] }>(
    orgPath(organizationId, '/notification-preferences'),
    { method: 'PUT', body: JSON.stringify({ preferences }) },
  );
  return body.preferences ?? [];
}

export async function listEmployerMessageThreads(
  organizationId: string,
  options: { q?: string; unreadOnly?: boolean; limit?: number; offset?: number } = {},
): Promise<Paginated<EmployerMessageThread> & { unreadTotal: number }> {
  const query = new URLSearchParams();
  if (options.q?.trim()) query.set('q', options.q.trim());
  if (options.unreadOnly) query.set('unreadOnly', 'true');
  if (options.limit !== undefined) query.set('limit', String(options.limit));
  if (options.offset !== undefined) query.set('offset', String(options.offset));
  const suffix = query.size ? `?${query.toString()}` : '';
  const body = await request<{
    threads?: WireMessageThread[];
    total?: number;
    limit?: number;
    offset?: number;
    unreadTotal?: number;
  }>(orgPath(organizationId, `/messages${suffix}`));
  const items = (body.threads ?? []).map(normalizeThread);
  return {
    items,
    ...pagination(body, items.length),
    unreadTotal:
      body.unreadTotal ??
      items.reduce((total, thread) => total + (thread.unreadCount > 0 ? 1 : 0), 0),
  };
}

export async function getEmployerMessageThread(
  organizationId: string,
  threadId: string,
): Promise<EmployerMessageThreadDetail> {
  const body = await request<{
    thread?: WireMessageThread & { messages?: WireMessage[] };
    messages?: WireMessage[];
  }>(orgPath(organizationId, `/messages/${encodeURIComponent(threadId)}`));
  const messages = (body.thread?.messages ?? body.messages ?? []).map(normalizeMessage);
  const lastMessageAt = messages[messages.length - 1]?.sentAt ?? '';
  const thread =
    body.thread ??
    ({
      id: threadId,
      subject: 'Candidate conversation',
      lastMessageAt,
      unreadCount: 0,
    } satisfies WireMessageThread);
  return {
    ...normalizeThread(thread),
    messages,
  };
}

export async function replyToEmployerMessageThread(
  organizationId: string,
  threadId: string,
  bodyText: string,
  idempotencyKey: string,
): Promise<{ message: EmployerMessage; created: boolean }> {
  const body = await request<{ message: WireMessage; created?: boolean }>(
    orgPath(organizationId, `/messages/${encodeURIComponent(threadId)}/reply`),
    {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({ body: bodyText, idempotencyKey }),
    },
  );
  return {
    message: normalizeMessage(body.message),
    created: body.created ?? true,
  };
}
