import type { ApplicationCapture } from './applicationCapture';
import type { MatchScorerVersion } from './boardRankingTypes';
import type { ApplicationLeadFields } from './applicationLeadTypes';
import type { RoleCategory } from './roleTaxonomy';

export type {
  ApplicationLeadFields,
  ApplicationLeadSource,
  ApplicationPriority,
} from './applicationLeadTypes';
export type {
  ApplicantProfile,
  ApplicantVaultFields,
  ProfileCertification,
  ProfileLanguage,
} from './applicantProfileTypes';
export type { ApplyPreferences, LocationPref, RemotePref, WorkMode } from './applyPreferencesTypes';
export type { MatchScorerVersion } from './boardRankingTypes';
export type {
  Answer,
  AnswerCategory,
  CoverLetter,
  CreditLedgerEntry,
  EmailMessage,
  EmailThread,
  InterviewEvent,
  JobsNotification,
  MailFolder,
  ReviewDecisionKind,
} from './messagingTypes';

export interface JobEvent {
  id: number;
  jobId: string;
  kind: 'first_seen' | 'updated' | 'reposted' | 'disappeared' | 'resurrected';
  occurredAt: string;
  payload?: Record<string, unknown>;
}

export interface JobSummary {
  applicationEligibility?: {
    category: 'current' | 'evergreen' | 'old' | 'very_old' | 'closed' | 'unverified' | 'unknown';
    canApply: boolean;
    reason: string;
  };
  id: string;
  companyId: string;
  companyName: string;
  companySlug: string;
  source: string;
  title: string;
  /** The server's tech role category (`roles.Classify`); every served posting has one. */
  roleCategory?: RoleCategory;
  location: string;
  country?: string;
  remote: boolean;
  department: string;
  workMode?: 'remote' | 'hybrid' | 'on_site' | string;
  employmentType?: 'full_time' | 'part_time' | 'contract' | 'temporary' | 'internship' | string;
  contractType?: 'w2' | 'c2c' | '1099' | 'contract_to_hire' | 'freelance' | 'fractional' | string;
  seniority?: string;
  salaryMin?: number;
  salaryMax?: number;
  salaryCurrency?: string;
  /**
   * Pay as the posting stated it. `salaryMin/Max` are annualized (an hourly
   * $40 arrives as 83,200); when the API sends the stated unit, UI shows the
   * stated rate in that unit instead.
   */
  compUnit?: 'year' | 'month' | 'week' | 'day' | 'hour' | string;
  compMin?: number;
  compMax?: number;
  sponsorship?: boolean;
  sponsorshipDetails?: string;
  isCanonical?: boolean;
  canonicalJobId?: string;
  sourceCount?: number;
  topSources?: string[] | undefined;
  isPersonal?: boolean;
  benefits?: string[];
  industry?: string;
  companySize?: string;
  applicationChannel?: 'internal' | 'email' | 'external' | string;
  applyUrl: string;
  applyEmail?: string;
  /** 'gone' closed; 'unverified' its source can no longer confirm it. Neither can be applied to. */
  status: 'active' | 'gone' | 'unverified';
  ghostScore: number;
  /**
   * When the employer published the posting. Absent when the source did not
   * report one — render as unknown, never fall back to firstSeenAt, which is
   * our crawl time.
   */
  postedAt?: string;
  firstSeenAt: string;
  lastSeenAt: string;
  lastChangedAt: string;
  disappearedAt?: string;
  companyLogoUrl: string;
  /**
   * This résumé's stored score for the job. Only present when the request sent
   * a `resumeId`, and only for jobs a scoring pass has already reached — absent
   * means unscored, never zero.
   */
  matchScore?: number;
  matchVerdict?: string;
  /** Scorer behind matchScore: 'lexicon-v1' (keywords) or 'hybrid-v1' (keywords + semantic). */
  matchScorerVersion?: MatchScorerVersion | string;
  /** 'disclosed' when pay is posted; 'missing' where a pay-transparency law expects it. */
  payTransparency?: 'disclosed' | 'missing';
  /** Present when the job has been geocoded. */
  latitude?: number;
  longitude?: number;
  /** Distance from the request origin when nearby (lat/lng/radiusKm) was sent. */
  distanceKm?: number;
}

export interface JobScreeningQuestion {
  id?: string;
  label?: string;
  question?: string;
  prompt?: string;
  type?: 'text' | 'textarea' | 'long_text' | 'boolean' | 'yes_no' | 'select' | string;
  required: boolean;
  options?: string[];
}

