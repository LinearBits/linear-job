/**
 * The résumé record, as Learn reads it.
 *
 * Jobs owns the one résumé record (`/api/resumes`) and its editor; Learn
 * surfaces (the interview room, the dashboard) read the same record through
 * this seam and translate it with `toLearnResumeMapping`, so Learn code never
 * imports `@jobs`. The Jobs client builds its writes on these types.
 */
import { platformFetchResult, type PlatformResult } from './platformClient';

import type { ResumeMapping } from '@/lib/resume/record';

export {
  RESUME_SECTION_IDS,
  certLabel,
  certList,
  joinPresent,
  tidyResumeText,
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
  type ResumeTerm,
  type ResumeTextAlignment,
} from '@/lib/resume/record';

/** What the parsing engine reported about its own run. Mirrors the service contract. */
interface ParseDiagnostics {
  /** 0..1. Engine-reported on the Python lane; a completeness estimate elsewhere. */
  confidence: number;
  recognizedSections: string[];
  /** Field names the engine could not fill, e.g. `phone`, `experience`. */
  missingFields: string[];
  warnings: string[];
  metrics: Record<string, number>;
  /** Lines of the file that no section holds. */
  unplaced?: string[];
}

/** How the uploaded bytes became text. */
interface ExtractionInfo {
  source: 'python' | 'go' | string;
  formatId?: string;
  mediaType?: string;
  sizeBytes?: number;
  truncated?: boolean;
  warnings?: string[];
  metrics?: Record<string, number>;
}

/**
 * Provenance for the mapping currently stored on a résumé: which engine produced
 * it and how it did. Owner-only — the API strips it for other viewers, so it is
 * absent on a public résumé rather than empty.
 */
export interface ResumeParseDiagnostics {
  parserId: string;
  parserName?: string;
  /** `nlp` | `llm` | `basic`. */
  parserKind?: string;
  /** `python` | `byok-ai` | `hybrid` | `basic`. */
  engine: string;
  diagnostics: ParseDiagnostics;
  durationMs?: number;
  extraction?: ExtractionInfo;
  producedAt: string;
}

export interface Resume {
  id: string;
  ownerProfileId: string;
  title: string;
  originalFilename: string;
  contentType: string;
  mapping: ResumeMapping;
  isPublic: boolean;
  fileSizeBytes?: number | undefined;
  fileSha256?: string | undefined;
  parseStatus?: 'processing' | 'ready' | 'needs_review' | 'failed' | undefined;
  parseError?: string | undefined;
  mappingVersion?: number | undefined;
  chunkCount?: number | undefined;
  semanticReady?: boolean | undefined;
  parsedAt?: string | undefined;
  createdAt: string;
  updatedAt: string;
  /** Persisted parser provenance: AI extraction or deterministic basic mapping. */
  parseMode?: 'ai' | 'basic' | 'python' | 'hybrid' | undefined;
  /**
   * Engine provenance for `mapping`. Absent on résumés parsed before this was
   * recorded, on hand-edited mappings (the server clears it, since an edited
   * mapping is no longer what any engine produced), and for non-owners.
   */
  parseDiagnostics?: ResumeParseDiagnostics | undefined;
}

export interface ResumeSummary {
  id: string;
  title: string;
  originalFilename: string;
  isPublic: boolean;
  fileSizeBytes?: number | undefined;
  parseStatus?: 'processing' | 'ready' | 'needs_review' | 'failed' | undefined;
  parseMode?: 'ai' | 'basic' | 'python' | 'hybrid' | undefined;
  parseError?: string | undefined;
  /**
   * Scalar projection of the full diagnostics (0..1). The list view carries only
   * this so 200 rows never ship 200 diagnostics documents. 0 means "unknown",
   * not "bad" — legacy and hand-edited résumés have no recorded confidence.
   */
  parseConfidence?: number | undefined;
  mappingVersion?: number | undefined;
  chunkCount?: number | undefined;
  semanticReady?: boolean | undefined;
  updatedAt: string;
}

// ─── reads ──────────────────────────────────────────────────────────────────

/** The viewer's own résumés, newest first as the server orders them. */
export function listResumeRecords(): Promise<PlatformResult<ResumeSummary[]>> {
  return platformFetchResult<ResumeSummary[]>('/api/resumes', { cache: 'no-store' });
}

/** One résumé with its full mapping (an owner also gets parse provenance). */
export function getResumeRecord(id: string, signal?: AbortSignal): Promise<PlatformResult<Resume>> {
  return platformFetchResult<Resume>(`/api/resumes/${encodeURIComponent(id)}`, {
    cache: 'no-store',
    ...(signal ? { signal } : {}),
  });
}
