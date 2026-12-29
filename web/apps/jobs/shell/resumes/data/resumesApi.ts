import { apiServerHttpBase } from '@linearbits/shared/api/config';
import { isLocalId } from '@jobs/lib/persistence/localId';
import {
  getResumeRecord,
  listResumeRecords,
  type ResumeMapping,
  type ResumeSectionId,
} from '@/platform/api/resumesApi';
import { FALLBACK_RESUME_FORMAT_CATALOG, type ResumeFormatCatalog } from './resumeFormats';
import {
  caughtRequestError,
  fromRecordRead,
  localIdAbsent,
  responseError,
  resumesFetch,
  type Resume,
  type ResumeDirectoryEntry,
  type ResumesApiResult,
  type ResumeSummary,
  type ResumeVariant,
} from './resumesApiClient';

export type { ResumeFormatCatalog } from './resumeFormats';

export type ResumeBulletStyle = 'round' | 'square' | 'dash';

declare module '@/platform/api/resumesApi' {
  interface ResumePresentation {
    sectionBulletStyles?: Partial<Record<ResumeSectionId, ResumeBulletStyle>> | undefined;
  }
}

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

export {
  RESUME_NETWORK_ERROR,
  RESUME_TIMEOUT_ERROR,
  type Resume,
  type ResumeDirectoryEntry,
  type ResumeParseDiagnostics,
  type ResumeParseProposal,
  type ResumesApiResult,
  type ResumeSummary,
  type ResumeUngroundedLine,
  type ResumeVariant,
} from './resumesApiClient';

export {
  downloadResumeExport,
  downloadResumeSource,
  downloadResumeVariantExport,
  exportFileStem,
  exportResumeToStorage,
  exportResumeVariantToStorage,
  fetchResumeSource,
  getResumeSourceLayout,
  rememberGuestSourceLayout,
  type ResumeSourceLayout,
  type SourceLayoutPage,
  type SourceLine,
  type SourceLineRole,
  type StorageExportReceipt,
} from './resumesExportApi';

export {
  customizeResume,
  editResume,
  getResumeAiRoute,
  getResumeVectorStatus,
  inferResumeMeanings,
  polishResume,
  redesignResume,
  rewriteBullet,
  scoreResumeAgainstJob,
  syncResumeVectors,
  type AtsScoreResult,
  type CustomizeResult,
  type EditResumeResponse,
  type HostedDraftAllowance,
  type InferResumeResponse,
  type PolishResumeResponse,
  type RedesignResumeResponse,
  type ResumeAiOptions,
  type ResumeAiRoute,
  type ResumeAiScope,
  type ResumeDesignRecommendation,
  type ResumeDiffChange,
  type ResumeMeaningInference,
  type ResumeVectorStatus,
  type TokenSavingsStats,
} from './resumesAiApi';

export {
  acceptParseProposal,
  createResumeSnapshot,
  deleteResumeSnapshot,
  deleteResumeVariant,
  dismissParseProposal,
  listResumeSnapshots,
  listResumeVariants,
  listResumeVariantsResult,
  previewResumeFile,
  updateResumeSnapshotMeta,
  type PreviewResumeFileResponse,
  type ResumeSnapshotKindApi,
  type ResumeSnapshotRecord,
} from './resumesHistoryApi';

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
    const parsed = await res.json().catch(() => null);
    const body = (parsed && typeof parsed === 'object' ? parsed : {}) as Resume & {
      detail?: unknown;
      error?: unknown;
      title?: unknown;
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
    if (
      !body?.id ||
      body.parseError ||
      body.parseMode !== 'ai' ||
      body.parseStatus !== 'ready' ||
      !body.mapping
    ) {
      return {
        ok: false,
        code: 'resume_ai_parse_failed',
        error:
          body?.parseError ||
          'AI could not read your résumé. Check your library before trying again.',
      };
    }
    return { ok: true, resume: body };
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
 * `resume_limit_reached` when résumés already fill the owner's library, and a 404
 * once the restore window has closed.
 */
export async function restoreResume(id: string): Promise<ResumesApiResult<Resume>> {
  if (isLocalId(id)) return localIdAbsent();
  return resumesFetch<Resume>(`/api/resumes/${encodeURIComponent(id)}/restore`, {
    method: 'POST',
  });
}

/** Manual drafts and copies have structured data already. Never upload a synthetic file. */
export async function createResumeFromMapping(source: {
  title: string;
  mapping: ResumeMapping;
  isPublic?: boolean;
}): Promise<{ ok: true; resume: Resume } | { ok: false; error: string }> {
  const result = await resumesFetch<Resume>('/api/resumes/drafts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: source.title,
      mapping: source.mapping,
      isPublic: source.isPublic ?? false,
    }),
  });
  if (!result.ok) return result;
  if (!result.data?.id) return { ok: false, error: 'Could not confirm that the résumé was saved.' };
  return { ok: true, resume: result.data };
}

/** Update only templateId / presentation on a base résumé (0 tokens, preserves cache). */
export function updateResumePresentation(
  id: string,
  payload: { templateId?: string; presentation?: ResumeMapping['presentation'] },
): Promise<ResumesApiResult<Resume>> {
  return resumesFetch<Resume>(`/api/resumes/${encodeURIComponent(id)}/presentation`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

/** Set or clear a variant's template override (0 tokens; inheritTemplate resets to base). */
export function updateResumeVariantTemplate(
  resumeId: string,
  variantId: string,
  payload: {
    templateId?: string;
    presentation?: ResumeMapping['presentation'];
    inheritTemplate?: boolean;
  },
): Promise<ResumesApiResult<ResumeVariant>> {
  return resumesFetch<ResumeVariant>(
    `/api/resumes/${encodeURIComponent(resumeId)}/variants/${encodeURIComponent(variantId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
  );
}
