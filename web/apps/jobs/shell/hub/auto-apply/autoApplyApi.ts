import { apiUrl } from '@linearbits/shared/api/request';
import { ApiRequestError, apiRequestOrThrow } from '@jobs/platform/api/platformClient';
import { isLocalId } from '@jobs/lib/persistence/localId';
import { notifyApplicationsChanged } from '@jobs/lib/events/applicationsChanged';
import type { HostedDraftAllowance } from '@jobs/shell/resumes/data/resumesApi';
import type {
  Answer,
  AnswerCategory,
  ApplicantProfile,
  ApplyPreferences,
  CoverLetter,
  CreditLedgerEntry,
  EmailMessage,
  EmailThread,
  InterviewEvent,
  JobsNotification,
  LocationPref,
  MailFolder,
  RemotePref,
  ReviewCard,
  ReviewDecisionKind,
  WorkMode,
} from '@jobs/lib/types/jobTypes';

export type {
  Answer,
  AnswerCategory,
  ApplicantProfile,
  ApplyPreferences,
  CoverLetter,
  CreditLedgerEntry,
  EmailMessage,
  EmailThread,
  InterviewEvent,
  JobsNotification,
  LocationPref,
  MailFolder,
  RemotePref,
  ReviewCard,
  ReviewDecisionKind,
  WorkMode,
};

export {
  buildApplicationKit,
  fetchReviewDeck,
  getApplyPreferences,
  normalizeApplyPreferences,
  saveApplyPreferences,
  submitApplication,
  submitReviewDecision,
  type KitReadiness,
  type ReviewDecisionResult,
} from './autoApplyPrefsApi';

export {
  getCandidateInboxActivity,
  getCandidateInboxUnread,
  getFirstPartyMessageThread,
  getMailThread,
  listFirstPartyMessageThreads,
  listInbox,
  listInterviewEvents,
  listMailThreads,
  markAllFirstPartyMessageThreadsRead,
  markAllInboxRead,
  markAllMailRead,
  markFirstPartyMessageThreadRead,
  markInboxRead,
  markMailThreadRead,
  replyFirstPartyApplication,
  replyMailThread,
  sendMail,
  updateInterviewEvent,
  type CandidateInboxActivity,
  type FirstPartyMessage,
  type FirstPartyMessageThread,
} from './autoApplyMailApi';

import {
  publishInferredAnswerIds,
  type ResumeEnrichmentMetadata,
  type ResumeEnrichmentResult,
} from './inferredAnswerStore';

export type { ResumeEnrichmentMetadata, ResumeEnrichmentResult };

async function request<T>(path: string, init: RequestInit = {}): Promise<T | null> {
  return apiRequestOrThrow<T | null>(path, init);
}

// --- Applicant profile vault ---

export async function getApplicantProfile(): Promise<ApplicantProfile | null> {
  const res = await request<{ profile: ApplicantProfile | null }>('/api/jobs/applicant-profile');
  const profile = res?.profile ?? null;
  publishInferredAnswerIds(profile);
  return profile;
}

export interface ApplyInboxHealth {
  status: 'active' | 'degraded' | 'unavailable';
  active: boolean;
  address?: string;
  /** The name outbound mail is sent under (the applicant profile's full name). */
  name?: string;
  domain?: string;
  checks: {
    outboundSender: boolean;
    inboundDomain: boolean;
    mx: boolean;
    webhookSignature: boolean;
    forwarding: boolean;
  };
}

export async function getApplyInboxHealth(): Promise<ApplyInboxHealth> {
  const res = await request<{ health: ApplyInboxHealth }>('/api/jobs/apply-inbox/health');
  if (!res) throw new Error('Apply inbox health is unavailable');
  return res.health;
}

export async function saveApplicantProfile(
  profile: Partial<ApplicantProfile>,
): Promise<ApplicantProfile> {
  const res = await request<{ profile: ApplicantProfile }>('/api/jobs/applicant-profile', {
    method: 'PUT',
    body: JSON.stringify(profile),
  });
  if (!res) throw new Error('Save failed');
  return res.profile;
}

