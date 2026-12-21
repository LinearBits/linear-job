import type { ApplicationCapture } from './applicationCapture';
import type { BoardEligibility, MatchCoverage, MatchScorerVersion } from './boardRankingTypes';
import type { ApplicationLeadFields } from './applicationLeadTypes';
import type { RoleCategory } from './roleTaxonomy';

export type * from './applicationLeadTypes';
export type * from './applicantProfileTypes';
export type * from './applyPreferencesTypes';
export type * from './boardRankingTypes';

/** Public employer profile for the company popover (board → canonical). */
export interface CompanyProfile {
  id: string;
  boardId: string;
  slug: string;
  name: string;
  logoUrl: string;
  websiteUrl: string;
  careersUrl: string;
  linkedinUrl: string;
  shortDescription: string;
  industry: string;
  employeeRange: string;
  hqCity: string;
  hqRegion: string;
  hqCountry: string;
  domain: string;
  enrichmentStatus: string;
  activeJobCount: number;
  resolved: boolean;
}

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
  /** Statistical market salary benchmark percentiles. */
  salaryBenchmark?: SalaryBenchmark | undefined;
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

interface SalaryBenchmark {
  p25?: number;
  median?: number;
  p75?: number;
  currency?: string;
  sampleCount: number;
  verdict?: 'top_percentile' | 'above_median' | 'at_market' | 'below_median' | string;
}

/** Per-option tallies for filter sidebar facets (filter-aware / disjunctive). */
type JobFacetCounts = {
  sources?: Record<string, number>;
  departments?: Record<string, number>;
  workModes?: Record<string, number>;
  employmentTypes?: Record<string, number>;
  contractTypes?: Record<string, number>;
  seniorities?: Record<string, number>;
  salaryCurrencies?: Record<string, number>;
  benefits?: Record<string, number>;
  industries?: Record<string, number>;
  companySizes?: Record<string, number>;
  applicationChannels?: Record<string, number>;
  payTransparency?: Record<string, number>;
};

export interface JobsPage {
  jobs: JobSummary[];
  total: number;
  limit: number;
  offset: number;
  facets?: {
    sources: string[];
    departments: string[];
    workModes: string[];
    employmentTypes: string[];
    contractTypes?: string[];
    seniorities: string[];
    salaryCurrencies: string[];
    benefits: string[];
    industries: string[];
    companySizes: string[];
    applicationChannels: string[];
    payTransparency?: string[];
    counts?: JobFacetCounts;
  };
  /** Keyset cursor for the next page; absent on the last page. */
  nextCursor?: string;
  matchCoverage?: MatchCoverage;
  eligibility?: BoardEligibility;
  /** Postings per role category for the current filters minus `role`. */
  roleCounts?: Partial<Record<RoleCategory, number>>;
  error?: string;
  preview?: boolean;
}

export interface JobSearchQuery {
  q?: string;
  /**
   * Server-side tech role filter: postings in any of these categories. Sent as
   * `role=a,b`; saved searches store it under this name.
   */
  roles?: RoleCategory[];
  /** Canonical country derived from the posting's free-text location. */
  country?: string;
  company?: string;
  remote?: 'true' | 'false' | '';
  status?: 'active' | 'gone' | 'unverified' | '';
  source?: string;
  location?: string;
  department?: string;
  workMode?: 'remote' | 'hybrid' | 'on_site' | '';
  employmentType?: string;
  employmentTypes?: string[];
  contractTypes?: string[];
  payPeriod?: 'year' | 'hour' | '';
  payUnit?: 'hour' | 'day' | 'week' | 'month' | 'year' | '';
  seniority?: string;
  salaryMin?: number;
  salaryMax?: number;
  salaryCurrency?: string;
  /** 'not_false' hides roles known not to sponsor; unset follows the vault. */
  sponsorship?: 'true' | 'false' | 'not_false' | 'any' | '';
  /** Unset: the vault's eligibility defaults apply; false turns them off. */
  eligibleOnly?: boolean;
  excludeClearance?: boolean;
  payTransparency?: 'disclosed' | '';
  benefits?: string[];
  industry?: string;
  companySize?: string;
  applicationChannel?: 'internal' | 'email' | 'external' | '';
  postedWithinDays?: 1 | 3 | 7 | 14 | 30;
  postedWithinHours?: 1 | 2 | 4 | 12 | 24;
  excludedCompanies?: string[];
  excludedSkills?: string[];
  changedWithinDays?: 1 | 3 | 7 | 30;
  ghostRisk?: 'fresh' | 'aging' | 'stale' | '';
  sort?: 'relevance' | 'fresh' | 'ghost' | 'company' | 'posted' | 'salary' | 'match' | 'distance';
  /**
   * Resume whose persisted scores back `matchFloor` and `sort: 'match'`. The
   * server owner-checks it, so sending it makes the otherwise-public browse
   * read require a session — only send one the signed-in user owns.
   */
  resumeId?: string;
  /** 0-100. Rejected by the server unless `resumeId` is sent alongside it. */
  matchFloor?: number;
  /**
   * Keeps jobs carrying at least one of these skills. The server normalizes
   * each token to the canonical lexicon form, so 'golang' and 'Go' both match
   * jobs stored as 'go'.
   */
  skills?: string[];
  /** Nearby origin + radius (km). Ungeocoded rows may still match `location` text. */
  lat?: number;
  lng?: number;
  radiusKm?: number;
  /** Include remote roles eligible for the chosen location/country (default true unless non-remote workMode is active). */
  includeRemote?: boolean | undefined;
  limit?: number;
  offset?: number;
  /** A page's nextCursor; takes precedence over offset. */
  cursor?: string;
}

