import { apiServerHttpBase } from '@linearbits/shared/api/config';
import { noteJobsAccessResponse } from '@jobs/platform/api/jobsAccessSignal';
import { isLocalId } from '@jobs/lib/persistence/localId';
import type { ResumeMapping } from '@/platform/api/resumesApi';
import {
  caughtRequestError,
  localIdAbsent,
  responseError,
  resumesFetch,
  type Resume,
  type ResumesApiResult,
  type ResumeVariant,
} from './resumesApiClient';

/**
 * Replaces the résumé with the reviewed reading (`mapping` is the proposal
 * minus any lines the owner removed). The server keeps the résumé's current
 * template and design, re-checks the text against the file, and keeps the
 * previous version in History; 409 (`status`) when the résumé changed since
 * `expectedVersion`, or the reading waiting is not the one reviewed
 * (`proposalCreatedAt`, sent exactly as received).
 */
export async function acceptParseProposal(
  id: string,
  mapping: ResumeMapping,
  expectedVersion: number,
  proposalCreatedAt: string,
): Promise<ResumesApiResult<Resume>> {
  return postParseProposal(id, 'accept', { mapping, expectedVersion, proposalCreatedAt });
}

/**
 * Drops the reviewed reading; the résumé stays exactly as it is. 409 when the
 * reading waiting is not the one reviewed (`proposalCreatedAt`).
 */
export async function dismissParseProposal(
  id: string,
  proposalCreatedAt: string,
): Promise<ResumesApiResult<Resume>> {
  return postParseProposal(id, 'dismiss', { proposalCreatedAt });
}

/** Like `resumesFetch`, but a failure carries its HTTP status (409 means stale). */
async function postParseProposal(
  id: string,
  action: 'accept' | 'dismiss',
  body?: unknown,
): Promise<ResumesApiResult<Resume>> {
  if (isLocalId(id)) return localIdAbsent();
  try {
    const res = await fetch(
      `${apiServerHttpBase()}/api/resumes/${encodeURIComponent(id)}/parse-proposal/${action}`,
      {
        method: 'POST',
        credentials: 'include',
        ...(body === undefined
          ? {}
          : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      },
    );
    const parsed = await res.json().catch(() => ({}));
    const payload = (parsed && typeof parsed === 'object' ? parsed : {}) as Resume & {
      detail?: unknown;
      error?: unknown;
      title?: unknown;
      code?: string;
    };
    if (!res.ok) {
      const msg = [payload.detail, payload.error, payload.title].find(
        (v): v is string => typeof v === 'string' && v.trim() !== '',
      );
      noteJobsAccessResponse(res.status, msg?.trim());
      return {
        ok: false,
        error: responseError(res.status, payload, `Request failed (${res.status})`),
        code: payload.code,
        status: res.status,
      };
    }
    return { ok: true, data: payload };
  } catch (err) {
    return { ok: false, error: caughtRequestError(err) };
  }
}

export async function listResumeVariantsResult(
  id: string,
): Promise<ResumesApiResult<ResumeVariant[]>> {
  if (isLocalId(id)) return { ok: true, data: [] };
  return resumesFetch<ResumeVariant[]>(`/api/resumes/${encodeURIComponent(id)}/variants`);
}

export async function listResumeVariants(id: string): Promise<ResumeVariant[]> {
  const res = await listResumeVariantsResult(id);
  return res.ok ? res.data : [];
}

export async function deleteResumeVariant(resumeId: string, variantId: string): Promise<boolean> {
  if (isLocalId(resumeId) || isLocalId(variantId)) return false;
  const res = await resumesFetch<{ ok: boolean }>(
    `/api/resumes/${encodeURIComponent(resumeId)}/variants/${encodeURIComponent(variantId)}`,
    {
      method: 'DELETE',
    },
  );
  return res.ok && res.data?.ok === true;
}

export type ResumeSnapshotKindApi = 'manual' | 'save' | 'restore' | 'ai' | 'import';

export interface ResumeSnapshotRecord {
  id: string;
  resumeId: string;
  ownerProfileId: string;
  title: string;
  label: string;
  kind: ResumeSnapshotKindApi;
  note: string;
  mapping: ResumeMapping;
  createdAt: string;
}

export async function listResumeSnapshots(
  resumeId: string,
): Promise<ResumesApiResult<ResumeSnapshotRecord[]>> {
  if (isLocalId(resumeId)) return localIdAbsent();
  const res = await resumesFetch<{ snapshots: ResumeSnapshotRecord[] }>(
    `/api/resumes/${encodeURIComponent(resumeId)}/history`,
  );
  if (!res.ok) return res;
  return { ok: true, data: Array.isArray(res.data?.snapshots) ? res.data.snapshots : [] };
}

export async function createResumeSnapshot(
  resumeId: string,
  payload: {
    title: string;
    label: string;
    kind: ResumeSnapshotKindApi;
    note?: string;
    mapping: ResumeMapping;
  },
): Promise<ResumesApiResult<ResumeSnapshotRecord>> {
  if (isLocalId(resumeId)) return localIdAbsent();
  return resumesFetch<ResumeSnapshotRecord>(
    `/api/resumes/${encodeURIComponent(resumeId)}/history`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
  );
}

export async function updateResumeSnapshotMeta(
  resumeId: string,
  snapshotId: string,
  payload: { label: string; kind: ResumeSnapshotKindApi; note?: string },
): Promise<ResumesApiResult<ResumeSnapshotRecord>> {
  if (isLocalId(resumeId) || isLocalId(snapshotId)) return localIdAbsent();
  return resumesFetch<ResumeSnapshotRecord>(
    `/api/resumes/${encodeURIComponent(resumeId)}/history/${encodeURIComponent(snapshotId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
  );
}

export async function deleteResumeSnapshot(resumeId: string, snapshotId: string): Promise<boolean> {
  if (isLocalId(resumeId) || isLocalId(snapshotId)) return false;
  const res = await resumesFetch<null>(
    `/api/resumes/${encodeURIComponent(resumeId)}/history/${encodeURIComponent(snapshotId)}`,
    { method: 'DELETE' },
  );
  return res.ok;
}

export interface PreviewResumeFileResponse {
  title: string;
  originalFilename: string;
  contentType: string;
  mapping: ResumeMapping;
  parseMode: string;
  parseError?: string;
  parseErrorCode?: string;
  /** Lines of the source the reader could not put in any section. */
  unplaced?: string[];
}

export async function previewResumeFile(
  file: File,
  title?: string,
  signal?: AbortSignal,
): Promise<ResumesApiResult<PreviewResumeFileResponse>> {
  const form = new FormData();
  form.append('file', file);
  if (title?.trim()) form.append('title', title.trim());
  return resumesFetch<PreviewResumeFileResponse>('/api/resumes/preview', {
    method: 'POST',
    body: form,
    ...(signal ? { signal } : {}),
  });
}