/**
 * Fills blank vault fields, starter screening answers, and blank apply
 * preferences from a résumé the user owns at zero extra LLM token cost.
 * Filled fields and existing answers are never overwritten.
 */
export async function importApplicantProfileWithEnrichment(
  resumeId: string,
): Promise<{ profile: ApplicantProfile; enrichment?: ResumeEnrichmentResult }> {
  const res = await request<{ profile: ApplicantProfile; enrichment?: ResumeEnrichmentResult }>(
    '/api/jobs/applicant-profile/import',
    {
      method: 'POST',
      body: JSON.stringify({ resumeId }),
    },
  );
  if (!res) throw new Error('Import failed');
  publishInferredAnswerIds(res.profile);
  return res;
}

/**
 * Zero-token Parse-Once fan-out: populates blank Answer Library entries
 * (First Name, Last Name, Current Title/Employer, Years of Experience, Degree,
 * Skills, Summary, Project) from the user's parsed résumé.
 */
export async function enrichAnswersFromResume(
  resumeId?: string,
): Promise<{ profile: ApplicantProfile; enrichment: ResumeEnrichmentResult }> {
  const res = await request<{ profile: ApplicantProfile; enrichment: ResumeEnrichmentResult }>(
    '/api/jobs/answers/enrich-from-resume',
    {
      method: 'POST',
      body: JSON.stringify(resumeId ? { resumeId } : {}),
    },
  );
  if (!res) throw new Error('Could not fill answers from résumé');
  publishInferredAnswerIds(res.profile);
  return res;
}

export async function getEnrichmentSummary(): Promise<{
  available: boolean;
  metadata?: ResumeEnrichmentMetadata;
}> {
  const res = await request<{ available: boolean; metadata?: ResumeEnrichmentMetadata }>(
    '/api/jobs/enrichment-summary',
  );
  return res ?? { available: false };
}

// --- Applicant photo ---

