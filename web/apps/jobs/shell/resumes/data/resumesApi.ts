import { escapeRegExp } from '@linearbits/shared/escapeRegExp';
import { apiServerHttpBase } from '@linearbits/shared/api/config';
import { noteJobsAccessResponse } from '@jobs/platform/api/jobsAccessSignal';
import { triggerDownload } from '@jobs/shell/hub/resume-lab/applicantKitExport';
import { isLocalId } from '@jobs/lib/persistence/localId';
import type { PlatformResult } from '@/platform/api/platformClient';
import {
  getResumeRecord,
  listResumeRecords,
  type Resume as ResumeRecord,
  type ResumeParseDiagnostics as ResumeParseDiagnosticsRecord,
  type ResumeFontFamily,
  type ResumeHeadingStyle,
  type ResumeLineHeight,
  type ResumeMapping,
  type ResumePageMargin,
  type ResumeSectionId,
  type ResumeSectionSpacing,
  type ResumeSkillLayout,
  type ResumeSourceStyle,
  type ResumePresentation,
  type ResumeSummary as ResumeSummaryRecord,
} from '@/platform/api/resumesApi';
import { FALLBACK_RESUME_FORMAT_CATALOG, type ResumeFormatCatalog } from './resumeFormats';
import { PLACEHOLDER_SOURCE_FILENAME } from './placeholderSource';

/** Stable not-found result for guest `local-…` ids — never hit the cloud API. */
function localIdAbsent<T>(): ResumesApiResult<T> {
  return { ok: false, error: 'not found' };
}

export type { ResumeFormatCatalog } from './resumeFormats';

// The record itself is shared with Learn through the platform seam; this
// module is the Jobs client that writes, parses, tailors and exports it.
export {
  certLabel,
  certList,
  RESUME_SECTION_IDS,
  type ResumeBullet,
  type ResumeCertification,
  type ResumeCertificationEntry,
  type ResumeEducation,
  type ResumeExperience,
  type ResumeFontFamily,
  type ResumeHeadingStyle,
  type ResumeLineHeight,
  type ResumeMapping,
  type ResumePageMargin,
  type ResumePresentation,
  type ResumeProject,
  type ResumeSectionId,
  type ResumeSectionSpacing,
  type ResumeSkill,
  type ResumeSkillLayout,
  type ResumeSourceStyle,
  type ResumeTextAlignment,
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
  createdAt: string;
}

