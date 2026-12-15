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

const listeners = new Set<(ids: ReadonlySet<string>) => void>();
let cachedProfileId = '';
let cachedInferredIds: ReadonlySet<string> = new Set();
let cachedCandidate: CachedCandidateEnrichment | null = null;

export function clearCachedEnrichment(): void {
  cachedProfileId = '';
  cachedInferredIds = new Set();
  cachedCandidate = null;
  for (const listener of listeners) {
    listener(cachedInferredIds);
  }
}

export function getCachedCandidateEnrichment(
  profileId: string | null | undefined,
): CachedCandidateEnrichment | null {
  return profileId && cachedCandidate?.profileId === profileId ? cachedCandidate : null;
}

export function publishInferredAnswerIds(profile: ApplicantProfile | null | undefined): void {
  if (!profile) {
    clearCachedEnrichment();
    return;
  }
  const nextProfileId = profile.profileId || '';
  if (cachedProfileId && nextProfileId && cachedProfileId !== nextProfileId) {
    cachedInferredIds = new Set();
  }
  cachedProfileId = nextProfileId;
  const next = getInferredAnswerIds(profile);
  cachedInferredIds = next;
  cachedCandidate = {
    profileId: nextProfileId,
    fullName: profile.fullName || '',
    location: profile.location || '',
    metadata: getResumeEnrichmentMetadata(profile),
  };
  for (const listener of listeners) {
    listener(next);
  }
}

export function subscribeInferredAnswerIds(
  listener: (ids: ReadonlySet<string>) => void,
): () => void {
  listeners.add(listener);
  if (cachedInferredIds.size > 0) {
    listener(cachedInferredIds);
  }
  return () => {
    listeners.delete(listener);
  };
}