/** The candidate's photo as an object URL for an <img>; null when there is none. */
export async function fetchApplicantPhotoUrl(signal?: AbortSignal): Promise<string | null> {
  const res = await fetch(apiUrl('/api/jobs/applicant-profile/photo'), {
    credentials: 'include',
    ...(signal ? { signal } : {}),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('Could not load your photo');
  return URL.createObjectURL(await res.blob());
}

export async function uploadApplicantPhoto(file: Blob): Promise<void> {
  await request('/api/jobs/applicant-profile/photo', {
    method: 'PUT',
    body: file,
    headers: { 'Content-Type': file.type || 'application/octet-stream' },
  });
}

export async function deleteApplicantPhoto(): Promise<void> {
  await request('/api/jobs/applicant-profile/photo', { method: 'DELETE' });
}

// --- Answer library ---

export async function listAnswers(): Promise<Answer[]> {
  const res = await request<{ answers: Answer[] }>('/api/jobs/answers');
  return res?.answers ?? [];
}

export async function pageAnswers(input: {
  search?: string;
  category?: AnswerCategory;
  limit?: number;
  offset?: number;
  favorites?: string | undefined;
}) {
  const params = new URLSearchParams({
    limit: String(input.limit ?? 10),
    offset: String(input.offset ?? 0),
  });
  if (input.search?.trim()) params.set('q', input.search.trim());
  if (input.category) params.set('category', input.category);
  if (input.favorites !== undefined) params.set('favorites', input.favorites);
  const res = await request<{
    answers: Answer[];
    totals: Partial<Record<AnswerCategory, number>>;
    stats?: { coveredCategories: number; defaultCount: number };
  }>(`/api/jobs/answers?${params}`);
  if (!res) throw new Error('Could not load your answers');
  return { answers: res.answers ?? [], totals: res.totals ?? {}, stats: res.stats };
}

export async function createAnswer(input: {
  category: AnswerCategory;
  question: string;
  answer: string;
  isDefault?: boolean;
}): Promise<Answer> {
  const res = await request<{ answer: Answer }>('/api/jobs/answers', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  if (!res) throw new Error('Create failed');
  return res.answer;
}

export async function updateAnswer(
  id: string,
  patch: Partial<Pick<Answer, 'category' | 'question' | 'answer' | 'isDefault'>>,
): Promise<Answer> {
  if (isLocalId(id)) throw new Error('not found');
  const res = await request<{ answer: Answer }>(`/api/jobs/answers/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  if (!res) throw new Error('Update failed');
  return res.answer;
}

export async function deleteAnswer(id: string): Promise<void> {
  if (isLocalId(id)) return;
  await request(`/api/jobs/answers/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function suggestAnswer(
  question: string,
  jobId?: string,
  resumeId?: string,
): Promise<string> {
  const res = await request<{ answer: string }>('/api/jobs/answers/suggest', {
    method: 'POST',
    body: JSON.stringify({
      question,
      ...(jobId && !isLocalId(jobId) ? { jobId } : {}),
      ...(resumeId && !isLocalId(resumeId) ? { resumeId } : {}),
    }),
  });
  return res?.answer ?? '';
}

// --- Cover letters ---

export async function listCoverLetters(): Promise<CoverLetter[]> {
  const res = await request<{ coverLetters: CoverLetter[] }>('/api/jobs/cover-letters');
  return res?.coverLetters ?? [];
}

export async function pageCoverLetters(input: {
  search?: string;
  limit?: number;
  offset?: number;
}): Promise<{ coverLetters: CoverLetter[]; hasMore: boolean }> {
  const params = new URLSearchParams({
    limit: String(input.limit ?? 12),
    offset: String(input.offset ?? 0),
  });
  if (input.search?.trim()) params.set('q', input.search.trim());
  const res = await request<{ coverLetters: CoverLetter[]; hasMore: boolean }>(
    `/api/jobs/cover-letters?${params}`,
  );
  if (!res) throw new Error('Could not load cover letters');
  return { coverLetters: res.coverLetters ?? [], hasMore: res.hasMore ?? false };
}

export async function createCoverLetter(input: {
  jobId?: string;
  title?: string;
  jobTitle?: string;
  jobCompany?: string;
  body: string;
  tone?: string;
}): Promise<CoverLetter> {
  const body = {
    ...input,
    ...(input.jobId && isLocalId(input.jobId) ? { jobId: undefined } : {}),
  };
  if (body.jobId === undefined) delete (body as { jobId?: string }).jobId;
  const create = (letter: Partial<typeof input>) =>
    request<{ coverLetter: CoverLetter }>('/api/jobs/cover-letters', {
      method: 'POST',
      body: JSON.stringify(letter),
    });
  const res = await create(body).catch((err: unknown) => {
    // The posting is gone or hidden: keep the letter without the link to it.
    if (!body.jobId || !(err instanceof ApiRequestError) || err.status !== 404) throw err;
    return create({ ...body, jobId: undefined });
  });
  if (!res) throw new Error('Create failed');
  return res.coverLetter;
}

export async function generateCoverLetter(input: {
  resumeId: string;
  jobId: string;
  tone?: string;
  save?: boolean;
  hosted?: boolean;
}): Promise<{
  body: string;
  jobTitle: string;
  jobCompany: string;
  /** The draft still has an unfilled slot such as `[Company Name]`; saving it is refused. */
  hasPlaceholders?: boolean;
  coverLetter?: CoverLetter;
  hostedDrafts?: HostedDraftAllowance;
}> {
  if (isLocalId(input.resumeId) || isLocalId(input.jobId)) {
    throw new Error('not found');
  }
  const res = await request<{
    body: string;
    jobTitle: string;
    jobCompany: string;
    hasPlaceholders?: boolean;
    coverLetter?: CoverLetter;
    hostedDrafts?: HostedDraftAllowance;
  }>('/api/jobs/cover-letters/generate', { method: 'POST', body: JSON.stringify(input) });
  if (!res) throw new Error('Generation failed');
  return res;
}

/** Canonical cover-letter tones — kept in sync with the backend `coverLetterTones` set. */
export const COVER_LETTER_TONES = [
  { value: 'professional', label: 'Professional' },
  { value: 'enthusiastic', label: 'Enthusiastic' },
  { value: 'concise', label: 'Concise' },
  { value: 'formal', label: 'Formal' },
  { value: 'conversational', label: 'Conversational' },
] as const;

/** Applies a single instruction to an existing letter draft without regenerating from the résumé/JD. */
export async function refineCoverLetter(input: {
  text: string;
  instruction: string;
  tone?: string;
}): Promise<{ body: string; tone: string; hasPlaceholders?: boolean }> {
  const res = await request<{ body: string; tone: string; hasPlaceholders?: boolean }>(
    '/api/jobs/cover-letters/refine',
    { method: 'POST', body: JSON.stringify(input) },
  );
  if (!res) throw new Error('Refine failed');
  return res;
}

export async function updateCoverLetter(
  id: string,
  patch: Partial<Pick<CoverLetter, 'title' | 'body' | 'tone'>>,
): Promise<CoverLetter> {
  if (isLocalId(id)) throw new Error('not found');
  const res = await request<{ coverLetter: CoverLetter }>(
    `/api/jobs/cover-letters/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(patch),
    },
  );
  if (!res) throw new Error('Update failed');
  return res.coverLetter;
}

export async function deleteCoverLetter(id: string): Promise<void> {
  if (isLocalId(id)) return;
  await request(`/api/jobs/cover-letters/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

// --- Match deck: declined jobs ---

export interface DeclinedJob {
  id: number;
  jobId: string;
  decision: string;
  reason?: string;
  createdAt: string;
  title: string;
  location: string;
  remote: boolean;
  department: string;
  applyUrl: string;
  jobStatus: string;
  companyName: string;
  companySlug: string;
  companyLogoUrl: string;
}

export async function listDeclinedJobs(
  limit: number,
  offset: number,
): Promise<{ declined: DeclinedJob[]; total: number }> {
  const qs = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  const body = await request<{ declined?: unknown; total?: unknown }>(
    `/api/jobs/review/declined?${qs}`,
  );
  const declined = Array.isArray(body?.declined) ? (body.declined as DeclinedJob[]) : [];
  const total =
    typeof body?.total === 'number' && Number.isFinite(body.total) ? Math.max(0, body.total) : 0;
  return { declined, total };
}

/** Undo a match-deck decision; the job returns to the deck. */
export async function undoReviewDecision(jobId: string): Promise<void> {
  await request(`/api/jobs/review/decision/${encodeURIComponent(jobId)}`, { method: 'DELETE' });
  notifyApplicationsChanged();
}

// --- Autopilot ---

/** Mirrors the backend's AutopilotRun. */
interface AutopilotRun {
  state: 'idle' | 'running' | 'paused' | 'failed';
  lastRunAt: string | null;
  startedAt: string | null;
  candidates: number;
  queued: number;
  runs: number;
  error?: string;
  intervalSec: number;
}

export interface AutopilotStatus {
  enabled: boolean;
  run: AutopilotRun;
}

export async function getAutopilotStatus(signal?: AbortSignal): Promise<AutopilotStatus | null> {
  return request<AutopilotStatus>('/api/jobs/autopilot', signal ? { signal } : {});
}

/** Pause or (re-)enable autopilot; returns the new status. */
export async function setAutopilot(action: 'pause' | 'resume'): Promise<AutopilotStatus | null> {
  return request<AutopilotStatus>(`/api/jobs/autopilot/${action}`, { method: 'POST' });
}

export {
  getCredits,
  getJobsFeatureState,
  type JobsCredits,
  type JobsFeatureState,
} from './autoApplyAccountApi';
