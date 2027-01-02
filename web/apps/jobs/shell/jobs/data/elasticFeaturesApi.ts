import { notifyApplicationsChanged } from '@jobs/lib/events/applicationsChanged';
import { jobsRequest, type JobsRequestError } from './jobsRequest';
import type { Application } from './jobsApi';

export type ApiOutcome<T> = { ok: true; data: T } | JobsRequestError;

export interface FeatureDescriptor {
  name: string;
  category: string;
  summary: string;
  flag?: string;
  enabled: boolean;
  ready: boolean;
  routes: string[];
  workspaceId?: string;
}

export interface CapabilitiesResponse {
  version: string;
  moduleCount: number;
  enabledCount: number;
  atsAdapterCount: number;
  readiness: {
    database: boolean;
    mail: boolean;
    ai: boolean;
    resumeSource: boolean;
    extension: boolean;
  };
  modules: FeatureDescriptor[];
}

export interface ATSAdapterSpec {
  id: string;
  label: string;
  hostSuffixes?: string[];
  automationTier: 'native' | 'full' | 'assisted' | 'board_redirect';
  requiresAccount: boolean;
  supportsResumeUpload: boolean;
  supportsCoverLetter: boolean;
  supportsPhotoUpload: boolean;
  typicalFillSeconds: number;
  typicalQuestions?: string[];
  commonGotchas?: string[];
  tips?: string[];
  attempts?: number;
  successRate?: number;
  avgDurationSeconds?: number;
}

export interface ResumeRecommendationItem {
  resumeId: string;
  title: string;
  roleName?: string;
  score: number;
  verdict: string;
  matchedSkills: string[];
  missingSkills: string[];
  isActive: boolean;
  roleMatched: boolean;
}

export interface SmartApplyPlan {
  recommendedChannel: 'first_party' | 'email' | 'ai_apply' | 'assisted';
  availableChannels: string[];
  confidenceScore: number;
  readyToApply: boolean;
  eligible: boolean;
  eligibilityReason?: string;
  ats: ATSAdapterSpec;
  applyEmail?: string;
  applyUrl?: string;
  recommendedResume?: ResumeRecommendationItem;
  resumeOptions: ResumeRecommendationItem[];
  missingVaultFields: string[];
  hasApplyInbox: boolean;
  extensionConnected: boolean;
  estimatedSeconds: number;
  actionItems: {
    code: string;
    severity: 'blocker' | 'warning' | 'tip';
    label: string;
    detail: string;
    actionPath?: string;
  }[];
}

export interface ExpressApplyResponse {
  channel: string;
  status: 'applied' | 'queued' | 'saved' | 'skipped';
  application?: Application;
  createdApplication: boolean;
  resumeSelected?: string;
  skipReason?: string;
  nextStep: string;
  followUpSetAt?: string;
}

export interface PredictQuestionsResponse {
  ats: ATSAdapterSpec;
  totalQuestions: number;
  resolvedCount: number;
  gapCount: number;
  manualOnlyCount: number;
  coveragePct: number;
  readyForAuto: boolean;
  questions: {
    key: string;
    label: string;
    category: string;
    fieldType: string;
    required: boolean;
    status: 'resolved' | 'gap' | 'manual_only';
    source: string;
    suggestedValue?: string;
    fixHint?: string;
    fixPath?: string;
  }[];
}

export interface OptimizeQueueResponse {
  applied: boolean;
  reordered: number;
  totalQueued: number;
  rankedRuns: {
    runId: string;
    applicationId: string;
    jobTitle: string;
    jobCompany: string;
    atsProvider: string;
    currentPosition: number;
    optimalPosition: number;
    priorityScore: number;
    reasons: string[];
  }[];
}

export interface BulkApplicationResponse {
  action: string;
  updatedCount: number;
  skippedCount: number;
  applications: Application[];
  failures: { id: string; reason: string }[];
}

export interface ApplicationHealthSummary {
  generatedAt: string;
  activeCount: number;
  healthyCount: number;
  coolingCount: number;
  atRiskCount: number;
  ghostLikelyCount: number;
  avgMomentumScore: number;
  items: {
    applicationId: string;
    jobTitle: string;
    jobCompany: string;
    status: string;
    daysInStage: number;
    momentumScore: number;
    ghostRisk: string;
    healthBand: 'healthy' | 'cooling' | 'at_risk' | 'ghost_likely';
    hasWarmContact: boolean;
    hasFollowUpPlanned: boolean;
    recommendedAction: string;
    actionLabel: string;
    signals: string[];
  }[];
}

