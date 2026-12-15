import { useEffect, useMemo, useState } from 'react';
import { listResumeFormats } from './data/resumesApi';
import {
  FALLBACK_RESUME_FORMAT_CATALOG,
  buildAcceptAttribute,
  formatExtensionList,
  formatExtensionSentence,
  formatFileSize,
  validateIntakeFile,
  withPortableImports,
  type IntakeValidationError,
  type ResumeFormatCatalog,
} from './data/resumeFormats';

/**
 * The catalog is process-wide and changes only when the reader service comes up
 * or goes down, so it is cached module-side and shared by every upload surface.
 * A single in-flight promise keeps concurrent mounts to one request.
 */
export const RESUME_FORMAT_CATALOG_TTL_MS = 5 * 60_000;
export const DEGRADED_RESUME_FORMAT_RETRY_MS = 15_000;

let cachedCatalog: ResumeFormatCatalog | null = null;
let cachedAt = 0;
let inFlight: Promise<ResumeFormatCatalog> | null = null;

export function resetResumeFormatCatalogCacheForTests(): void {
  cachedCatalog = null;
  cachedAt = 0;
  inFlight = null;
}

function catalogTtl(catalog: ResumeFormatCatalog): number {
  return catalog.available ? RESUME_FORMAT_CATALOG_TTL_MS : DEGRADED_RESUME_FORMAT_RETRY_MS;
}

function cacheIsFresh(now = Date.now()): boolean {
  return cachedCatalog !== null && now - cachedAt < catalogTtl(cachedCatalog);
}

function loadCatalog(): Promise<ResumeFormatCatalog> {
  if (cachedCatalog && cacheIsFresh()) return Promise.resolve(cachedCatalog);
  inFlight ??= listResumeFormats()
    .then((catalog) => {
      cachedCatalog = catalog;
      cachedAt = Date.now();
      return catalog;
    })
    .catch(() => {
      cachedCatalog = FALLBACK_RESUME_FORMAT_CATALOG;
      cachedAt = Date.now();
      return cachedCatalog;
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

export interface ResumeFormatsState {
  catalog: ResumeFormatCatalog;
  /**
   * Ready-made `accept` attribute for a file input. This and the lists below
   * cover what the intake really takes: the server's formats plus Markdown
   * and JSON Resume, which are imported in the browser.
   */
  accept: string;
  /** "PDF, DOCX, TXT, Markdown, JSON" — for the dropzone's supporting line. */
  extensionList: string;
  /** "PDF, DOCX, TXT, Markdown, or JSON" — for prose. */
  extensionSentence: string;
  /** "25MB" — the effective ceiling, already humanized. */
  maxSizeLabel: string;
  loading: boolean;
  /** True while showing the built-in list because the reader is unreachable. */
  degraded: boolean;
  validate: (file: File) => IntakeValidationError | null;
}

/**
 * `enabled` false (a dialog that is closed) reads only what is already cached
 * and asks the server for nothing.
 */
export function useResumeFormats(enabled = true): ResumeFormatsState {
  const [catalog, setCatalog] = useState<ResumeFormatCatalog>(
    cachedCatalog ?? FALLBACK_RESUME_FORMAT_CATALOG,
  );
  const [loading, setLoading] = useState(!cacheIsFresh());

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      if (!cacheIsFresh()) setLoading(true);
      const loaded = await loadCatalog();
      if (!alive) return;
      setCatalog(loaded);
      setLoading(false);
      const age = Math.max(0, Date.now() - cachedAt);
      refreshTimer = setTimeout(() => void refresh(), Math.max(1, catalogTtl(loaded) - age));
    };
    void refresh();
    return () => {
      alive = false;
      if (refreshTimer) clearTimeout(refreshTimer);
    };
  }, [enabled]);

  return useMemo(() => {
    const accepted = withPortableImports(catalog.formats);
    return {
      catalog,
      accept: buildAcceptAttribute(accepted),
      extensionList: formatExtensionList(accepted),
      extensionSentence: formatExtensionSentence(accepted),
      maxSizeLabel: formatFileSize(catalog.maxUploadBytes),
      loading,
      degraded: !catalog.available,
      validate: (file: File) => validateIntakeFile(file, accepted, catalog.maxUploadBytes),
    };
  }, [catalog, loading]);
}
