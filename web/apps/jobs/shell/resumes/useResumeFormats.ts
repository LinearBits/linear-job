import { useEffect, useMemo, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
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
 * The catalog is shared per runtime in TanStack Query and changes only when the
 * reader service comes up or goes down.
 */
export const RESUME_FORMAT_CATALOG_TTL_MS = 5 * 60_000;
export const DEGRADED_RESUME_FORMAT_RETRY_MS = 15_000;

export const RESUME_FORMAT_QUERY_KEY = ['resumes', 'formats'] as const;

export function resetResumeFormatCatalogCacheForTests(
  runtime: AppRuntime = currentAppRuntime(),
): void {
  runtime.queryClient.removeQueries({ queryKey: RESUME_FORMAT_QUERY_KEY });
}

function catalogTtl(catalog: ResumeFormatCatalog): number {
  return catalog.available ? RESUME_FORMAT_CATALOG_TTL_MS : DEGRADED_RESUME_FORMAT_RETRY_MS;
}

export interface ResumeFormatsState {
  catalog: ResumeFormatCatalog;
  /**
   * Ready-made `accept` attribute for a file input. This and the lists below
   * cover what the intake really takes: the server's formats plus JSON
   * Resume, which is imported in the browser.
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
  const runtime = useAppRuntime();
  const query = useQuery(
    {
      queryKey: RESUME_FORMAT_QUERY_KEY,
      queryFn: () => listResumeFormats().catch(() => FALLBACK_RESUME_FORMAT_CATALOG),
      enabled,
      networkMode: 'always',
      staleTime: (q) => catalogTtl(q.state.data ?? FALLBACK_RESUME_FORMAT_CATALOG),
      gcTime: RESUME_FORMAT_CATALOG_TTL_MS * 2,
    },
    runtime.queryClient,
  );
  const catalog = query.data ?? FALLBACK_RESUME_FORMAT_CATALOG;
  const loading = enabled && query.isPending;
  const refetchRef = useRef(query.refetch);
  refetchRef.current = query.refetch;

  useEffect(() => {
    if (!enabled || !query.data) return;
    const age = Math.max(0, Date.now() - query.dataUpdatedAt);
    const delay = Math.max(1, catalogTtl(query.data) - age);
    const timer = setTimeout(() => {
      void refetchRef.current();
    }, delay);
    return () => clearTimeout(timer);
  }, [enabled, query.data, query.dataUpdatedAt]);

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