export interface PipelineForecast {
  windowDays: number;
  weeklyPace: number;
  weeklyGoal: number;
  activeApplied: number;
  activeInterviewing: number;
  activeOffers: number;
  replyRate: number;
  interviewRate: number;
  offerConversionRate: number;
  expectedInterviews30d: number;
  projectedOffersFromPipeline: number;
  estimatedWeeksToOffer?: number;
  recommendedWeeklyPace: number;
  confidence: string;
  insights: string[];
}

export interface JDAnalysisResult {
  cleanTitle: string;
  seniority: string;
  workMode: string;
  employmentType: string;
  contractType?: string;
  wordCount: number;
  qualityScore: number;
  ats: ATSAdapterSpec;
  skills: string[];
  compensation: {
    disclosed: boolean;
    min?: number;
    max?: number;
    currency?: string;
    period?: string;
    excerpt?: string;
  };
  sponsorship: 'yes' | 'no' | 'unknown';
  clearanceRequired: boolean;
  citizenshipRequired: boolean;
  flags: { code: string; severity: string; label: string; detail: string }[];
  bestResume?: ResumeRecommendationItem;
  allResumeMatches: ResumeRecommendationItem[];
}

export interface CompanyRadarInsightsResponse {
  generatedAt: string;
  totalTrackedStats: number;
  surgeCount: number;
  warmOverlapCount: number;
  insights: {
    slug: string;
    companyName: string;
    openRoles: number;
    newRoles: number;
    remoteRoles: number;
    remoteRatioPct: number;
    surgeScore: number;
    isHiringSurge: boolean;
    warmContactCount: number;
    trackedAppCount: number;
    activeAppCount: number;
    cooldownWarning: boolean;
    highlights: string[];
  }[];
}

export interface CompareFitMatrixResponse {
  resumeCount: number;
  targetCount: number;
  switchCount: number;
  rows: {
    applicationId?: string;
    title: string;
    company: string;
    winnerResumeId?: string;
    winnerResumeTitle?: string;
    winnerScore: number;
    scoreSpread: number;
    attachedResumeId?: string;
    shouldSwitch: boolean;
    rankings: ResumeRecommendationItem[];
  }[];
}

export interface ResumeImpactAudit {
  resumeId: string;
  title: string;
  overallScore: number;
  grade: string;
  wordCount: number;
  estimatedPages: number;
  totalBullets: number;
  quantifiedBullets: number;
  quantificationPct: number;
  strongVerbPct: number;
  uniqueActionVerbs: number;
  atsSafetyScore: number;
  strengths: string[];
  prioritizedFixes: string[];
  bulletFindings: {
    path: string;
    company?: string;
    text: string;
    hasMetric: boolean;
    strongVerb: boolean;
    issues: string[];
    suggestion: string;
  }[];
}

export interface CoverLetterVariantsResponse {
  roleTitle: string;
  companyName: string;
  senderName: string;
  variants: {
    id: string;
    angle: string;
    label: string;
    tone: string;
    wordCount: number;
    keywordCoveragePct: number;
    matchedSkills: string[];
    subject: string;
    body: string;
  }[];
}

export interface AnswerReadinessMatrix {
  overallScore: number;
  readyDomains: number;
  totalDomains: number;
  savedAnswers: number;
  domains: {
    domainId: string;
    label: string;
    status: 'ready' | 'partial' | 'missing';
    coveredItems: number;
    requiredItems: number;
    missingPrompts: string[];
    recommendedPath: string;
  }[];
}

export interface FollowUpSequencePlan {
  applicationId: string;
  jobTitle: string;
  jobCompany: string;
  status: string;
  cadenceKind: string;
  steps: {
    stepNumber: number;
    label: string;
    dayOffset: number;
    suggestedAt: string;
    channel: string;
    subject: string;
    body: string;
    dueNow: boolean;
  }[];
}