export interface JobDetail extends JobSummary {
  contentHash: string;
  description: string;
  screeningQuestions?: JobScreeningQuestion[];
  events: JobEvent[];
  /**
   * Canonical lowercase lexicon tokens stored on the row by ingest enrichment
   * ('golang' is normalized to 'go'). Absent on rows enriched before the column
   * existed, so treat empty as "unknown", not "no skills".
   */
  skills?: string[];
  /** Taxonomy bucket from linearml-pad; empty when below the write threshold. */
  role?: string;
  /**
   * Provenance for the salary fields: the employer stated them ('posting') or a
   * user reported them ('extension'). Never a model estimate — inferred bands
   * arrive separately so the two are never confused.
   */
  compSource?: 'posting' | 'extension' | string;
  /** Known boards and aggregators where this job was found. */
  sources?: JobSourceListing[] | undefined;
  /**
   * The source may not be republished: `description` is an excerpt and the
   * full posting lives at `linkOutUrl`.
   */
  linkOut?: boolean;
  linkOutUrl?: string;
  /** Posting-health, scam and user_reported flags that raise ghostScore. */
  riskFlags?: string[];
}

interface JobSourceListing {
  source: string;
  sourceName: string;
  applyUrl: string;
  isDirectAts: boolean;
  firstSeenAt: string;
  lastSeenAt: string;
}

export type FetchJobReason = 'not_found' | 'network' | 'server';

export type FetchJobResult = { ok: true; job: JobDetail } | { ok: false; reason: FetchJobReason };

export type ApplicationStatus =
  | 'tentative'
  | 'saved'
  | 'in_progress'
  | 'applied'
  | 'interviewing'
  | 'offer'
  | 'accepted'
  | 'rejected'
  | 'withdrawn'
  | 'no_response';

type ApplyMethod = 'assisted' | 'external' | 'manual' | 'email' | 'internal' | 'ai' | '';

export interface Application extends ApplicationLeadFields, ApplicationCapture {
  historyReason?: 'archived' | 'old' | 'closed';
  captureSource?: string;
  forwardedEmail?: { sender: string; subject: string; date: string; messageId: number };
  pipelineActivityAt?: string;
  id: string;
  jobId: string;
  status: ApplicationStatus;
  notes: string;
  resumeId: string | null;
  resumeVariantId: string | null;
  submittedRunId?: string;
  coverLetterId?: string | null;
  kitReady?: boolean;
  applyMethod?: ApplyMethod;
  answersSnapshot?: unknown;
  sourceUrl?: string;
  canonicalUrl?: string;
  atsProvider?: string;
  externalJobId?: string;
  capturedLocation?: string;
  capturedDescription?: string;
  /** A list row without its posting text or saved answers; `getApplication` has them. */
  detailOmitted?: boolean;
  jobTitle: string;
  jobCompany: string;
  job: JobSummary | null;
  appliedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ApplicationPatch extends ApplicationLeadFields {
  archived?: boolean;
  status?: ApplicationStatus;
  notes?: string;
  resumeId?: string | null;
  resumeVariantId?: string | null;
  expectedUpdatedAt?: string;
}

/**
 * One stated requirement and whether the résumé evidences it. Coverage is always
 * decided from literal surface forms server-side — never by asking a model
 * whether a résumé "matches".
 */
export interface JobRequirementVerdict {
  label: string;
  kind:
    | 'skill'
    | 'experience'
    | 'education'
    | 'certification'
    | 'domain'
    | 'leadership'
    | 'clearance'
    | 'other';
  required: boolean;
  covered: boolean;
  /**
   * `literal` — an alias appeared verbatim in the résumé.
   * `paraphrase` — an embedding pass judged it covered without a literal hit.
   * `unevaluable` — no searchable surface form ("8+ years of experience"), so it
   * is neither a hit nor a real gap and must not be rendered as one.
   */
  basis: 'literal' | 'paraphrase' | 'unevaluable';
  evidence?: string;
}

export interface JobMatch {
  score: number;
  skillScore?: number;
  roleScore?: number;
  /** 0-100 cosine contribution from job embeddings; absent when lexicon-only. */
  vectorScore?: number;
  lexiconScore?: number;
  scorerVersion?: MatchScorerVersion | string;
  matchedSkills: string[];
  matchedRoleTerms?: string[];
  missingSkills: string[];
  resumeOnlySkills?: string[];
  verdict?: string;
  summary?: string;
  confidence?: 'low' | 'medium' | 'high';
  requirementCount?: number;
  recommendations?: string[];
  whyItFits?: string;
  /** Points the candidate's rejection patterns took off `score`. */
  rejectionPenalty?: number;
  /** The rejection patterns (job-title families, skills) this job matched. */
  rejectionMatches?: string[];
  /**
   * Per-requirement breakdown behind the score. Additive: it explains which of
   * the posting's stated asks are evidenced without altering `score`, so the
   * ring and the checklist answer different questions and cannot contradict.
   * Absent when the posting carried no parseable requirements.
   */
  requirements?: JobRequirementVerdict[];
}

export type MatchMap = Record<string, JobMatch>;

export type JobsResult<T> = { ok: true; data: T } | { ok: false; status: number; error: string };
