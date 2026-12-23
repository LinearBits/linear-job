import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';
import type { ApplicantProfile } from '@jobs/lib/types/jobTypes';

export interface ResumeEnrichmentMetadata {
  sourceResumeId?: string;
  mappingHash?: string;
  enrichedAt?: string;
  firstName?: string;
  lastName?: string;
  headline?: string;
  currentTitle?: string;
  currentCompany?: string;
  pastEmployers?: string[];
  yearsOfExperience?: number;
  seniorityLevel?: string;
  roleCategory?: string;
  country?: string;
  remoteOnly?: boolean;
  highestDegree?: string;
  school?: string;
  primaryTrack?: string;
  primaryCodingLanguage?: string;
  topSkills?: string[];
  targetTitles?: string[];
  smartSearchQuery?: string;
  inferredFields?: string[];
  inferredAnswerIds?: string[];
}

export interface ResumeEnrichmentResult {
  profileFieldsFilled: string[];
  answersCreated: number;
  answerQuestions?: string[];
  preferencesFilled: string[];
  skippedDuplicate?: boolean;
  metadata?: ResumeEnrichmentMetadata;
}

export interface CachedCandidateEnrichment {
  profileId: string;
  fullName: string;
  location: string;
  metadata: ResumeEnrichmentMetadata | null;
}

/** Extracts ResumeEnrichmentMetadata from an ApplicantProfile's extra map. */
function getResumeEnrichmentMetadata(
  profile: ApplicantProfile | null | undefined,
): ResumeEnrichmentMetadata | null {
  const extra = profile?.extra;
  if (!extra || typeof extra !== 'object') return null;
  const meta = extra.resumeEnrichment as ResumeEnrichmentMetadata | undefined;
  if (!meta || typeof meta !== 'object') return null;
  return meta;
}

/** Reads provenance IDs of answers auto-seeded from a parsed résumé. */
export function getInferredAnswerIds(profile: ApplicantProfile | null | undefined): Set<string> {
  const meta = getResumeEnrichmentMetadata(profile);
  const ids = Array.isArray(meta?.inferredAnswerIds) ? meta.inferredAnswerIds : [];
  return new Set(ids.filter((id): id is string => typeof id === 'string' && id.trim() !== ''));
}

const ENRICHMENT_EVENT = 'linear-jobs:inferred-answer-enrichment';

interface EnrichmentState {
  listeners: Set<(ids: ReadonlySet<string>) => void>;
  cachedProfileId: string;
  cachedInferredIds: ReadonlySet<string>;
  cachedCandidate: CachedCandidateEnrichment | null;
}

const INFERRED_ANSWER_TOKEN = createRuntimeToken<EnrichmentState>('jobs/inferred-answer-store');

function getState(runtime: AppRuntime): EnrichmentState {
  return runtime.get(INFERRED_ANSWER_TOKEN, (rt) => {
    const state: EnrichmentState = {
      listeners: new Set(),
      cachedProfileId: '',
      cachedInferredIds: new Set(),
      cachedCandidate: null,
    };
    rt.onAccountReset(() => {
      state.cachedProfileId = '';
      state.cachedInferredIds = new Set();
      state.cachedCandidate = null;
      for (const listener of state.listeners) listener(state.cachedInferredIds);
    });
    return state;
  });
}

function broadcast(profile: ApplicantProfile | null): void {
  if (typeof window === 'undefined' || typeof CustomEvent !== 'function') return;
  window.dispatchEvent(
    new CustomEvent<ApplicantProfile | null>(ENRICHMENT_EVENT, { detail: profile }),
  );
}

function applyProfile(state: EnrichmentState, profile: ApplicantProfile | null | undefined): void {
  if (!profile) {
    state.cachedProfileId = '';
    state.cachedInferredIds = new Set();
    state.cachedCandidate = null;
    for (const listener of state.listeners) listener(state.cachedInferredIds);
    return;
  }
  const nextProfileId = profile.profileId || '';
  if (state.cachedProfileId && nextProfileId && state.cachedProfileId !== nextProfileId) {
    state.cachedInferredIds = new Set();
  }
  state.cachedProfileId = nextProfileId;
  const next = getInferredAnswerIds(profile);
  state.cachedInferredIds = next;
  state.cachedCandidate = {
    profileId: nextProfileId,
    fullName: profile.fullName || '',
    location: profile.location || '',
    metadata: getResumeEnrichmentMetadata(profile),
  };
  for (const listener of state.listeners) listener(next);
}

export function clearCachedEnrichment(runtime: AppRuntime = currentAppRuntime()): void {
  if (runtime) applyProfile(getState(runtime), null);
  broadcast(null);
}

export function getCachedCandidateEnrichment(
  profileId: string | null | undefined,
  runtime: AppRuntime = currentAppRuntime(),
): CachedCandidateEnrichment | null {
  const { cachedCandidate } = getState(runtime);
  return profileId && cachedCandidate?.profileId === profileId ? cachedCandidate : null;
}

export function publishInferredAnswerIds(
  profile: ApplicantProfile | null | undefined,
  runtime: AppRuntime = currentAppRuntime(),
): void {
  if (runtime) applyProfile(getState(runtime), profile);
  broadcast(profile ?? null);
}

export function subscribeInferredAnswerIds(
  listener: (ids: ReadonlySet<string>) => void,
  runtime: AppRuntime = currentAppRuntime(),
): () => void {
  if (runtime) {
    const state = getState(runtime);
    state.listeners.add(listener);
    if (state.cachedInferredIds.size > 0) listener(state.cachedInferredIds);
    return () => {
      state.listeners.delete(listener);
    };
  }
  if (typeof window === 'undefined') return () => {};
  const handler = (event: Event) => {
    const profile = (event as CustomEvent<ApplicantProfile | null>).detail;
    listener(profile ? getInferredAnswerIds(profile) : new Set());
  };
  window.addEventListener(ENRICHMENT_EVENT, handler);
  return () => {
    window.removeEventListener(ENRICHMENT_EVENT, handler);
  };
}
