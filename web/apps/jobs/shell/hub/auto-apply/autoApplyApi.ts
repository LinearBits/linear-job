import { apiUrl } from '@linearbits/shared/api/request';
import { apiRequestOrThrow } from '@jobs/platform/api/platformClient';
import { isLocalId } from '@jobs/lib/persistence/localId';
import { notifyApplicationsChanged } from '@jobs/lib/events/applicationsChanged';
import { activeRoleId, setActiveRole, withRoleQuery } from '@jobs/shell/roles/activeRole';
import type { HostedDraftAllowance } from '@jobs/shell/resumes/data/resumesApi';
import type {
  Answer,
  AnswerCategory,
  Application,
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
  const res = await request<{ coverLetter: CoverLetter }>('/api/jobs/cover-letters', {
    method: 'POST',
    body: JSON.stringify(body),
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

// --- Apply preferences ---

const DEFAULT_APPLY_PREFERENCES: ApplyPreferences = {
  titles: [],
  locations: [],
  remotePref: 'any',
  matchFloor: 60,
  dailyCap: 5,
  sources: [],
  excludedCompanies: [],
  autopilotEnabled: false,
  experienceLevels: [],
  jobTypes: [],
  industries: [],
  locationPrefs: [],
  radiusKm: null,
  minSalary: null,
  salaryCurrency: 'USD',
};

const REMOTE_PREFS: readonly RemotePref[] = ['any', 'remote', 'onsite', 'hybrid'];
const WORK_MODES: readonly WorkMode[] = ['remote', 'hybrid', 'on_site'];

function locationPrefList(value: unknown): LocationPref[] {
  if (!Array.isArray(value)) return [];
  const out: LocationPref[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Partial<LocationPref>;
    if (typeof raw.name !== 'string' || !raw.name.trim()) continue;
    const place: LocationPref = {
      name: raw.name,
      modes: Array.isArray(raw.modes)
        ? raw.modes.filter((m): m is WorkMode => WORK_MODES.includes(m))
        : [],
    };
    if (typeof raw.lat === 'number' && typeof raw.lng === 'number') {
      place.lat = raw.lat;
      place.lng = raw.lng;
    }
    out.push(place);
  }
  return out;
}

function optionalInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

function intIn(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
}

/**
 * The form reads `titles.join(', ')` and `matchFloor` as a percent; a null list
 * or out-of-range number from an older row must not crash or render NaN.
 */
export function normalizeApplyPreferences(raw: Partial<ApplyPreferences> | null | undefined) {
  if (!raw) return { ...DEFAULT_APPLY_PREFERENCES };
  const d = DEFAULT_APPLY_PREFERENCES;
  const prefs: ApplyPreferences = {
    titles: stringList(raw.titles),
    locations: stringList(raw.locations),
    remotePref: REMOTE_PREFS.includes(raw.remotePref as RemotePref)
      ? (raw.remotePref as RemotePref)
      : d.remotePref,
    matchFloor: intIn(raw.matchFloor, 0, 100, d.matchFloor),
    dailyCap: intIn(raw.dailyCap, 0, 50, d.dailyCap),
    sources: stringList(raw.sources),
    excludedCompanies: stringList(raw.excludedCompanies),
    autopilotEnabled: raw.autopilotEnabled === true,
    experienceLevels: stringList(raw.experienceLevels),
    jobTypes: stringList(raw.jobTypes),
    industries: stringList(raw.industries),
    locationPrefs: locationPrefList(raw.locationPrefs),
    radiusKm: optionalInt(raw.radiusKm),
    minSalary: optionalInt(raw.minSalary),
    salaryCurrency:
      typeof raw.salaryCurrency === 'string' && raw.salaryCurrency ? raw.salaryCurrency : 'USD',
  };
  if (raw.updatedAt) prefs.updatedAt = raw.updatedAt;
  return prefs;
}

/** A role removed elsewhere: fall back to the main search and retry once. */
async function withActiveRole<T>(run: (path: (p: string) => string) => Promise<T>): Promise<T> {
  try {
    return await run(withRoleQuery);
  } catch (err) {
    if (activeRoleId() && err instanceof Error && /role not found/i.test(err.message)) {
      setActiveRole(null);
      return run((p) => p);
    }
    throw err;
  }
}

export async function getApplyPreferences(): Promise<ApplyPreferences> {
  return withActiveRole(async (path) => {
    const res = await request<{ preferences: ApplyPreferences }>(
      path('/api/jobs/apply-preferences'),
    );
    return normalizeApplyPreferences(res?.preferences);
  });
}

export async function saveApplyPreferences(
  prefs: Partial<ApplyPreferences>,
): Promise<ApplyPreferences> {
  return withActiveRole(async (path) => {
    const res = await request<{ preferences: ApplyPreferences }>(
      path('/api/jobs/apply-preferences'),
      {
        method: 'PUT',
        body: JSON.stringify(prefs),
      },
    );
    if (!res) throw new Error('Save failed');
    return normalizeApplyPreferences(res.preferences);
  });
}

// --- Review deck ---

export async function fetchReviewDeck(resumeId: string, limit = 10): Promise<ReviewCard[]> {
  if (isLocalId(resumeId)) return [];
  return withActiveRole(async (path) => {
    const res = await request<{ cards: ReviewCard[] }>(
      path(`/api/jobs/review?resumeId=${encodeURIComponent(resumeId)}&limit=${limit}`),
    );
    return res?.cards ?? [];
  });
}

/**
 * An approval's outcome: `queued` only when AI Apply took a run. With
 * `skipReason` the role was saved but not queued (not-authorized-country,
 * no-sponsorship, clearance-required, citizenship-required,
 * eligibility-unchecked).
 */
export interface ReviewDecisionResult {
  application: Application | null;
  queued: boolean;
  skipReason?: string;
}

export async function submitReviewDecision(
  jobId: string,
  decision: ReviewDecisionKind,
  reason?: string,
  queueAiApply?: boolean,
  /** The résumé the deck scored against; a decline learns its gaps from it. */
  resumeId?: string,
): Promise<ReviewDecisionResult | null> {
  if (isLocalId(jobId)) return null;
  const res = await request<{
    decision: string;
    application?: Application;
    run?: unknown;
    skipReason?: string;
  }>('/api/jobs/review/decision', {
    method: 'POST',
    body: JSON.stringify({
      jobId,
      decision,
      reason,
      queueAiApply,
      ...(resumeId && !isLocalId(resumeId) ? { resumeId } : {}),
      ...(activeRoleId() ? { roleId: activeRoleId() } : {}),
    }),
  });
  if (res?.application) notifyApplicationsChanged();
  return {
    application: res?.application ?? null,
    queued: Boolean(res?.run),
    ...(typeof res?.skipReason === 'string' && res.skipReason
      ? { skipReason: res.skipReason }
      : {}),
  };
}

// --- Application kit + assisted apply ---

interface KitReadinessItem {
  key: string;
  label: string;
  status: 'ready' | 'missing' | 'stale';
}

export interface KitReadiness {
  items: KitReadinessItem[];
  ready: number;
  total: number;
  percent: number;
}

export async function buildApplicationKit(
  applicationId: string,
  input: { resumeVariantId?: string; coverLetterId?: string; answerIds?: string[] },
): Promise<{ application: Application; readiness: KitReadiness }> {
  if (isLocalId(applicationId)) throw new Error('not found');
  const body = {
    ...input,
    ...(input.resumeVariantId && isLocalId(input.resumeVariantId)
      ? { resumeVariantId: undefined }
      : {}),
    ...(input.coverLetterId && isLocalId(input.coverLetterId) ? { coverLetterId: undefined } : {}),
    ...(input.answerIds ? { answerIds: input.answerIds.filter((id) => !isLocalId(id)) } : {}),
  };
  if (body.resumeVariantId === undefined) {
    delete (body as { resumeVariantId?: string }).resumeVariantId;
  }
  if (body.coverLetterId === undefined) delete (body as { coverLetterId?: string }).coverLetterId;
  const res = await request<{ application: Application; readiness: KitReadiness }>(
    `/api/jobs/applications/${encodeURIComponent(applicationId)}/kit`,
    {
      method: 'POST',
      body: JSON.stringify(body),
    },
  );
  if (!res) throw new Error('Kit build failed');
  return res;
}

export async function submitApplication(
  applicationId: string,
): Promise<{ application: Application; applyUrl: string; creditsBalance: number }> {
  if (isLocalId(applicationId)) throw new Error('not found');
  const res = await request<{ application: Application; applyUrl: string; creditsBalance: number }>(
    `/api/jobs/applications/${encodeURIComponent(applicationId)}/submit`,
    { method: 'POST' },
  );
  if (!res) throw new Error('Submit failed');
  return res;
}

export async function listMailThreads(
  opts: {
    q?: string;
    label?: string;
    limit?: number;
    offset?: number;
    folder?: MailFolder;
    unread?: boolean;
    application?: string;
    from?: string;
    signal?: AbortSignal;
  } = {},
): Promise<{ threads: EmailThread[]; total: number; unread: number }> {
  const qs = new URLSearchParams();
  if (opts.q) qs.set('q', opts.q);
  if (opts.label) qs.set('label', opts.label);
  if (opts.folder && opts.folder !== 'inbox') qs.set('folder', opts.folder);
  if (opts.unread) qs.set('unread', '1');
  if (opts.application) qs.set('application', opts.application);
  if (opts.from) qs.set('from', opts.from);
  if (opts.limit != null) qs.set('limit', String(opts.limit));
  if (opts.offset) qs.set('offset', String(opts.offset));
  const suffix = qs.size > 0 ? `?${qs}` : '';
  const res = await request<{ threads: EmailThread[]; total: number; unread: number }>(
    `/api/jobs/mail/threads${suffix}`,
    opts.signal ? { signal: opts.signal } : {},
  );
  return { threads: res?.threads ?? [], total: res?.total ?? 0, unread: res?.unread ?? 0 };
}

export async function replyMailThread(id: string, body: string): Promise<EmailMessage> {
  const res = await request<{ message: EmailMessage }>(
    `/api/jobs/mail/threads/${encodeURIComponent(id)}/reply`,
    {
      method: 'POST',
      body: JSON.stringify({ body }),
    },
  );
  if (!res) throw new Error('Reply failed');
  return res.message;
}

export async function sendMail(payload: {
  to: string;
  subject: string;
  body: string;
  jobId?: string;
  applicationId?: string;
}): Promise<{ thread: EmailThread; message: EmailMessage }> {
  const res = await request<{ thread: EmailThread; message: EmailMessage }>('/api/jobs/mail/send', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (!res) throw new Error('Send failed');
  return res;
}

export async function markMailThreadRead(id: string): Promise<number> {
  const res = await request<{ updated: number }>(
    `/api/jobs/mail/threads/${encodeURIComponent(id)}/read`,
    {
      method: 'POST',
    },
  );
  return res?.updated ?? 0;
}

export async function markAllMailRead(): Promise<number> {
  const res = await request<{ updated: number }>('/api/jobs/mail/read-all', { method: 'POST' });
  return res?.updated ?? 0;
}

export async function getMailThread(
  id: string,
): Promise<{ thread: EmailThread; messages: EmailMessage[] }> {
  const res = await request<{ thread: EmailThread; messages: EmailMessage[] }>(
    `/api/jobs/mail/threads/${encodeURIComponent(id)}`,
  );
  if (!res) throw new Error('Thread not found');
  return res;
}

export interface FirstPartyMessageThread {
  id: string;
  applicationId: string;
  organizationId: string;
  organizationName: string;
  catalogJobId?: string;
  jobTitle: string;
  subject: string;
  lastMessage: string;
  lastMessageAt: string;
  unreadCount: number;
}

export interface FirstPartyMessage {
  id: string;
  threadId: string;
  senderProfileId?: string;
  direction: 'employer' | 'candidate';
  body: string;
  deliveryStatus: string;
  providerId?: string;
  readAt?: string;
  createdAt: string;
}

export async function listFirstPartyMessageThreads(
  opts: { q?: string; limit?: number; offset?: number } = {},
): Promise<{
  threads: FirstPartyMessageThread[];
  total: number;
  unread: number;
  limit: number;
  offset: number;
}> {
  const qs = new URLSearchParams();
  if (opts.q) qs.set('q', opts.q);
  if (opts.limit != null) qs.set('limit', String(opts.limit));
  if (opts.offset) qs.set('offset', String(opts.offset));
  const suffix = qs.size > 0 ? `?${qs}` : '';
  const res = await request<{
    threads: FirstPartyMessageThread[];
    total: number;
    unread: number;
    limit: number;
    offset: number;
  }>(`/api/jobs/first-party/messages${suffix}`);
  return {
    threads: res?.threads ?? [],
    total: res?.total ?? 0,
    unread: res?.unread ?? 0,
    limit: res?.limit ?? opts.limit ?? 30,
    offset: res?.offset ?? opts.offset ?? 0,
  };
}

export async function getFirstPartyMessageThread(id: string): Promise<{
  thread: FirstPartyMessageThread & { messages: FirstPartyMessage[] };
}> {
  const res = await request<{
    thread: FirstPartyMessageThread & { messages: FirstPartyMessage[] };
  }>(`/api/jobs/first-party/messages/${encodeURIComponent(id)}`);
  if (!res) throw new Error('Conversation not found');
  return res;
}

export async function markFirstPartyMessageThreadRead(id: string): Promise<number> {
  const res = await request<{ updated: number }>(
    `/api/jobs/first-party/messages/${encodeURIComponent(id)}/read`,
    { method: 'POST' },
  );
  return res?.updated ?? 0;
}

export async function markAllFirstPartyMessageThreadsRead(): Promise<number> {
  let offset = 0;
  let total: number;
  let updated = 0;
  do {
    const page = await listFirstPartyMessageThreads({ limit: 100, offset });
    total = page.total;
    const results = await Promise.allSettled(
      page.threads
        .filter((thread) => thread.unreadCount > 0)
        .map((thread) => markFirstPartyMessageThreadRead(thread.id)),
    );
    if (results.some((result) => result.status === 'rejected')) {
      throw new Error('Some employer conversations could not be marked read');
    }
    updated += results.reduce(
      (sum, result) => sum + (result.status === 'fulfilled' ? result.value : 0),
      0,
    );
    if (page.threads.length === 0) break;
    offset += page.threads.length;
  } while (offset < total);
  return updated;
}

export async function replyFirstPartyApplication(
  applicationId: string,
  body: string,
  idempotencyKey: string,
): Promise<{ message: FirstPartyMessage; created: boolean }> {
  if (isLocalId(applicationId)) throw new Error('not found');
  const res = await request<{ message: FirstPartyMessage; created: boolean }>(
    `/api/jobs/applications/${encodeURIComponent(applicationId)}/messages/reply`,
    {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({ body, idempotencyKey }),
    },
  );
  if (!res) throw new Error('Reply failed');
  return res;
}

// --- Interview requests detected from apply mail ---

export async function listInterviewEvents(includeClosed = false): Promise<InterviewEvent[]> {
  const suffix = includeClosed ? '?includeClosed=true' : '';
  const res = await request<{ interviewEvents: InterviewEvent[] }>(
    `/api/jobs/interview-events${suffix}`,
  );
  if (!Array.isArray(res?.interviewEvents)) throw new Error('Interview requests are unavailable');
  return res.interviewEvents;
}

/** `reopen` puts a handled or dismissed event back: scheduled when it has a time, else awaiting a reply. */
export async function updateInterviewEvent(
  id: string,
  action: 'complete' | 'dismiss' | 'reopen',
): Promise<InterviewEvent> {
  const res = await request<{ interviewEvent: InterviewEvent }>(
    `/api/jobs/interview-events/${encodeURIComponent(id)}/${action}`,
    { method: 'POST' },
  );
  if (!res) throw new Error('Interview update failed');
  return res.interviewEvent;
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

// --- Feature access ---

/** Why a Jobs feature is or is not open to this viewer (`GET /api/jobs/access`). */
export type JobsFeatureState = 'granted' | 'upgrade' | 'unavailable' | 'signin';

const FEATURE_STATES: ReadonlySet<string> = new Set([
  'granted',
  'upgrade',
  'unavailable',
  'signin',
]);

/** The server's verdict for one feature; null when it could not be read. */
export async function getJobsFeatureState(
  feature: 'ai_resume' | 'auto_apply' | 'resumes' | 'jobtrace',
): Promise<JobsFeatureState | null> {
  const res = await request<{ features?: Record<string, { state?: unknown }> }>(
    '/api/jobs/access',
  ).catch(() => null);
  const state = res?.features?.[feature]?.state;
  return typeof state === 'string' && FEATURE_STATES.has(state)
    ? (state as JobsFeatureState)
    : null;
}

// --- Credits ---

/** `GET /api/jobs/credits` — the only source of the application-credit balance. */
export interface JobsCredits {
  /** Total credits, including credits held by open runs. */
  balance: number;
  availableBalance: number;
  reserved: number;
  /** Staff and unlimited plans: no balance applies. */
  unlimited: boolean;
  /** Credits granted each month on the current plan; null when the server omits it. */
  monthlyAllowance: number | null;
  ledger: CreditLedgerEntry[];
  ledgerUnavailable: boolean;
}

export async function getCredits(applicationId?: string): Promise<JobsCredits> {
  const path = applicationId
    ? `/api/jobs/credits?applicationId=${encodeURIComponent(applicationId)}`
    : '/api/jobs/credits';
  const res = await request<{
    balance?: unknown;
    availableBalance?: unknown;
    reserved?: unknown;
    unlimited?: unknown;
    monthlyAllowance?: unknown;
    ledger?: unknown;
    ledgerUnavailable?: unknown;
  }>(path);
  if (!res) throw new Error('Credits unavailable');
  const raw = typeof res.balance === 'number' && Number.isFinite(res.balance) ? res.balance : 0;
  const unlimited = res.unlimited === true;
  return {
    // Infinity, not 0, so a caller that only checks `balance === 0` never blocks staff.
    balance: unlimited ? Number.POSITIVE_INFINITY : raw,
    availableBalance: unlimited
      ? Number.POSITIVE_INFINITY
      : typeof res.availableBalance === 'number' && Number.isFinite(res.availableBalance)
        ? res.availableBalance
        : raw,
    reserved: typeof res.reserved === 'number' && Number.isFinite(res.reserved) ? res.reserved : 0,
    unlimited,
    monthlyAllowance:
      typeof res.monthlyAllowance === 'number' && Number.isFinite(res.monthlyAllowance)
        ? res.monthlyAllowance
        : null,
    ledger: Array.isArray(res.ledger) ? (res.ledger as CreditLedgerEntry[]) : [],
    ledgerUnavailable: res.ledgerUnavailable === true,
  };
}

// --- Inbox ---

export async function listInbox(
  opts: { q?: string; limit?: number; offset?: number; source?: 'updates' } = {},
): Promise<{
  notifications: JobsNotification[];
  unread: number;
  unreadUpdates: number | undefined;
  hasMore: boolean;
  offset: number;
}> {
  const qs = new URLSearchParams();
  if (opts.q) qs.set('q', opts.q);
  if (opts.limit != null) qs.set('limit', String(opts.limit));
  if (opts.offset) qs.set('offset', String(opts.offset));
  if (opts.source) qs.set('source', opts.source);
  const res = await request<{
    notifications: JobsNotification[];
    unread: number;
    unreadUpdates?: number;
    hasMore?: boolean;
    offset?: number;
  }>(`/api/jobs/inbox${qs.size > 0 ? `?${qs}` : ''}`);
  return {
    notifications: res?.notifications ?? [],
    unread: res?.unread ?? 0,
    unreadUpdates: res?.unreadUpdates,
    hasMore: res?.hasMore ?? false,
    offset: res?.offset ?? opts.offset ?? 0,
  };
}

export async function markInboxRead(id: number): Promise<void> {
  await request(`/api/jobs/inbox/${encodeURIComponent(String(id))}/read`, { method: 'POST' });
}

export async function markAllInboxRead(): Promise<void> {
  await request('/api/jobs/inbox/read-all', { method: 'POST' });
}

export interface CandidateInboxActivity {
  unread: number;
  /** Every notification up to this ID is in `unread`; 0 when there are none. */
  newestNotificationId: number;
}

export async function getCandidateInboxActivity(): Promise<CandidateInboxActivity> {
  // Read before the threads: a message is stored no later than its
  // notification, so the counts below cover every ID this read returned.
  const updates = await request<{
    notifications: JobsNotification[];
    unread: number;
    unreadUpdates?: number;
  }>('/api/jobs/inbox?limit=1');
  const [mail, firstParty] = await Promise.all([
    request<{ threads: EmailThread[]; total: number; unread: number }>(
      '/api/jobs/mail/threads?limit=1',
    ),
    request<{
      threads: FirstPartyMessageThread[];
      total: number;
      unread: number;
      limit: number;
      offset: number;
    }>('/api/jobs/first-party/messages?limit=1'),
  ]);
  if (!updates || !mail || !firstParty) throw new Error('Inbox activity is unavailable');
  const updateUnread =
    updates.unreadUpdates ??
    updates.notifications.filter(
      (notification) =>
        !(
          (notification.kind === 'email_reply' || notification.kind === 'interview_request') &&
          notification.body.split('\n').some((line) => line.trim().startsWith('mail-thread:'))
        ) && !notification.readAt,
    ).length;
  return {
    unread: updateUnread + mail.unread + firstParty.unread,
    newestNotificationId: updates.notifications[0]?.id ?? 0,
  };
}

export async function getCandidateInboxUnread(): Promise<number> {
  return (await getCandidateInboxActivity()).unread;
}
