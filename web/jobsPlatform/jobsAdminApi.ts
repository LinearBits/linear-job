import {
  platformAuthRequest,
  platformFetchStatus,
  requireDocument,
  type FetchResult,
} from '@linearbits/shared/api/client';
import { apiUrl } from '@linearbits/shared/api/request';
import { fetchJobsKpis, type JobsKpis } from '@/lib/jobsPlatform/kpisApi';
import type { OutboxKind } from './jobsVocabulary';

export { fetchJobsKpis, type JobsKpis };

/** A stored logo as an `<img>` src: API paths resolve against the API origin. */
export function companyLogoSrc(logoUrl: string): string | undefined {
  const raw = logoUrl.trim();
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith('/api/')) return apiUrl(raw);
  return undefined;
}

/**
 * The Jobs operator console's client. Every route here is served by Learn's
 * own API (`../linear-job/backend` via `shared/jobcontract`) and gated on `CanManageJobSources`
 * (Site Config manage) — reads included — so the module opens on that grant.
 */

export type AutoApplyStats = {
  autopilotEnabledProfiles: number;
  kitsReady: number;
  assistedApplications: number;
  creditsGranted: number;
  creditsConsumed: number;
  profilesWithCredits: number;
};

export type OutboxItem = {
  kind: OutboxKind;
  id: string;
  profileId: string;
  toAddress: string;
  subject: string;
  event?: string;
  state: string;
  attempts: number;
  lastError: string;
  nextAttemptAt?: string;
  createdAt: string;
};

export type ExtensionToken = {
  id: string;
  profileId: string;
  email: string;
  name: string;
  tokenPrefix: string;
  lastUsedAt?: string;
  expiresAt: string;
  revokedAt?: string;
  createdAt: string;
};

export type PendingEmployer = {
  organizationId: string;
  name: string;
  claimedDomain: string;
  status: string;
  updatedAt: string;
};

export type Paged<T> = { items: T[]; total: number; limit: number; offset: number };

export type EmailApplyResolution = 'confirmed_sent' | 'confirmed_not_sent';

const INVALID = 'The Jobs API returned an unexpected response.';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function failed<T>(status: number, error: string): FetchResult<T> {
  return { ok: false, status, error };
}

function segment(value: string): string {
  return encodeURIComponent(value);
}

/** Reads `{ [key]: T[], total, limit, offset }` into a `Paged<T>`. */
function readPage<T>(res: FetchResult<unknown>, key: string): FetchResult<Paged<T>> {
  if (!res.ok) return res;
  const body = res.data;
  if (!isRecord(body) || !Array.isArray(body[key]) || typeof body.total !== 'number') {
    return failed(res.status, INVALID);
  }
  return {
    ok: true,
    status: res.status,
    data: {
      items: body[key] as T[],
      total: body.total,
      limit: typeof body.limit === 'number' ? body.limit : (body[key] as T[]).length,
      offset: typeof body.offset === 'number' ? body.offset : 0,
    },
  };
}

function pageQuery(params: Record<string, string | number | boolean | undefined>): string {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === '') continue;
    qs.set(key, String(value));
  }
  const text = qs.toString();
  return text ? `?${text}` : '';
}

async function post<T>(path: string, body?: unknown): Promise<FetchResult<T>> {
  return platformAuthRequest<T>(path, {
    method: 'POST',
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

/** A write the server answers with `{ ok: true }`. */
async function postOk(path: string, body?: unknown): Promise<FetchResult<null>> {
  const res = await post<{ ok?: boolean }>(path, body);
  if (!res.ok) return res;
  return res.data?.ok === true
    ? { ok: true, status: res.status, data: null }
    : failed(res.status, INVALID);
}

/* ---------------------------------- Overview --------------------------------- */

export async function fetchAutoApplyStats(): Promise<FetchResult<AutoApplyStats>> {
  const res = await platformFetchStatus<AutoApplyStats>('/api/jobs/admin/autoapply-stats');
  return requireDocument(
    res,
    ['assistedApplications', 'creditsGranted', 'creditsConsumed'],
    INVALID,
  );
}

/* ----------------------------------- Outbox ---------------------------------- */

export async function listOutbox(params: {
  kind: OutboxKind;
  state?: string;
  limit: number;
  offset: number;
}): Promise<FetchResult<Paged<OutboxItem>>> {
  const res = await platformFetchStatus<unknown>(
    `/api/jobs/admin/outbox${pageQuery({
      kind: params.kind,
      ...(params.state ? { state: params.state } : {}),
      limit: params.limit,
      offset: params.offset,
    })}`,
  );
  return readPage<OutboxItem>(res, 'items');
}

/** A fresh attempt budget, due now. Email applications are resolved instead. */
export function retryOutboxItem(kind: Exclude<OutboxKind, 'email_apply'>, id: string) {
  return postOk(`/api/jobs/admin/outbox/${segment(kind)}/${segment(id)}/retry`);
}

export type EmailApplyResolutionResult = {
  operationId: string;
  applicationId: string;
  resolution: EmailApplyResolution;
  applicationState: string;
  creditsBalance: number;
  alreadyResolved: boolean;
};

export async function resolveEmailApply(
  operationId: string,
  input: { resolution: EmailApplyResolution; providerId: string; note: string },
): Promise<FetchResult<EmailApplyResolutionResult>> {
  const res = await post<EmailApplyResolutionResult>(
    `/api/jobs/email-apply-operations/${segment(operationId)}/resolve`,
    {
      resolution: input.resolution,
      note: input.note.trim(),
      ...(input.providerId.trim() ? { providerId: input.providerId.trim() } : {}),
    },
  );
  return requireDocument(res, ['resolution', 'applicationState'], INVALID);
}

/* ------------------------------ Employers & tokens ---------------------------- */

export async function listPendingEmployers(): Promise<FetchResult<PendingEmployer[]>> {
  const res = await platformFetchStatus<{ organizations?: PendingEmployer[] | null }>(
    '/api/jobs/admin/employer-verifications',
  );
  if (!res.ok) return res;
  if (!isRecord(res.data)) return failed(res.status, INVALID);
  return { ok: true, status: res.status, data: res.data.organizations ?? [] };
}

/** Approves (`manual_verified`) or rejects a manual domain-verification request. */
export async function decideEmployerVerification(organizationId: string, approved: boolean) {
  const res = await post<{ status?: string }>(
    `/api/employer/organizations/${segment(organizationId)}/manual-verification/approve`,
    { approved },
  );
  return requireDocument(res, ['status'], INVALID);
}

export async function listExtensionTokens(params: {
  profileId: string;
  q?: string;
  active: boolean;
  limit: number;
  offset: number;
}): Promise<FetchResult<Paged<ExtensionToken>>> {
  const q = params.q?.trim();
  const res = await platformFetchStatus<unknown>(
    `/api/jobs/admin/extension-tokens${pageQuery({
      profileId: params.profileId.trim(),
      ...(q ? { q } : {}),
      active: params.active ? undefined : 'false',
      limit: params.limit,
      offset: params.offset,
    })}`,
  );
  return readPage<ExtensionToken>(res, 'tokens');
}

export function revokeExtensionToken(id: string) {
  return platformAuthRequest<null>(`/api/jobs/admin/extension-tokens/${segment(id)}`, {
    method: 'DELETE',
  });
}