/**
 * One typeahead row from GET /api/jobs/suggest. `kind` decides how a pick is
 * applied: a company filters the board by `companySlug`, a title or skill
 * becomes the free-text query.
 */
export interface JobSearchSuggestion {
  kind: 'company' | 'title' | 'skill';
  label: string;
  companySlug?: string;
}

export interface JobSearchSuggestions {
  suggestions: JobSearchSuggestion[];
}

/** GET /api/jobs/match-count — board-wide, not a tally of a loaded page. */
export interface JobMatchCount {
  resumeId: string;
  minScore: number;
  count: number;
}

export interface JobStats {
  preview?: true;
  newToday: number;
  updatedToday: number;
  activeTotal: number;
  highGhost: number;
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
  captureSource?: string;
  forwardedEmail?: { sender: string; subject: string; date: string; messageId: number };
  pipelineActivityAt?: string;
  id: string;
  jobId: string;
  status: ApplicationStatus;
  notes: string;
  resumeId: string | null;
  resumeVariantId: string | null;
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

/** GET /api/jobs/matches — catalog-ranked hybrid matches for ResumeLab. */
export interface ResumeJobMatchRow {
  job: JobSummary;
  match: JobMatch;
}

export interface ResumeMatchesPage {
  resumeId: string;
  scoring: 'ready' | 'pending';
  matches: ResumeJobMatchRow[];
}

export type JobsResult<T> = { ok: true; data: T } | { ok: false; status: number; error: string };

// --- Assisted Auto-Apply (ApplicantProfile: applicantProfileTypes.ts) ---

export interface EmailThread {
  id: string;
  applicationId?: string;
  jobId?: string;
  subject: string;
  counterpart: string;
  /** The counterpart's display name from their newest message (thread list only). */
  counterpartName?: string;
  lastMessageAt: string;
  createdAt: string;
  /** Populated only by the thread list; the single-thread read returns 0. */
  unreadCount: number;
  /** The candidate's tag when set, else the newest inbound message's category. */
  label?: string | undefined;
  /** `user` when the candidate tagged the thread, `auto` for the classifier. */
  labelSource?: 'user' | 'auto' | undefined;
  /** Opening text of the newest inbound message (thread list only). */
  preview?: string;
  archived?: boolean;
  /** Pinned by the candidate; shows under Starred in any folder. */
  starred?: boolean;
  /** Set only while the snooze is in the future; the thread is out of the inbox until then. */
  snoozedUntil?: string | undefined;
  /** In Trash (deleted, restorable). */
  deleted?: boolean;
  /** Who wrote the newest message: `outbound` means the candidate is waiting on a reply. */
  lastDirection?: 'inbound' | 'outbound';
  messageCount?: number;
  /** The linked application's snapshot, when the thread is linked to one. */
  jobTitle?: string;
  jobCompany?: string;
  applicationStatus?: string;
}

/** Inbox folders the thread list can show. */
export type MailFolder =
  | 'inbox'
  | 'starred'
  | 'snoozed'
  | 'awaiting'
  | 'sent'
  | 'archived'
  | 'trash'
  /** Every thread that is not in Trash (used per application). */
  | 'all';

/** Classifier output. Unlabeled ('' / absent) is the normal state, not an error. */
type EmailLabel = 'rejection' | 'interview' | 'offer' | 'recruiter' | 'auto_reply' | 'other';

export interface EmailMessage {
  id: number;
  threadId: string;
  direction: 'inbound' | 'outbound';
  providerId?: string;
  fromAddress: string;
  /** Display name from the inbound From header, when the sender gave one. */
  fromName?: string;
  toAddresses: string[];
  subject: string;
  bodyText: string;
  bodyHtml?: string;
  label?: EmailLabel | (string & {});
  readAt?: string;
  receivedAt: string;
  deliveryStatus?: 'bounced' | 'complained' | 'delayed' | 'sent' | 'delivered' | 'failed' | string;
  deliveryError?: string;
}

type InterviewEventStatus = 'action_required' | 'scheduled' | 'completed' | 'dismissed';

/** Candidate interview activity from apply-mail detection or first-party employer scheduling. */
export interface InterviewEvent {
  id: string;
  source?: 'apply_mail' | 'first_party';
  sourceMessageId?: number;
  threadId: string;
  applicationId?: string;
  jobId?: string;
  status: InterviewEventStatus;
  title: string;
  counterpart: string;
  summary: string;
  confidence: number;
  startsAt?: string;
  endsAt?: string;
  timezone?: string;
  location?: string;
  actionUrl?: string;
  createdAt: string;
  updatedAt: string;
}

export type AnswerCategory =
  'general' | 'work_auth' | 'compensation' | 'relocation' | 'motivation' | 'eeo';

export interface Answer {
  id: string;
  category: AnswerCategory;
  question: string;
  answer: string;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CoverLetter {
  id: string;
  jobId?: string | null;
  title: string;
  jobTitle?: string;
  jobCompany?: string;
  body: string;
  tone: string;
  source: 'ai' | 'manual';
  model?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReviewCard {
  job: JobSummary;
  match: JobMatch;
}

export type ReviewDecisionKind = 'apply' | 'skip' | 'decline';

export interface JobsNotification {
  id: number;
  kind: string;
  title: string;
  body: string;
  jobId?: string | null;
  applicationId?: string | null;
  readAt?: string | null;
  createdAt: string;
}

export interface CreditLedgerEntry {
  id: number;
  delta: number;
  reason: string;
  refId?: string;
  createdAt: string;
}
