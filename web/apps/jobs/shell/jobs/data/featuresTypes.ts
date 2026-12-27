export interface CountryFacetItem {
  country: string;
  count: number;
}

export interface JobBookmarkItem {
  id: string;
  jobId: string;
  collection: string;
  note: string;
  priority: number;
  title?: string;
  companyName?: string;
  companySlug?: string;
  companyLogoUrl?: string;
  location?: string;
  remote?: boolean;
  jobStatus?: string;
  applyUrl?: string;
  salaryMin?: number;
  salaryMax?: number;
  salaryCurrency?: string;
  roleCategory?: string;
  createdAt: string;
  updatedAt: string;
}

export interface JobMuteItem {
  id: string;
  kind: 'job' | 'company' | 'keyword';
  targetId?: string;
  targetValue?: string;
  reason?: string;
  createdAt: string;
}

export interface JobSourceSighting {
  id: number;
  canonicalJobId: string;
  sourceJobId: string;
  source: string;
  companyName: string;
  externalId: string;
  applyUrl: string;
  jobStatus: string;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface SimilarJobItem {
  id: string;
  companyId: string;
  companyName: string;
  companySlug: string;
  companyAtsProvider: string;
  companyLogoUrl?: string;
  title: string;
  location: string;
  remote: boolean;
  department: string;
  roleCategory: string;
  seniority: string;
  salaryMin?: number;
  salaryMax?: number;
  salaryCurrency?: string;
  applyUrl: string;
  ghostScore: number;
  skills: string[];
  postedAt?: string;
  firstSeenAt: string;
}

export interface SavedSearchFeedConfig {
  id: string;
  feedToken?: string;
  webhookUrl?: string;
  jsonFeedUrl?: string;
  rssFeedUrl?: string;
}

interface JobSignalFactor {
  key: string;
  label: string;
  impact: number;
  detail: string;
}

export interface JobSignalsBreakdown {
  jobId: string;
  ghostScore: number;
  riskTier: 'low' | 'moderate' | 'high';
  freshnessTier: 'hot' | 'fresh' | 'aging' | 'stale' | 'unknown';
  ageDays: number;
  lastSeenHours: number;
  hasSalary: boolean;
  isDirectAts: boolean;
  sourceCount: number;
  repostedCount: number;
  status: string;
  recommendation: string;
  factors: JobSignalFactor[];
}

export interface CompBenchmarkResult {
  roleCategory?: string;
  country?: string;
  seniority?: string;
  currency: string;
  sampleSize: number;
  min: number;
  p25: number;
  p50: number;
  p75: number;
  p90: number;
  max: number;
  offeredAnnual?: number;
  offeredPercentile?: number;
}

interface SponsorshipFlag {
  code: string;
  label: string;
  sentiment: 'positive' | 'restrictive' | 'neutral';
  explanation: string;
}

export interface JobSponsorshipAnalysis {
  jobId: string;
  status: 'yes' | 'no' | 'unspecified';
  details?: string;
  summary: string;
  flags: SponsorshipFlag[];
  usCitizenRequired: boolean;
  clearanceRequired: boolean;
  visaSupport: boolean;
}

export interface ApplicationEventItem {
  id: string;
  applicationId: string;
  kind:
    | 'stage_change'
    | 'status_change'
    | 'note'
    | 'call'
    | 'reminder'
    | 'outreach'
    | 'email'
    | 'milestone'
    | 'kit_built';
  fromStatus?: string;
  toStatus?: string;
  note: string;
  dueAt?: string;
  completedAt?: string;
  createdAt: string;
}

export interface DueReminderItem {
  id: string;
  applicationId: string;
  note: string;
  dueAt?: string;
  createdAt: string;
  jobTitle: string;
  jobCompany: string;
  applicationStatus: string;
}

export interface StaleApplicationNudge {
  applicationId: string;
  jobTitle: string;
  jobCompany: string;
  status: string;
  daysInStage: number;
  stageSince: string;
  updatedAt: string;
  suggestedNote: string;
}

export interface JobOfferRecord {
  id: string;
  applicationId?: string;
  companyName: string;
  roleTitle: string;
  currency: string;
  baseSalary: number;
  annualBonusPct: number;
  signOnBonus: number;
  equityTotal: number;
  equityVestYears: number;
  benefitsAnnual: number;
  ptoDays: number;
  remote: boolean;
  location: string;
  status: 'pending' | 'negotiating' | 'accepted' | 'declined' | 'expired';
  notes: string;
  expiresAt?: string;
  createdAt: string;
  updatedAt: string;
  annualBonusAmount: number;
  annualEquity: number;
  year1TotalComp: number;
  recurringTotalComp: number;
  effectiveHourly: number;
}

export interface PrepChecklistItem {
  id: string;
  label: string;
  done: boolean;
}

export interface InterviewPrepNoteRecord {
  id: string;
  applicationId: string;
  jobCompany?: string;
  jobTitle?: string;
  roundName: string;
  roundType: string;
  scheduledAt?: string;
  interviewers: string;
  questionsAsked: string;
  notes: string;
  rating?: number;
  outcome: 'upcoming' | 'passed' | 'mixed' | 'failed';
  prepChecklist?: PrepChecklistItem[];
  thankYouSentAt?: string;
  recommendedProblemIds?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface SkillGapReport {
  jobId: string;
  resumeId: string;
  readinessPct: number;
  verdict: string;
  confidence: string;
  matchedSkills: string[];
  missingSkills: string[];
  resumeOnlySkills: string[];
  recommendations: string[];
}

export interface CompanyWatchRecord {
  id: string;
  companyId: string;
  companyName?: string;
  companySlug?: string;
  companyLogoUrl?: string;
  roleCategories: string[];
  remoteOnly: boolean;
  keyword: string;
  active: boolean;
  activeJobs: number;
  lastNotifiedAt?: string;
  createdAt: string;
  /** The directory card (employer) the watched board belongs to; set when listed. */
  employerId?: string;
}

interface WeeklyFunnelPoint {
  weekStart: string;
  applied: number;
  interviewing: number;
  offers: number;
  rejected: number;
}

export interface SearchFunnelAnalytics {
  windowDays: number;
  totalTracked: number;
  savedCount: number;
  appliedCount: number;
  interviewCount: number;
  offerCount: number;
  rejectedCount: number;
  withdrawnCount: number;
  activeOffers: number;
  interviewRate: number;
  offerRate: number;
  weeklyActivity: WeeklyFunnelPoint[];
}

export interface CompanySuggestionRecord {
  id: string;
  companyName: string;
  careersUrl: string;
  detectedProvider: string;
  detectedToken: string;
  status: string;
  notes: string;
  promotedCompanyId?: string;
  discoverySummary?: string;
  liveJobCount?: number;
  createdAt: string;
  reviewedAt?: string;
}

export interface GlobalMarketTrends {
  windowDays: number;
  country?: string;
  totalRecentJobs: number;
  totalPriorJobs: number;
  velocityDeltaPct: number;
  remoteSharePct: number;
  salaryDisclosurePct: number;
  risingSkills: { skill: string; recentCount: number; priorCount: number; growthPct: number }[];
  topHubs: { country: string; activeJobs: number; remoteJobs: number; remoteShare: number }[];
}

export interface ReapplyConflict {
  targetId: string;
  company: string;
  title: string;
  priorApplicationId: string;
  priorTitle: string;
  priorStatus: string;
  priorAppliedAt: string;
  cooldownEndsAt: string;
  daysRemaining: number;
  matchKind: 'exact_job' | 'company_role' | 'canonical_url';
}

export interface ExtractedMailActions {
  threadId: string;
  applicationId?: string;
  detectedKind: 'interview_invite' | 'assessment_invite' | 'offer' | 'deadline' | '';
  suggestedAction: 'schedule_interview' | 'add_deadline_reminder' | 'log_offer' | '';
  roundType?: string;
  roundName?: string;
  meetingUrls: string[];
  dateHints: string[];
  compHints: string[];
  estimatedBase?: number;
  deadlineSummary?: string;
}

interface NetworkApplicationMatch {
  applicationId: string;
  title: string;
  company: string;
  status: string;
}

export interface NetworkContactOverview {
  id: string;
  companyId?: string;
  companyName: string;
  fullName: string;
  role: string;
  email: string;
  linkedinUrl: string;
  relationship: string;
  source?: string;
  leadStatus?: string;
  tags?: string[];
  notes: string;
  touchCount: number;
  lastTouchAt?: string;
  nextFollowUpAt?: string;
  daysSinceLastTouch?: number;
  matchingApplications: NetworkApplicationMatch[];
  needsOutreach: boolean;
  suggestedMessage: string;
}

export type NetworkFilter = 'all' | 'warm' | 'needs_outreach';

export interface NetworkOverviewQuery {
  limit?: number;
  offset?: number;
  /** Matches name, company, role or email. */
  q?: string;
  filter?: NetworkFilter;
}

/** One page of the ranked network, with counts over every contact. */
export interface NetworkOverviewPage {
  contacts: NetworkContactOverview[];
  /** Contacts matching the filter and search, across all pages. */
  total: number;
  limit: number;
  offset: number;
  /** Every contact, whatever the filter. */
  contactCount: number;
  /** Each company name on a contact, with how many contacts carry it. */
  companies: { name: string; contacts: number }[];
  warmReferralCount: number;
  needsOutreachCount: number;
  /** The server ranked only its first 10,000 contacts. */
  truncated?: boolean;
}

interface NegotiationScript {
  id: string;
  title: string;
  subject: string;
  body: string;
}

export interface NegotiationPlan {
  offerAnnualBase: number;
  offerYear1Total: number;
  offerRecurringTotal: number;
  marketP50?: number;
  marketP75?: number;
  marketP90?: number;
  offeredPercentile?: number;
  conservativeCounter: number;
  recommendedCounter: number;
  stretchCounter: number;
  suggestedSignOnBridge: number;
  rationale: string[];
  scripts: NegotiationScript[];
}

export interface ATSProviderHealth {
  atsProvider: string;
  label: string;
  totalRuns: number;
  submittedRuns: number;
  failedRuns: number;
  needsUserRuns: number;
  successRate: number;
  avgSeconds?: number;
  activeCooldownSites: number;
}

export interface SiteCooldownHealth {
  siteKey: string;
  atsProvider: string;
  strikes: number;
  lastReason?: string;
  cooldownUntil?: string;
}

export interface AnswerAuditIssue {
  kind: 'conflict' | 'duplicate' | 'stale' | 'unfinished' | 'drift';
  bucket: string;
  severity: 'warning' | 'info';
  summary: string;
  answerIds: string[];
  prompts: string[];
  values: string[];
}

export interface AnswerAuditReport {
  totalAnswers: number;
  issueCount: number;
  healthScore: number;
  issues: AnswerAuditIssue[];
}

export interface WebhookTestResult {
  delivered: boolean;
  previewOnly?: boolean;
  statusCode?: number;
  format: string;
  matchCount: number;
  error?: string;
  payload: unknown;
}

export interface WeeklyCareerReport {
  periodDays: number;
  windowStart: string;
  windowEnd: string;
  generatedAt: string;
  pipeline: {
    saved: number;
    applied: number;
    interviewing: number;
    offers: number;
    rejected: number;
    appliedInWindow: number;
    movedInWindow: number;
  };
  aiApply: {
    submitted: number;
    needsUser: number;
    failed: number;
    queuedOrActive: number;
  };
  inbox: {
    inboundReplies: number;
    outboundSent: number;
    interviewSignals: number;
  };
  interviews: {
    upcomingCount: number;
    completedCount: number;
    resumesCount: number;
  };
  learning: {
    studyEventsCount: number;
    activeStudyDays: number;
    problemsSolvedWindow: number;
    totalSolved: number;
    openMistakes: number;
  };
  channels: { channel: string; count: number }[];
  actionItems: string[];
}

interface RecommendedPracticeItem {
  problemId: string;
  title: string;
  category: string;
  path: string;
}

export interface InterviewLoopApp {
  applicationId: string;
  jobId?: string;
  company: string;
  roleTitle: string;
  status: string;
  stageEnteredAt?: string;
  notes: InterviewPrepNoteRecord[];
  checklistDone: number;
  checklistTotal: number;
  thankYouPendingCount: number;
  nextRoundAt?: string;
  recommendedProblems: RecommendedPracticeItem[];
  readinessSummary: string;
}

export interface CareerLaunchpadResponse {
  marketSnapshot: {
    matchingJobs: number;
    sampleSize: number;
    medianSalary?: number;
    salaryCurrency: string;
    topMarketSkills: { skill: string; jobCount: number; haveSkill: boolean }[];
    missingSkills: string[];
    hasPrimaryResume: boolean;
    resumeId?: string;
  };
  studyPlan: {
    trackKey: string;
    title: string;
    weeklyStudyGoalDays: number;
    topics: string[];
    problems: RecommendedPracticeItem[];
  };
  nextSteps: string[];
}