export interface MailInboxInsights {
  generatedAt: string;
  totalThreads: number;
  unreadThreads: number;
  waitingOnCandidate: number;
  waitingOnRecruiter: number;
  urgentActionCount: number;
  labelBreakdown: Record<string, number>;
  actionQueue: {
    threadId: string;
    subject: string;
    counterpart: string;
    label: string;
    waitingOn: string;
    hoursWaiting: number;
    urgency: 'urgent' | 'attention' | 'normal';
    suggestedAction: string;
  }[];
}

export interface InterviewDossier {
  generatedAt: string;
  application: Application;
  matchedSkills: string[];
  gapSkills: string[];
  questionsToAsk: string[];
  prepReadinessScore: number;
  checklistSummary: string;
  companyContacts: {
    id: string;
    fullName: string;
    role: string;
    relationship: string;
    email: string;
  }[];
  recentMocks: { id: string; title: string; score?: number; answered: number; total: number }[];
}

export interface MockInterviewAnalytics {
  totalSessions: number;
  completedSessions: number;
  totalQuestionsDone: number;
  averageScore: number;
  bestScore: number;
  scoreDeltaRecent: number;
  topStrengths: string[];
  recurringGaps: string[];
  recommendedDrill: string;
  trend: {
    sessionId: string;
    title: string;
    company: string;
    score: number;
    completedAt: string;
  }[];
}

export interface WarmPathsResponse {
  generatedAt: string;
  activeApplications: number;
  coveredApplications: number;
  coveragePct: number;
  opportunities: {
    applicationId: string;
    jobTitle: string;
    jobCompany: string;
    status: string;
    warmthScore: number;
    warmthTier: 'hot' | 'warm' | 'cool';
    bestContact: {
      contactId: string;
      fullName: string;
      role?: string;
      relationship: string;
      email?: string;
    };
    suggestedPitch: string;
  }[];
}

export interface OfferModelResponse {
  companyName: string;
  roleTitle: string;
  currency: string;
  vestingPreset: string;
  cityHub: string;
  colIndex: number;
  effectiveTaxPct: number;
  fourYearGrossTotal: number;
  fourYearNetTotal: number;
  annualAvgGross: number;
  annualAvgNet: number;
  colAdjustedAnnual: number;
  effectiveHourly: number;
  years: {
    year: number;
    vestPct: number;
    base: number;
    bonus: number;
    signOn: number;
    equity: number;
    benefits: number;
    grossTotal: number;
    estimatedNet: number;
    colAdjustedGross: number;
  }[];
  equityScenarios: {
    label: string;
    multiplier: number;
    fourYearTotalComp: number;
    annualAverageComp: number;
  }[];
}

export interface WorkSearchComplianceReport {
  stateCode: string;
  requiredPerWeek: number;
  weeksAudited: number;
  compliantWeeks: number;
  compliancePct: number;
  currentWeekStatus: string;
  currentWeekShortBy: number;
  weeks: {
    weekStart: string;
    weekEnd: string;
    applicationCount: number;
    manualLogCount: number;
    totalActivities: number;
    requiredActivities: number;
    status: 'compliant' | 'at_risk' | 'short';
    missingFieldCount: number;
    issues: string[];
  }[];
}

export interface EmployerHiringInsightsReport {
  generatedAt: string;
  openPostings: number;
  totalApplicants: number;
  activeApplicants: number;
  unassignedCount: number;
  slaBreachCount: number;
  stageCounts: Record<string, number>;
  stageConversionRates: Record<string, number>;
  bottlenecks: {
    submissionId: string;
    candidateName: string;
    jobTitle: string;
    stage: string;
    daysWaiting: number;
  }[];
  calibration: {
    submissionId: string;
    candidateName: string;
    jobTitle: string;
    scorecardCount: number;
    averageScore: number;
    scoreSpread: number;
    consensus: string;
    recommendation: string;
  }[];
  recommendations: string[];
}