export interface CustomizeResult {
  hostedDrafts?: HostedDraftAllowance;
  resumeId: string;
  focus: string;
  targetRole: string;
  mode: 'rules' | 'ai';
  mapping: ResumeMapping;
  variant?: ResumeVariant;
  tokenSavings?: TokenSavingsStats | undefined;
  cached?: boolean | undefined;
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

function caughtRequestError(err: unknown): string {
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
function responseError(status: number, body: { error?: string; code?: string }, fallback: string) {
  const message = typeof body.error === 'string' ? body.error.trim() : '';
  if (status >= 500 && !message) return RESUME_SERVER_ERROR;
  if (status === 500 && !body.code) return RESUME_SERVER_ERROR;
  return message || fallback;
}

async function resumesFetch<T>(path: string, init: RequestInit = {}): Promise<ResumesApiResult<T>> {
  const headers = new Headers(init.headers);
  try {
    const res = await fetch(`${apiServerHttpBase()}${path}`, {
      ...init,
      headers,
      credentials: 'include',
    });
    const body = (await res.json().catch(() => ({}))) as T & { error?: string; code?: string };
    if (!res.ok) {
      noteJobsAccessResponse(res.status, body.error);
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

/**
 * The accepted intake formats and size ceiling, as the server currently sees
 * them. Falls back to the narrow built-in catalog so an unreachable API degrades
 * to "fewer formats" rather than "no uploads".
 */
async function listResumeFormatsResult(): Promise<ResumesApiResult<ResumeFormatCatalog>> {
  return resumesFetch<ResumeFormatCatalog>('/api/resumes/formats');
}

export async function listResumeFormats(): Promise<ResumeFormatCatalog> {
  const res = await listResumeFormatsResult();
  if (!res.ok || !isResumeFormatCatalog(res.data)) return FALLBACK_RESUME_FORMAT_CATALOG;
  return res.data;
}

/**
 * The catalog drives the file input's `accept` and the client-side size gate, so
 * a malformed payload would either block every upload or wave through files the
 * server rejects. Validate it rather than trusting the shape.
 */
function isResumeFormatCatalog(value: unknown): value is ResumeFormatCatalog {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as ResumeFormatCatalog;
  if (typeof candidate.maxUploadBytes !== 'number' || candidate.maxUploadBytes <= 0) return false;
  if (!Array.isArray(candidate.formats) || candidate.formats.length === 0) return false;
  return candidate.formats.every(
    (format) =>
      !!format &&
      typeof format.id === 'string' &&
      typeof format.label === 'string' &&
      Array.isArray(format.extensions) &&
      format.extensions.every((entry) => typeof entry === 'string') &&
      Array.isArray(format.mimeTypes) &&
      typeof format.maxBytes === 'number',
  );
}

// The `*Result` variants surface load failures so a UI can distinguish "empty"
// from "errored". The plain variants (which swallow errors to `[]`/`null`) are
// kept for existing callers outside this module that only need best-effort data.
/** The shared seam's read, with the Jobs admin-preview refusal noted. */
function fromRecordRead<T>(res: PlatformResult<T>, empty: T | null): ResumesApiResult<T> {
  if (!res.ok) {
    noteJobsAccessResponse(res.status, res.error);
    return { ok: false, error: res.error || `Request failed (${res.status})` };
  }
  const data = res.data ?? empty;
  return data === null ? { ok: false, error: 'not found' } : { ok: true, data };
}

export async function listResumesResult(): Promise<ResumesApiResult<ResumeSummary[]>> {
  return fromRecordRead(await listResumeRecords(), []);
}

export async function listResumeDirectoryResult(): Promise<
  ResumesApiResult<ResumeDirectoryEntry[]>
> {
  return resumesFetch<ResumeDirectoryEntry[]>('/api/resumes/directory');
}

export async function getResumeResult(
  id: string,
  signal?: AbortSignal,
): Promise<ResumesApiResult<Resume>> {
  if (isLocalId(id)) return localIdAbsent();
  return fromRecordRead(await getResumeRecord(id, signal), null);
}

export async function getResume(id: string): Promise<Resume | null> {
  const res = await getResumeResult(id);
  return res.ok ? res.data : null;
}

export async function processResume(
  id: string,
): Promise<{ ok: true; resume: Resume } | { ok: false; error: string }> {
  if (isLocalId(id)) return { ok: false, error: 'not found' };
  const res = await resumesFetch<Resume>(`/api/resumes/${encodeURIComponent(id)}/process`, {
    method: 'POST',
  });
  return res.ok ? { ok: true, resume: res.data } : res;
}

export async function uploadResume(
  file: File,
  opts?: { title?: string; isPublic?: boolean },
): Promise<{ ok: true; resume: Resume } | { ok: false; error: string; code?: string | undefined }> {
  const form = new FormData();
  form.append('file', file);
  if (opts?.title) form.append('title', opts.title);
  if (opts?.isPublic === false) form.append('isPublic', 'false');

  try {
    const res = await fetch(`${apiServerHttpBase()}/api/resumes`, {
      method: 'POST',
      body: form,
      credentials: 'include',
    });
    const body = (await res.json().catch(() => ({}))) as Resume & {
      error?: string;
      code?: string;
    };
    if (!res.ok) {
      // `code` distinguishes a problem with the file (encrypted, spoofed, no
      // text) from a transient reader outage, so the caller can say which.
      return {
        ok: false,
        error: responseError(res.status, body, `Upload failed (${res.status})`),
        code: body.code,
      };
    }
    return { ok: true, resume: body };
  } catch (err) {
    return { ok: false, error: caughtRequestError(err) };
  }
}

export interface ResumePreview {
  title: string;
  originalFilename: string;
  contentType: string;
  mapping: ResumeMapping;
  parseMode: 'basic';
  parseError?: string;
  /** Machine-readable failure family for `extractionErrorCopy`. */
  parseErrorCode?: string;
  /** The file's measured design (PDF/DOCX); a new draft adopts it, an update keeps its own. */
  sourceLayout?: ResumeSourceLayout | null;
}

/** Stateless extract + basic mapping for guest local drafts (anonymous session OK). */
export async function previewResumeMapping(
  file: File,
  opts?: { title?: string },
): Promise<{ ok: true; preview: ResumePreview } | { ok: false; error: string }> {
  const form = new FormData();
  form.append('file', file);
  if (opts?.title) form.append('title', opts.title);

  try {
    const res = await fetch(`${apiServerHttpBase()}/api/resumes/preview`, {
      method: 'POST',
      body: form,
      credentials: 'include',
    });
    const body = (await res.json().catch(() => ({}))) as ResumePreview & { error?: string };
    if (!res.ok) {
      return {
        ok: false,
        error: responseError(res.status, body, `Preview failed (${res.status})`),
      };
    }
    return { ok: true, preview: body };
  } catch (err) {
    return { ok: false, error: caughtRequestError(err) };
  }
}

export type ResumeSaveResult = { ok: true; resume: Resume } | { ok: false; conflict: boolean };

/** With `expectedVersion` (the `mappingVersion` last read) a save from a stale copy is a `conflict`. */
export async function saveResumeEdits(
  id: string,
  patch: { title?: string; mapping?: ResumeMapping; isPublic?: boolean },
  expectedVersion?: number,
): Promise<ResumeSaveResult> {
  if (isLocalId(id)) return { ok: false, conflict: false };
  const res = await resumesFetch<Resume>(`/api/resumes/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(expectedVersion === undefined ? patch : { ...patch, expectedVersion }),
  });
  if (res.ok) return res.data ? { ok: true, resume: res.data } : { ok: false, conflict: false };
  return { ok: false, conflict: res.status === 409 };
}

export async function updateResume(
  id: string,
  patch: Parameters<typeof saveResumeEdits>[1],
): Promise<Resume | null> {
  const res = await saveResumeEdits(id, patch);
  return res.ok ? res.resume : null;
}

/**
 * Deleting moves a résumé to Recently deleted: it leaves every list at once but
 * keeps its file, edits and history, so `restoreResume` can bring it back
 * until the server purges it (`DELETED_RESUME_RETENTION_DAYS`).
 */
export async function deleteResume(id: string): Promise<boolean> {
  if (isLocalId(id)) return false;
  const res = await resumesFetch<{ ok: boolean }>(`/api/resumes/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  return res.ok && res.data?.ok === true;
}

/** How long a deleted résumé can be restored; the server sends its own figure too. */
export const DELETED_RESUME_RETENTION_DAYS = 30;

export interface DeletedResumeSummary {
  id: string;
  title: string;
  originalFilename: string;
  deletedAt: string;
  restorableUntil: string;
  updatedAt: string;
}

export interface DeletedResumeList {
  resumes: DeletedResumeSummary[];
  retentionDays: number;
}

export async function listDeletedResumesResult(): Promise<ResumesApiResult<DeletedResumeList>> {
  const res = await resumesFetch<Partial<DeletedResumeList>>('/api/resumes/deleted');
  if (!res.ok) return res;
  return {
    ok: true,
    data: {
      resumes: Array.isArray(res.data?.resumes) ? res.data.resumes : [],
      retentionDays:
        typeof res.data?.retentionDays === 'number'
          ? res.data.retentionDays
          : DELETED_RESUME_RETENTION_DAYS,
    },
  };
}

/**
 * Brings a deleted résumé back with its history. Fails with code
 * `resume_limit_reached` when four résumés already fill the library, and a 404
 * once the restore window has closed.
 */
export async function restoreResume(id: string): Promise<ResumesApiResult<Resume>> {
  if (isLocalId(id)) return localIdAbsent();
  return resumesFetch<Resume>(`/api/resumes/${encodeURIComponent(id)}/restore`, {
    method: 'POST',
  });
}

export async function customizeResume(
  id: string,
  body: {
    focus: string;
    targetRole?: string;
    mode?: 'rules' | 'ai';
    save?: boolean;
    label?: string;
    jobId?: string;
    jobTitle?: string;
    jobCompany?: string;
    /** The posting to tailor toward (AI mode retrieves chunks against it). */
    jobDescription?: string;
    /** Exact edited draft to persist when saving a variant. */
    mapping?: ResumeMapping;
    fresh?: boolean;
    hosted?: boolean;
  },
): Promise<{ ok: true; result: CustomizeResult } | { ok: false; error: string }> {
  if (isLocalId(id)) return { ok: false, error: 'not found' };
  const res = await resumesFetch<CustomizeResult>(`/api/resumes/${id}/customize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) return { ok: false, error: res.error };
  return { ok: true, result: res.data };
}

/**
 * Creates a new owned résumé holding exactly `mapping`. The backend only
 * accepts multipart uploads, so this seeds a minimal text upload to mint an
 * owned record, then overwrites it with the mapping so no structure
 * (tags/weights/bullets) is lost.
 */
export async function createResumeFromMapping(source: {
  title: string;
  mapping: ResumeMapping;
}): Promise<{ ok: true; resume: Resume } | { ok: false; error: string }> {
  const seedText = source.mapping.summary?.trim() || source.title || 'Résumé';
  const placeholder = new File([seedText], PLACEHOLDER_SOURCE_FILENAME, { type: 'text/plain' });
  const uploaded = await uploadResume(placeholder, { title: source.title, isPublic: false });
  if (!uploaded.ok) return uploaded;
  const updated = await updateResume(uploaded.resume.id, {
    title: source.title,
    mapping: source.mapping,
    isPublic: false,
  });
  // If the mapping overwrite fails the owned record still exists (with the seed
  // mapping), so return it rather than orphaning it. Never advertise the seed
  // upload's parse provenance — nothing was parsed.
  const resume = updated ?? uploaded.resume;
  const {
    parseMode: _parseMode,
    parseStatus: _parseStatus,
    parseError: _parseError,
    parseDiagnostics: _parseDiagnostics,
    ...rest
  } = resume;
  return { ok: true, resume: rest };
}

/**
 * Deterministic ATS/keyword match of a résumé mapping against a pasted job
 * description. Mirrors the hub's job-vs-résumé scorer but is driven by free text,
 * so it works for guest (`local-…`) résumés too. Never spends an AI credit.
 */
interface SemanticBulletMatch {
  skill: string;
  section: string;
  bulletText: string;
  similarity: number;
}

export interface AtsScoreResult {
  score: number;
  skillScore: number;
  roleScore: number;
  matchedSkills: string[];
  matchedRoleTerms: string[];
  missingSkills: string[];
  resumeOnlySkills: string[];
  verdict: string;
  summary: string;
  confidence: 'low' | 'medium' | 'high' | string;
  requirementCount: number;
  recommendations: string[];
  whyItFits?: string;
  semanticallyCovered?: string[];
  /** Vector-matched evidence mapping JD skills/requirements to specific CV bullets. */
  semanticMatches?: SemanticBulletMatch[];
  /** Why a requested semantic pass did not run (`sign_in_required`, `entitlement_required`, …). */
  semanticSkipped?: string;
}

export async function scoreResumeAgainstJob(body: {
  mapping: ResumeMapping;
  jobDescription: string;
  jobTitle?: string;
  semantic?: boolean;
}): Promise<{ ok: true; result: AtsScoreResult } | { ok: false; error: string }> {
  const res = await resumesFetch<AtsScoreResult>('/api/jobs/ats-score', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) return { ok: false, error: res.error };
  return { ok: true, result: res.data };
}

/**
 * Downloads a stored résumé from the server as real, selectable text — a .docx or
 * a text PDF (unlike the client's raster PDF, which is an image). Fetches with
 * credentials so the session cookie is sent cross-origin, then triggers a browser
 * download from the blob. Guest (`local-…`) résumés have no server record.
 */
export async function downloadResumeExport(
  id: string,
  format: 'docx' | 'pdf',
  filename: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (isLocalId(id)) return { ok: false, error: 'not found' };
  return downloadExport(`/api/resumes/${id}/export`, format, filename);
}

/** The immutable uploaded file's bytes (owner-only, never cached by the browser). */
export async function fetchResumeSource(
  id: string,
  signal?: AbortSignal,
): Promise<ResumesApiResult<Blob>> {
  if (isLocalId(id)) return localIdAbsent();
  try {
    const res = await fetch(`${apiServerHttpBase()}/api/resumes/${encodeURIComponent(id)}/source`, {
      credentials: 'include',
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      noteJobsAccessResponse(res.status, body.error);
      return {
        ok: false,
        error: responseError(res.status, body, `Download failed (${res.status})`),
        status: res.status,
      };
    }
    return { ok: true, data: await res.blob() };
  } catch (err) {
    return { ok: false, error: caughtRequestError(err) };
  }
}

/** Downloads the immutable source file. Unlike public rendered exports, this is
 * always owner-only and preserves the originally uploaded bytes. */
export async function downloadResumeSource(
  id: string,
  filename: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (isLocalId(id)) return { ok: false, error: 'not found' };
  const source = await fetchResumeSource(id);
  if (!source.ok) return { ok: false, error: source.error };
  try {
    triggerDownload(source.data, filename || 'resume-source');
    return { ok: true };
  } catch {
    return { ok: false, error: 'Could not save the file.' };
  }
}

/** What one line of the uploaded page does on it. */
export type SourceLineRole =
  'name' | 'headline' | 'contact' | 'heading' | 'entry' | 'date' | 'bullet' | 'body';

/** A line of the uploaded file as drawn: points, origin top-left (flow pages have no geometry). */
export interface SourceLine {
  text: string;
  x: number;
  y: number;
  w: number;
  size: number;
  font: string;
  family: ResumeFontFamily | string;
  bold?: boolean;
  italic?: boolean;
  color?: string;
  align?: 'left' | 'center' | 'right';
  role: SourceLineRole | string;
  /** `header`, a section id, or `other`. */
  section?: string;
}

interface SourceRule {
  x: number;
  y: number;
  w: number;
  thickness: number;
  color?: string;
}

export interface SourceLayoutPage {
  width: number;
  height: number;
  /** DOCX: lines run in reading order without coordinates. */
  flow?: boolean;
  lines: SourceLine[];
  rules?: SourceRule[];
}

interface SourceFontUse {
  name: string;
  family: string;
  /** Share of the page's characters, 0..1. */
  share: number;
  roles: string[];
  sizes: number[];
}

interface SourceColorUse {
  hex: string;
  share: number;
  roles: string[];
}

interface SourceSection {
  /** The heading as written in the file. */
  title: string;
  /** The studio section it became, or empty when it has no home. */
  id: string;
  page: number;
  line: number;
  lines: number;
}

/** The design read off an uploaded résumé, and the presentation that reproduces it. */
export interface ResumeSourceLayout {
  format: 'pdf' | 'docx' | string;
  pageCount: number;
  pages: SourceLayoutPage[];
  fonts: SourceFontUse[];
  colors: SourceColorUse[];
  sections: SourceSection[];
  style: ResumeSourceStyle;
  presentation?: ResumePresentation | null;
  templateId: string;
  notes: string[];
  truncated?: boolean;
}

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
    const payload = (await res.json().catch(() => ({}))) as Resume & {
      error?: string;
      code?: string;
    };
    if (!res.ok) {
      noteJobsAccessResponse(res.status, payload.error);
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

/** Reads the stored original's layout. Owner-only; 404 when there is no PDF/DOCX original. */
export async function getResumeSourceLayout(
  id: string,
): Promise<ResumesApiResult<ResumeSourceLayout>> {
  if (isLocalId(id)) {
    const kept = guestSourceLayout(id);
    return kept ? { ok: true, data: kept } : localIdAbsent();
  }
  return resumesFetch<ResumeSourceLayout>(`/api/resumes/${encodeURIComponent(id)}/source/layout`);
}

// A guest draft lives on this device and its file is never stored, so the
// reading of that file arrives once, with the upload preview; it is kept for
// the File panel for the rest of the visit.
const guestLayouts = new Map<string, ResumeSourceLayout>();
const guestLayoutKey = (id: string) => `jobs.resume-source-layout.${id}`;

export function rememberGuestSourceLayout(id: string, layout: ResumeSourceLayout): void {
  guestLayouts.set(id, layout);
  try {
    sessionStorage.setItem(guestLayoutKey(id), JSON.stringify(layout));
  } catch {
    // Storage full or blocked: this page still has it in memory.
  }
}

function guestSourceLayout(id: string): ResumeSourceLayout | null {
  const kept = guestLayouts.get(id);
  if (kept) return kept;
  try {
    const raw = sessionStorage.getItem(guestLayoutKey(id));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ResumeSourceLayout;
    if (!Array.isArray(parsed?.pages)) return null;
    guestLayouts.set(id, parsed);
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Downloads a saved variant as real, selectable text built from the VARIANT's own
 * tailored mapping. Variants are never public, so this is owner-only.
 */
export async function downloadResumeVariantExport(
  resumeId: string,
  variantId: string,
  format: 'docx' | 'pdf',
  filename: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (isLocalId(resumeId) || isLocalId(variantId)) return { ok: false, error: 'not found' };
  return downloadExport(`/api/resumes/${resumeId}/variants/${variantId}/export`, format, filename);
}

export interface StorageExportReceipt {
  provider: 'google_drive' | 'onedrive' | 'dropbox' | 's3';
  filename: string;
  contentType: string;
  size: number;
  remoteId?: string;
  path?: string;
  url?: string;
  uploadedAt: string;
}

export function exportResumeToStorage(
  id: string,
  format: 'docx' | 'pdf' = 'docx',
): Promise<ResumesApiResult<StorageExportReceipt>> {
  if (isLocalId(id)) return Promise.resolve(localIdAbsent());
  return storageExport(`/api/resumes/${encodeURIComponent(id)}/export-to-storage`, format);
}

export function exportResumeVariantToStorage(
  resumeId: string,
  variantId: string,
  format: 'docx' | 'pdf' = 'docx',
): Promise<ResumesApiResult<StorageExportReceipt>> {
  if (isLocalId(resumeId) || isLocalId(variantId)) return Promise.resolve(localIdAbsent());
  return storageExport(
    `/api/resumes/${encodeURIComponent(resumeId)}/variants/${encodeURIComponent(variantId)}/export-to-storage`,
    format,
  );
}

async function storageExport(
  path: string,
  format: 'docx' | 'pdf',
): Promise<ResumesApiResult<StorageExportReceipt>> {
  const response = await resumesFetch<unknown>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ format }),
    signal: AbortSignal.timeout(80_000),
  });
  if (!response.ok) return response;
  const receipt = normalizeStorageExportReceipt(response.data);
  return receipt
    ? { ok: true, data: receipt }
    : { ok: false, error: 'The server returned an invalid storage receipt.' };
}

function normalizeStorageExportReceipt(value: unknown): StorageExportReceipt | null {
  if (!value || typeof value !== 'object') return null;
  const receipt = value as Record<string, unknown>;
  if (
    !['google_drive', 'onedrive', 'dropbox', 's3'].includes(String(receipt.provider)) ||
    typeof receipt.filename !== 'string' ||
    !receipt.filename.trim() ||
    typeof receipt.contentType !== 'string' ||
    !receipt.contentType.trim() ||
    typeof receipt.size !== 'number' ||
    !Number.isFinite(receipt.size) ||
    receipt.size < 1 ||
    typeof receipt.uploadedAt !== 'string' ||
    !receipt.uploadedAt.trim()
  ) {
    return null;
  }
  for (const field of ['remoteId', 'path', 'url'] as const) {
    if (receipt[field] !== undefined && typeof receipt[field] !== 'string') return null;
  }
  if (typeof receipt.url === 'string') {
    try {
      const remoteURL = new URL(receipt.url);
      if (remoteURL.protocol !== 'https:' || remoteURL.username || remoteURL.password) return null;
    } catch {
      return null;
    }
  }
  return {
    provider: receipt.provider as StorageExportReceipt['provider'],
    filename: receipt.filename,
    contentType: receipt.contentType,
    size: receipt.size,
    uploadedAt: receipt.uploadedAt,
    ...(receipt.remoteId === undefined ? {} : { remoteId: receipt.remoteId as string }),
    ...(receipt.path === undefined ? {} : { path: receipt.path as string }),
    ...(receipt.url === undefined ? {} : { url: receipt.url as string }),
  };
}

const EXTENSION_STEM_RE_CACHE = new Map<string, RegExp>();

function extensionStemRegex(format: string): RegExp {
  const key = format.toLowerCase();
  let re = EXTENSION_STEM_RE_CACHE.get(key);
  if (!re) {
    if (EXTENSION_STEM_RE_CACHE.size >= 32) EXTENSION_STEM_RE_CACHE.clear();
    re = new RegExp(`\\.${escapeRegExp(format)}$`, 'i');
    EXTENSION_STEM_RE_CACHE.set(key, re);
  }
  return re;
}

/**
 * The saved file's name: letters in any script survive ("Zoë-Peña"), and words
 * join with hyphens as the Markdown and JSON exports' names do, so one résumé
 * downloads under one name in every format. A caller's own extension is dropped.
 */
export function exportFileStem(filename: string, format: string): string {
  return (
    filename
      .replace(extensionStemRegex(format), '')
      .normalize('NFC')
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 120) || 'resume'
  );
}

async function downloadExport(
  path: string,
  format: 'docx' | 'pdf',
  filename: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const res = await fetch(`${apiServerHttpBase()}${path}?format=${format}`, {
      credentials: 'include',
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      return { ok: false, error: responseError(res.status, body, `Export failed (${res.status})`) };
    }
    triggerDownload(await res.blob(), `${exportFileStem(filename, format)}.${format}`);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: caughtRequestError(err) };
  }
}

/**
 * Rewrites a single experience/project bullet via AI (Pro / BYOK, owner-only).
 * Returns a stronger, quantified-where-supportable line; the caller decides
 * whether to accept it into the mapping.
 */
export async function rewriteBullet(
  resumeId: string,
  body: { text: string; role?: string; company?: string; focus?: string },
): Promise<{ ok: true; rewritten: string } | { ok: false; error: string }> {
  if (isLocalId(resumeId)) return { ok: false, error: 'not found' };
  const res = await resumesFetch<{ rewritten: string }>(`/api/resumes/${resumeId}/rewrite-bullet`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) return { ok: false, error: res.error };
  return { ok: true, rewritten: res.data.rewritten };
}

export interface ResumeDiffChange {
  id: string;
  path: string;
  section: string;
  title: string;
  before: string;
  after: string;
  reason: string;
  placeholder: boolean;
}

export interface TokenSavingsStats {
  /** Tokens a full-context call would spend (send + echo the whole mapping). */
  totalResumeTokens?: number | undefined;
  /** Tokens this call actually sent from the vector store. */
  sentChunkTokens?: number | undefined;
  savedTokens: number;
  savedPercent: number;
  totalChunks: number;
  selectedChunks: number;
  embeddedChunks?: number | undefined;
  embeddingModel?: string | undefined;
  /** `vector_rag` | `section_rag` | `full_context`. */
  vectorMode?: string | undefined;
  scope?: string | undefined;
  matchedPaths?: string[] | undefined;
}

export interface ResumeDesignRecommendation {
  templateId?: string | undefined;
  accentColor?: string | undefined;
  fontFamily?: ResumeFontFamily | undefined;
  lineHeight?: ResumeLineHeight | undefined;
  pageMargin?: ResumePageMargin | undefined;
  sectionSpacing?: ResumeSectionSpacing | undefined;
  headingStyle?: ResumeHeadingStyle | undefined;
  skillLayout?: ResumeSkillLayout | undefined;
  sectionOrder?: ResumeSectionId[] | undefined;
  rationale?: string | undefined;
}

interface ResumeChunkVectorInfo {
  ordinal: number;
  section: string;
  sourcePath: string;
  tokenCount: number;
  contentHash: string;
  embeddingModel: string;
  embeddingDimensions: number;
  hasVector: boolean;
  preview: string;
}

/** The résumé's live state in the vector store (`linear_job.resume_chunks`). */
export interface ResumeVectorStatus {
  resumeId: string;
  chunkCount: number;
  embeddedCount: number;
  semanticReady: boolean;
  embeddingModel: string;
  embeddingDimensions: number;
  totalTokens: number;
  estimatedFullCallTokens: number;
  estimatedRagCallTokens: number;
  estimatedSavingsPercent: number;
  chunks: ResumeChunkVectorInfo[];
}

export type ResumeAiScope = 'auto' | 'section' | 'full';

export interface ResumeAiOptions {
  focus?: string | undefined;
  goal?: string | undefined;
  templateHint?: string | undefined;
  scope?: ResumeAiScope | undefined;
  section?: string | undefined;
  targetRole?: string | undefined;
  jobDescription?: string | undefined;
  provider?: string | undefined;
  model?: string | undefined;
  topK?: number | undefined;
  /** Skip the server's AI response cache and ask the provider again. */
  fresh?: boolean | undefined;
}

export interface PolishResumeResponse {
  resumeId: string;
  original: ResumeMapping;
  mapping: ResumeMapping;
  changes: ResumeDiffChange[];
  hasPlaceholders: boolean;
  tokenSavings?: TokenSavingsStats | undefined;
  /** Served from the AI response cache — no provider call was made. */
  cached?: boolean | undefined;
  provider?: string | undefined;
  model?: string | undefined;
  design?: ResumeDesignRecommendation | undefined;
}

export interface EditResumeResponse {
  resumeId: string;
  original: ResumeMapping;
  mapping: ResumeMapping;
  changes: ResumeDiffChange[];
  hasPlaceholders: boolean;
  tokenSavings?: TokenSavingsStats | undefined;
  /** Served from the AI response cache — no provider call was made. */
  cached?: boolean | undefined;
  provider?: string | undefined;
  model?: string | undefined;
  design?: ResumeDesignRecommendation | undefined;
}

export interface RedesignResumeResponse {
  resumeId: string;
  original: ResumeMapping;
  mapping: ResumeMapping;
  design: ResumeDesignRecommendation;
  changes: ResumeDiffChange[];
  hasPlaceholders: boolean;
  tokenSavings?: TokenSavingsStats | undefined;
  /** Served from the AI response cache — no provider call was made. */
  cached?: boolean | undefined;
  provider?: string | undefined;
  model?: string | undefined;
}

/**
 * Polishes the résumé with AI using Vector-RAG chunk patching by default.
 * Returns a structured diff and token savings telemetry for the user to review.
 */
export async function polishResume(
  resumeId: string,
  focusOrOptions?: string | ResumeAiOptions,
): Promise<ResumesApiResult<PolishResumeResponse>> {
  if (isLocalId(resumeId)) return localIdAbsent();
  const payload =
    typeof focusOrOptions === 'string' || focusOrOptions === undefined
      ? { focus: focusOrOptions ?? '' }
      : { focus: focusOrOptions.focus ?? '', ...focusOrOptions };
  return resumesFetch<PolishResumeResponse>(
    `/api/resumes/${encodeURIComponent(resumeId)}/ai/polish`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(90_000),
    },
  );
}

/**
 * Edits the résumé following a natural language instruction using Vector-RAG chunk retrieval.
 * Returns a structured diff and token savings telemetry for the user to review.
 */
export async function editResume(
  resumeId: string,
  instruction: string,
  options?: ResumeAiOptions,
): Promise<ResumesApiResult<EditResumeResponse>> {
  if (isLocalId(resumeId)) return localIdAbsent();
  const payload = options ? { instruction, ...options } : { instruction };
  return resumesFetch<EditResumeResponse>(`/api/resumes/${encodeURIComponent(resumeId)}/ai/edit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(90_000),
  });
}

/**
 * Redesigns both the visual presentation (template, palette, typography, section order, skill layout)
 * and content impact of a résumé using Vector-RAG chunk retrieval.
 */
export async function redesignResume(
  resumeId: string,
  options?: ResumeAiOptions & { instruction?: string },
): Promise<ResumesApiResult<RedesignResumeResponse>> {
  if (isLocalId(resumeId)) return localIdAbsent();
  return resumesFetch<RedesignResumeResponse>(
    `/api/resumes/${encodeURIComponent(resumeId)}/ai/redesign`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(options ?? {}),
      signal: AbortSignal.timeout(90_000),
    },
  );
}

/**
 * Re-chunks and syncs semantic embeddings (`linear_job.resume_chunks`) for this résumé.
 */
export async function syncResumeVectors(
  resumeId: string,
): Promise<ResumesApiResult<ResumeVectorStatus>> {
  if (isLocalId(resumeId)) return localIdAbsent();
  return resumesFetch<ResumeVectorStatus>(
    `/api/resumes/${encodeURIComponent(resumeId)}/vector-sync`,
    { method: 'POST' },
  );
}

/** The résumé's chunk index in the vector store, without re-indexing it. */
export async function getResumeVectorStatus(
  resumeId: string,
): Promise<ResumesApiResult<ResumeVectorStatus>> {
  if (isLocalId(resumeId)) return localIdAbsent();
  return resumesFetch<ResumeVectorStatus>(
    `/api/resumes/${encodeURIComponent(resumeId)}/vector-status`,
  );
}

/**
 * Which AI the studio's calls would run on: the viewer's own key (BYOK), the
 * platform's env keys (owner and admins only), or none yet.
 */
export interface ResumeAiRoute {
  available: boolean;
  source: 'byok' | 'platform' | 'none';
  provider: string;
  model: string;
  staff: boolean;
  hostedDrafts?: HostedDraftAllowance;
}

export interface HostedDraftAllowance {
  limit: number;
  remaining: number;
  resets_at?: string;
}

export async function getResumeAiRoute(): Promise<ResumesApiResult<ResumeAiRoute>> {
  return resumesFetch<ResumeAiRoute>('/api/resumes/ai-route');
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

export interface ResumeMeaningInference {
  executiveRead: string;
  inferredSeniority: {
    level: string;
    confidence: number;
    rationale: string;
  };
  narrativeCoherence: {
    score: number;
    thesis: string;
    gaps: string[];
  };
  implicitSkills: Array<{
    skill: string;
    evidence: string;
    confidence: number;
    category: string;
  }>;
  bulletMeanings: Array<{
    path: string;
    literalSummary: string;
    inferredCapability: string;
    recruiterSubtext: string;
    unspokenRisk: string;
    suggestedUpgrade: string;
  }>;
  interviewProbes: Array<{
    question: string;
    whyAsked: string;
    targetPath: string;
  }>;
}

export interface InferResumeResponse {
  resumeId: string;
  inference: ResumeMeaningInference;
  provider: string;
  model: string;
}

export async function inferResumeMeanings(
  resumeId: string,
  options?: { audience?: string; targetRole?: string; provider?: string; model?: string },
): Promise<ResumesApiResult<InferResumeResponse>> {
  if (isLocalId(resumeId)) return localIdAbsent();
  return resumesFetch<InferResumeResponse>(
    `/api/resumes/${encodeURIComponent(resumeId)}/ai/infer`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(options ?? {}),
      signal: AbortSignal.timeout(90_000),
    },
  );
}

export interface PreviewResumeFileResponse {
  title: string;
  originalFilename: string;
  contentType: string;
  mapping: ResumeMapping;
  parseMode: string;
  parseError?: string;
  parseErrorCode?: string;
}

export async function previewResumeFile(
  file: File,
  title?: string,
): Promise<ResumesApiResult<PreviewResumeFileResponse>> {
  const form = new FormData();
  form.append('file', file);
  if (title?.trim()) form.append('title', title.trim());
  return resumesFetch<PreviewResumeFileResponse>('/api/resumes/preview', {
    method: 'POST',
    body: form,
  });
}
