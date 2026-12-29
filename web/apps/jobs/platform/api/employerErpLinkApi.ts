import { apiRequest, type ApiResult } from './platformClient';

/** An employer organization's link to one Linear ERP company. */
export interface EmployerErpLink {
  readonly organizationId: string;
  readonly tenantId: string;
  readonly tenantName: string;
  readonly companyId: string;
  readonly companyName: string;
  readonly lastSyncedAt: string;
  readonly createdAt: string;
}

/** An ERP company the caller administers, offered as a link target. */
interface ErpCompanyChoice {
  readonly tenantId: string;
  readonly tenantName: string;
  readonly companyId: string;
  readonly companyName: string;
  readonly role: string;
  /** The workspace runs Applicant Tracking, so it can take mirrored applicants. */
  readonly recruitmentEnabled: boolean;
}

export interface EmployerErpLinkState {
  /** False where the ERP is not served or is off: the card is not shown. */
  readonly available: boolean;
  readonly link: EmployerErpLink | null;
  /** Org owner or admin: may link, change and unlink. */
  readonly canManage: boolean;
  readonly emailVerified: boolean;
  readonly companies: readonly ErpCompanyChoice[];
  readonly openFailures?: number;
}

export interface ErpSyncFailure {
  readonly entityType: string;
  readonly entityId: string;
  readonly attempts: number;
  readonly lastError: string;
  readonly lastFailedAt: string;
  readonly nextRetryAt: string;
}

export interface ErpSyncReport {
  readonly postings: number;
  readonly applications: number;
  readonly hired: number;
  readonly failed: number;
  readonly skippedClosedHires?: number;
  readonly lastErrorSummary?: string;
  readonly morePending?: boolean;
}

type Row = Record<string, unknown>;

function record(value: unknown): Row | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Row) : null;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

function parseLink(value: unknown): EmployerErpLink | null {
  const link = record(value);
  if (!link || !text(link['tenantId']) || !text(link['companyId'])) return null;
  return {
    organizationId: text(link['organizationId']),
    tenantId: text(link['tenantId']),
    tenantName: text(link['tenantName']),
    companyId: text(link['companyId']),
    companyName: text(link['companyName']),
    lastSyncedAt: text(link['lastSyncedAt']),
    createdAt: text(link['createdAt']),
  };
}

function parseChoices(value: unknown): ErpCompanyChoice[] {
  if (!Array.isArray(value)) return [];
  return value
    .map(record)
    .filter((c): c is Row => c !== null)
    .map((c) => ({
      tenantId: text(c['tenantId']),
      tenantName: text(c['tenantName']) || text(c['tenantId']),
      companyId: text(c['companyId']),
      companyName: text(c['companyName']) || text(c['companyId']),
      role: text(c['role']),
      recruitmentEnabled: c['recruitmentEnabled'] === true,
    }))
    .filter((c) => c.tenantId && c.companyId);
}

function linkPath(organizationId: string, suffix = ''): string {
  return `/api/jobs/employer/${encodeURIComponent(organizationId)}/erp-link${suffix}`;
}

export async function getEmployerErpLink(
  organizationId: string,
): Promise<ApiResult<EmployerErpLinkState>> {
  const res = await apiRequest<unknown>(linkPath(organizationId));
  if (!res.ok) return res;
  const body = record(res.data);
  return {
    ok: true,
    data: {
      available: body?.['available'] === true,
      link: parseLink(body?.['link']),
      canManage: body?.['canManage'] === true,
      emailVerified: body?.['emailVerified'] === true,
      companies: parseChoices(body?.['companies']),
      ...(typeof body?.['openFailures'] === 'number' ? { openFailures: body['openFailures'] } : {}),
    },
  };
}

export async function putEmployerErpLink(
  organizationId: string,
  target: { tenantId: string; companyId: string },
): Promise<ApiResult<EmployerErpLink>> {
  const res = await apiRequest<unknown>(linkPath(organizationId), {
    method: 'PUT',
    body: JSON.stringify(target),
  });
  if (!res.ok) return res;
  const link = parseLink(record(res.data)?.['link']);
  return link
    ? { ok: true, data: link }
    : { ok: false, status: 502, error: 'The link came back unreadable.' };
}

export async function deleteEmployerErpLink(organizationId: string): Promise<ApiResult<boolean>> {
  const res = await apiRequest<unknown>(linkPath(organizationId), { method: 'DELETE' });
  if (!res.ok) return res;
  return { ok: true, data: record(res.data)?.['removed'] === true };
}

export async function listEmployerErpSyncFailures(
  organizationId: string,
): Promise<ApiResult<ErpSyncFailure[]>> {
  const res = await apiRequest<unknown>(linkPath(organizationId, '/failures'));
  if (!res.ok) return res;
  const rows = record(res.data)?.['failures'];
  if (!Array.isArray(rows)) return { ok: true, data: [] };
  return {
    ok: true,
    data: rows
      .map(record)
      .filter((r): r is Row => r !== null)
      .map((r) => ({
        entityType: text(r['entityType']),
        entityId: text(r['entityId']),
        attempts: count(r['attempts']),
        lastError: text(r['lastError']),
        lastFailedAt: text(r['lastFailedAt']),
        nextRetryAt: text(r['nextRetryAt']),
      })),
  };
}

export async function retryEmployerErpSyncFailures(
  organizationId: string,
): Promise<ApiResult<ErpSyncReport>> {
  const res = await apiRequest<unknown>(linkPath(organizationId, '/failures/retry'), {
    method: 'POST',
  });
  if (!res.ok) return res;
  const report = record(record(res.data)?.['report']);
  return {
    ok: true,
    data: {
      postings: count(report?.['postings']),
      applications: count(report?.['applications']),
      hired: count(report?.['hired']),
      failed: count(report?.['failed']),
    },
  };
}

export async function syncEmployerErpLink(
  organizationId: string,
): Promise<ApiResult<ErpSyncReport>> {
  const res = await apiRequest<unknown>(linkPath(organizationId, '/sync'), { method: 'POST' });
  if (!res.ok) return res;
  const report = record(record(res.data)?.['report']);
  const skippedClosedHires = count(report?.['skippedClosedHires']);
  const lastErrorSummary = text(report?.['lastErrorSummary']);
  const morePending = report?.['morePending'] === true;
  return {
    ok: true,
    data: {
      postings: count(report?.['postings']),
      applications: count(report?.['applications']),
      hired: count(report?.['hired']),
      failed: count(report?.['failed']),
      ...(skippedClosedHires > 0 ? { skippedClosedHires } : {}),
      ...(lastErrorSummary ? { lastErrorSummary } : {}),
      ...(morePending ? { morePending: true } : {}),
    },
  };
}
