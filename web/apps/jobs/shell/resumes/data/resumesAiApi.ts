import { isLocalId } from '@jobs/lib/persistence/localId';
import type {
  ResumeFontFamily,
  ResumeHeadingStyle,
  ResumeLineHeight,
  ResumeMapping,
  ResumePageMargin,
  ResumeSectionId,
  ResumeSectionSpacing,
  ResumeSkillLayout,
} from '@/platform/api/resumesApi';
import {
  localIdAbsent,
  resumesFetch,
  type ResumesApiResult,
  type ResumeVariant,
} from './resumesApiClient';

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

export async function customizeResume(
  id: string,
  body: {
    focus: string;
    targetRole?: string;
    mode?: 'rules' | 'ai';
    depth?: 'lean' | 'full';
    save?: boolean;
    label?: string;
    jobId?: string;
    jobTitle?: string;
    jobCompany?: string;
    jobDescription?: string;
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
  totalResumeTokens?: number | undefined;
  sentChunkTokens?: number | undefined;
  savedTokens: number;
  savedPercent: number;
  totalChunks: number;
  selectedChunks: number;
  embeddedChunks?: number | undefined;
  embeddingModel?: string | undefined;
  vectorMode?: string | undefined;
  scope?: string | undefined;
  matchedPaths?: string[] | undefined;
  jdOriginalTokens?: number | undefined;
  jdDistilledTokens?: number | undefined;
  jdSavedTokens?: number | undefined;
  promptCachedTokens?: number | undefined;
  cacheHitKind?: 'exact' | 'similar' | '' | undefined;
  similarityPercent?: number | undefined;
  matchedFromLabel?: string | undefined;
  tailorDepth?: 'lean' | 'full' | undefined;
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
