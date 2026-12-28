import { escapeRegExp } from '@linearbits/shared/escapeRegExp';
import { apiServerHttpBase } from '@linearbits/shared/api/config';
import { noteJobsAccessResponse } from '@jobs/platform/api/jobsAccessSignal';
import { triggerDownload } from '@jobs/shell/hub/resume-lab/applicantKitExport';
import { isLocalId } from '@jobs/lib/persistence/localId';
import type {
  ResumeFontFamily,
  ResumePresentation,
  ResumeSourceStyle,
} from '@/platform/api/resumesApi';
import {
  caughtRequestError,
  localIdAbsent,
  responseError,
  resumesFetch,
  type ResumesApiResult,
} from './resumesApiClient';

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
  options?: { redact?: boolean },
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (isLocalId(id)) return { ok: false, error: 'not found' };
  return downloadExport(`/api/resumes/${id}/export`, format, filename, options);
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
      const parsed = await res.json().catch(() => ({}));
      const body = (parsed && typeof parsed === 'object' ? parsed : {}) as {
        detail?: unknown;
        error?: unknown;
        title?: unknown;
      };
      const msg = [body.detail, body.error, body.title].find(
        (v): v is string => typeof v === 'string' && v.trim() !== '',
      );
      noteJobsAccessResponse(res.status, msg?.trim());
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
  | 'name'
  | 'headline'
  | 'contact'
  | 'heading'
  | 'entry'
  | 'date'
  | 'bullet'
  | 'body';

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
// reading of that file arrives once, with the upload preview; it is kept in
// sessionStorage for the File panel for the rest of the visit.
const guestLayoutKey = (id: string) => `jobs.resume-source-layout.${id}`;

export function rememberGuestSourceLayout(id: string, layout: ResumeSourceLayout): void {
  try {
    sessionStorage.setItem(guestLayoutKey(id), JSON.stringify(layout));
  } catch {
    // Storage full or blocked: the File panel will report no stored layout.
  }
}

function guestSourceLayout(id: string): ResumeSourceLayout | null {
  try {
    const raw = sessionStorage.getItem(guestLayoutKey(id));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ResumeSourceLayout;
    if (!Array.isArray(parsed?.pages)) return null;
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
  options?: { redact?: boolean },
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (isLocalId(resumeId) || isLocalId(variantId)) return { ok: false, error: 'not found' };
  return downloadExport(
    `/api/resumes/${resumeId}/variants/${variantId}/export`,
    format,
    filename,
    options,
  );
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
  options?: { redactContact?: boolean },
): Promise<ResumesApiResult<StorageExportReceipt>> {
  if (isLocalId(id)) return Promise.resolve(localIdAbsent());
  return storageExport(
    `/api/resumes/${encodeURIComponent(id)}/export-to-storage`,
    format,
    options?.redactContact,
  );
}

export function exportResumeVariantToStorage(
  resumeId: string,
  variantId: string,
  format: 'docx' | 'pdf' = 'docx',
  options?: { redactContact?: boolean },
): Promise<ResumesApiResult<StorageExportReceipt>> {
  if (isLocalId(resumeId) || isLocalId(variantId)) return Promise.resolve(localIdAbsent());
  return storageExport(
    `/api/resumes/${encodeURIComponent(resumeId)}/variants/${encodeURIComponent(variantId)}/export-to-storage`,
    format,
    options?.redactContact,
  );
}

async function storageExport(
  path: string,
  format: 'docx' | 'pdf',
  redactContact?: boolean,
): Promise<ResumesApiResult<StorageExportReceipt>> {
  const response = await resumesFetch<unknown>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(redactContact ? { format, redactContact: true } : { format }),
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

function extensionStemRegex(format: string): RegExp {
  return new RegExp(`\\.${escapeRegExp(format)}$`, 'i');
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
  options?: { redact?: boolean },
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const query = options?.redact ? `format=${format}&redact=1` : `format=${format}`;
    const res = await fetch(`${apiServerHttpBase()}${path}?${query}`, {
      credentials: 'include',
    });
    if (!res.ok) {
      const parsed = await res.json().catch(() => null);
      const body = (parsed && typeof parsed === 'object' ? parsed : {}) as {
        detail?: unknown;
        error?: unknown;
        title?: unknown;
        code?: string;
      };
      const rawMsg = [body.detail, body.error, body.title].find(
        (v): v is string => typeof v === 'string' && v.trim() !== '',
      );
      noteJobsAccessResponse(res.status, rawMsg?.trim());
      const error = responseError(res.status, body, `Export failed (${res.status})`);
      return { ok: false, error };
    }
    triggerDownload(await res.blob(), `${exportFileStem(filename, format)}.${format}`);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: caughtRequestError(err) };
  }
}
