import { apiServerHttpBase } from '@linearbits/shared/api/config';
import { noteJobsAccessResponse } from '@jobs/platform/api/jobsAccessSignal';
import type { PlatformResult } from '@/platform/api/platformClient';
import type {
  Resume as ResumeRecord,
  ResumeMapping,
  ResumeParseDiagnostics as ResumeParseDiagnosticsRecord,
  ResumeSummary as ResumeSummaryRecord,
} from '@/platform/api/resumesApi';

/**
 * A parsed value that was not found word-for-word in the uploaded file. `path`
 * is dot-separated into the mapping (`experience.1.bullets.2`, `skills.3`,
 * `contact.name`); see `removeProposalPaths`.
 */
export interface ResumeUngroundedLine {
  path: string;
  text: string;
}

/** Parser provenance, plus the lines the exact-text check could not find in the file. */
export type ResumeParseDiagnostics = Omit<ResumeParseDiagnosticsRecord, 'diagnostics'> & {
  diagnostics: ResumeParseDiagnosticsRecord['diagnostics'] & {
    ungrounded?: ResumeUngroundedLine[] | undefined;
  };
};

/**
 * A finished background read of the uploaded file, waiting for the owner to
 * review it. It never replaces the résumé on its own: the owner accepts it
 * (`acceptParseProposal`) or keeps their version (`dismissParseProposal`).
 */
export interface ResumeParseProposal {
  mapping: ResumeMapping;
  /** `basic`: no reader worked on a retry, and a fresh basic draft differs from the résumé. */
  parseMode: 'ai' | 'python' | 'basic';
  diagnostics: ResumeParseDiagnostics;
  /** Why the read wants a closer look (low confidence, a truncated file, a basic draft…). */
  reviewReason?: string | undefined;
  /** The `mappingVersion` the read started from. */
  basedOnVersion: number;
  createdAt: string;
}

export type Resume = Omit<ResumeRecord, 'parseDiagnostics'> & {
  parseDiagnostics?: ResumeParseDiagnostics | undefined;
  /** Owner-only; absent or null when no reading waits for review. */
  parseProposal?: ResumeParseProposal | null | undefined;
};

export type ResumeSummary = ResumeSummaryRecord & {
  /** A finished reading of the file waits for review. */
  hasParseProposal?: boolean | undefined;
};

export interface ResumeDirectoryEntry {
  id: string;
  title: string;
  originalFilename: string;
  updatedAt: string;
  /** The entry is the viewer's own résumé. */
  isMine: boolean;
  ownerDisplayName: string;
  ownerAvatarSeed: string;
}

export interface ResumeVariant {
  id: string;
  resumeId: string;
  ownerProfileId: string;
  label: string;
  focus: string;
  targetRole: string;
  mode: 'rules' | 'ai';
  mapping: ResumeMapping;
  jobId?: string;
  jobTitle?: string;
  jobCompany?: string;
  baseMappingVersion?: number;
  baseContentHash?: string;
  templateId?: string;
  inheritsTemplate?: boolean;
  baseChanged?: boolean;
  provider?: string;
  model?: string;
  sourceCacheKey?: string;
  createdAt: string;
}

/**
 * Discriminated result for read endpoints so callers can tell "empty" from "failed".
 *
 * `code` is the server's stable machine-readable error identifier. It is
 * optional so every existing `res.error` consumer keeps compiling, but intake
 * surfaces must branch on it rather than on the message text — see
 * `extractionErrorCopy`.
 */
export type ResumesApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; code?: string | undefined; status?: number | undefined };

/** A request that never reached the server, or gave up waiting: said plainly. */
export const RESUME_NETWORK_ERROR =
  'Could not reach the server — check your connection and try again.';
export const RESUME_TIMEOUT_ERROR = 'This is taking longer than it should — please try again.';
const RESUME_SERVER_ERROR = 'Something went wrong on our side — please try again.';

/** Stable not-found result for guest `local-…` ids — never hit the cloud API. */
export function localIdAbsent<T>(): ResumesApiResult<T> {
  return { ok: false, error: 'not found' };
}

export function caughtRequestError(err: unknown): string {
  const name = err instanceof Error || err instanceof DOMException ? err.name : '';
  return name === 'TimeoutError' ? RESUME_TIMEOUT_ERROR : RESUME_NETWORK_ERROR;
}

/**
 * What to tell the user about a failed response. A 500 without a stable code
 * is an internal note ("query failed", "snapshot failed") and gets plain words,
 * as does any 5xx with no message at all (a proxy's error page). Every other
 * message passes through: the 503s are written for people and callers act on
 * them ("AI is not configured…" opens the connect-AI dialog; "busy" says retry).
 */
export function responseError(
  status: number,
  body: { detail?: unknown; error?: unknown; title?: unknown; code?: string } | null | undefined,
  fallback: string,
): string {
  const rec = body && typeof body === 'object' ? body : {};
  const raw = [rec.detail, rec.error, rec.title].find(
    (v): v is string => typeof v === 'string' && v.trim() !== '',
  );
  const message = raw ? raw.trim() : '';
  if (status >= 500 && !message) return RESUME_SERVER_ERROR;
  if (status === 502 || status === 504) return RESUME_SERVER_ERROR;
  if (status === 500 && (typeof rec.code !== 'string' || !rec.code || rec.code === 'internal_error')) {
    return RESUME_SERVER_ERROR;
  }
  return message || fallback;
}

export async function resumesFetch<T>(
  path: string,
  init: RequestInit = {},
): Promise<ResumesApiResult<T>> {
  const headers = new Headers(init.headers);
  try {
    const res = await fetch(`${apiServerHttpBase()}${path}`, {
      ...init,
      headers,
      credentials: 'include',
    });
    const parsed = await res.json().catch(() => ({}));
    const body = (parsed && typeof parsed === 'object' ? parsed : {}) as T & {
      detail?: unknown;
      error?: unknown;
      title?: unknown;
      code?: string;
    };
    if (!res.ok) {
      const msg = [body.detail, body.error, body.title].find(
        (v): v is string => typeof v === 'string' && v.trim() !== '',
      );
      noteJobsAccessResponse(res.status, msg?.trim());
      return {
        ok: false,
        error: responseError(res.status, body, `Request failed (${res.status})`),
        code: body.code,
        status: res.status,
      };
    }
    if (res.status === 204) return { ok: true, data: null as T };
    return { ok: true, data: body as T };
  } catch (err) {
    return { ok: false, error: caughtRequestError(err) };
  }
}

/** The shared seam's read, with the Jobs admin-preview refusal noted. */
export function fromRecordRead<T>(res: PlatformResult<T>, empty: T | null): ResumesApiResult<T> {
  if (!res.ok) {
    noteJobsAccessResponse(res.status, res.error);
    return { ok: false, error: res.error || `Request failed (${res.status})` };
  }
  const data = res.data ?? empty;
  return data === null ? { ok: false, error: 'not found' } : { ok: true, data };
}