function jsonPost<T>(path: string, body: unknown): Promise<ApiOutcome<T>> {
  return jobsRequest<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export const getJobsCapabilities = () =>
  jobsRequest<CapabilitiesResponse>('/api/jobs/capabilities');
export const listATSAdapters = (url?: string) =>
  jobsRequest<{ adapters?: ATSAdapterSpec[]; matched?: ATSAdapterSpec; total?: number }>(
    url ? `/api/jobs/ats/adapters?url=${encodeURIComponent(url)}` : '/api/jobs/ats/adapters',
  );
export const planSmartApply = (body: Record<string, unknown>) =>
  jsonPost<SmartApplyPlan>('/api/jobs/apply/plan', body);
export const executeExpressApply = async (body: Record<string, unknown>) => {
  const res = await jsonPost<ExpressApplyResponse>('/api/jobs/apply/express', body);
  if (res.ok && res.data.application?.id) {
    notifyApplicationsChanged([res.data.application.id]);
  }
  return res;
};
export const predictScreeningQuestions = (body: Record<string, unknown>) =>
  jsonPost<PredictQuestionsResponse>('/api/jobs/ai-apply/predict-questions', body);
export const optimizeAIApplyQueue = (apply = false) =>
  jsonPost<OptimizeQueueResponse>('/api/jobs/ai-apply/optimize-queue', { apply });
export const runBulkApplications = async (body: Record<string, unknown>) => {
  const res = await jsonPost<BulkApplicationResponse>('/api/jobs/applications/bulk', body);
  if (res.ok && res.data.updatedCount > 0) {
    notifyApplicationsChanged(res.data.applications.map((a) => a.id));
  }
  return res;
};
export const getApplicationHealth = (limit = 50) =>
  jobsRequest<ApplicationHealthSummary>(`/api/jobs/applications/health?limit=${limit}`);
export const getPipelineForecast = (windowDays = 60) =>
  jobsRequest<PipelineForecast>(`/api/jobs/analytics/forecast?windowDays=${windowDays}`);
export const analyzeJobDescription = (body: Record<string, unknown>) =>
  jsonPost<JDAnalysisResult>('/api/jobs/analyze-jd', body);
export const getCompanyRadarInsights = (slugs?: string[]) =>
  jobsRequest<CompanyRadarInsightsResponse>(
    slugs?.length
      ? `/api/jobs/companies/radar-insights?slugs=${encodeURIComponent(slugs.join(','))}`
      : '/api/jobs/companies/radar-insights',
  );
export const compareResumeFit = (body: Record<string, unknown>) =>
  jsonPost<CompareFitMatrixResponse>('/api/jobs/resumes/compare-fit', body);
export const auditResumeImpact = (resumeId: string) =>
  jsonPost<ResumeImpactAudit>(`/api/resumes/${encodeURIComponent(resumeId)}/audit`, {});
export const generateCoverLetterVariants = (body: Record<string, unknown>) =>
  jsonPost<CoverLetterVariantsResponse>('/api/jobs/cover-letters/variants', body);
export const getAnswerReadinessMatrix = () =>
  jobsRequest<AnswerReadinessMatrix>('/api/jobs/answers/readiness-matrix');
export const getFollowUpSequence = (applicationId: string) =>
  jobsRequest<FollowUpSequencePlan>(
    `/api/jobs/applications/${encodeURIComponent(applicationId)}/sequence`,
  );
export const getMailInboxInsights = () => jobsRequest<MailInboxInsights>('/api/jobs/mail/insights');
export const getInterviewDossier = (applicationId: string) =>
  jobsRequest<InterviewDossier>(
    `/api/jobs/applications/${encodeURIComponent(applicationId)}/dossier`,
  );
export const getMockInterviewAnalytics = () =>
  jobsRequest<MockInterviewAnalytics>('/api/jobs/mock-interviews/analytics');
export const getNetworkWarmPaths = () =>
  jobsRequest<WarmPathsResponse>('/api/jobs/network/warm-paths');
export const modelFourYearOffer = (body: Record<string, unknown>) =>
  jsonPost<OfferModelResponse>('/api/jobs/offers/model', body);
export const getWorkSearchCompliance = (state = 'DEFAULT', weeks = 8) =>
  jobsRequest<WorkSearchComplianceReport>(
    `/api/jobs/work-search/compliance?state=${encodeURIComponent(state)}&weeks=${weeks}`,
  );
export const getEmployerHiringInsights = (orgId: string) =>
  jobsRequest<EmployerHiringInsightsReport>(
    `/api/employer/organizations/${encodeURIComponent(orgId)}/hiring-insights`,
  );
