export const EMPLOYER_ROLES = ['owner', 'admin', 'recruiter', 'hiring_manager'] as const;
export const APPLICANT_STAGES = [
  'new',
  'screening',
  'interview',
  'offer',
  'hired',
  'rejected',
  'withdrawn',
] as const;

export type EmployerRole = (typeof EMPLOYER_ROLES)[number];
export type EmployerJobStatus = 'draft' | 'published' | 'paused' | 'closed';
export type ApplicantStage = (typeof APPLICANT_STAGES)[number];
export type OrganizationVerificationStatus =
  | 'unverified'
  | 'pending'
  | 'manual_pending'
  | 'verified'
  | 'manual_verified'
  | 'rejected';

/** A hiring-team seat offered to the signed-in account, waiting for an answer. */
export interface EmployerInvitation {
  id: string;
  organizationId: string;
  organizationName: string;
  role: EmployerRole;
  invitedBy?: string;
  invitedAt: string;
}

export interface EmployerMembership {
  id: string;
  organizationId: string;
  profileId?: string | null;
  email?: string | null;
  displayName?: string | null;
  role: EmployerRole;
  status?: 'pending' | 'active' | 'disabled' | undefined;
  createdAt?: string;
}

export interface EmployerOrganization {
  id: string;
  name: string;
  slug?: string;
  domain?: string | null;
  website?: string | null;
  logoUrl?: string | null;
  verificationStatus: OrganizationVerificationStatus;
  currentUserRole?: EmployerRole | undefined;
  memberships?: EmployerMembership[] | undefined;
  createdAt?: string;
  updatedAt?: string;
}

export interface EmployerClaimChallenge {
  claimId: string;
  domain: string;
  record: string;
  token: string;
  expiresAt: string;
  status: 'pending';
}

export interface EmployerVerificationResult {
  verified?: boolean;
  status: OrganizationVerificationStatus;
}

export interface ScreeningQuestion {
  id?: string | undefined;
  question: string;
  prompt?: string;
  type?: 'text' | 'textarea' | 'boolean' | 'select' | 'multiselect';
  required: boolean;
  options?: string[];
}

export type WorkMode = 'remote' | 'hybrid' | 'onsite';
export type EmploymentType = 'full_time' | 'part_time' | 'contract' | 'temporary' | 'internship';
export type ApplicationRoute = 'internal' | 'email' | 'external';

export interface EmployerJob {
  id: string;
  organizationId: string;
  catalogJobId?: string | null;
  version: number;
  title: string;
  department?: string | null;
  location?: string | null;
  workMode: WorkMode;
  employmentType: EmploymentType;
  seniority?: string | null;
  industry?: string | null;
  companySize?: string | null;
  salaryMin?: number | null;
  salaryMax?: number | null;
  salaryCurrency?: string | null;
  sponsorship: boolean;
  skills: string[];
  benefits: string[];
  description: string;
  screeningQuestions: ScreeningQuestion[];
  applicationRoute: ApplicationRoute;
  applicationEmail?: string | null;
  applicationUrl?: string | null;
  status: EmployerJobStatus;
  applicantCount?: number;
  publishedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface EmployerJobInput {
  title: string;
  department?: string | null;
  location?: string | null;
  workMode: WorkMode;
  employmentType: EmploymentType;
  seniority?: string | null;
  industry?: string | null;
  companySize?: string | null;
  salaryMin?: number | null;
  salaryMax?: number | null;
  salaryCurrency?: string | null;
  sponsorship: boolean;
  skills: string[];
  benefits: string[];
  description: string;
  screeningQuestions: ScreeningQuestion[];
  applicationRoute: ApplicationRoute;
  applicationEmail?: string | null;
  applicationUrl?: string | null;
}

export interface ApplicantSummary {
  id: string;
  submissionId?: string;
  jobId: string;
  jobTitle: string;
  candidateName: string;
  candidateEmail?: string | null;
  stage: ApplicantStage;
  assigneeProfileId?: string | null;
  assigneeName?: string | null;
  submittedAt: string;
  updatedAt?: string;
}

interface SubmittedResumeSnapshot {
  id?: string;
  filename?: string | null;
  downloadUrl?: string | null;
}

export interface ApplicantAnswerSnapshot {
  question: string;
  answer: string;
}

export interface ApplicantDetail extends ApplicantSummary {
  candidatePhone?: string | null;
  coverLetter?: string | null;
  submittedResume?: SubmittedResumeSnapshot | null;
  answers: ApplicantAnswerSnapshot[];
  /** The role's questions changed after they applied; answers keep the wording they saw. */
  answersQuestionsChanged?: boolean;
  consentedAt?: string | null;
  stageHistory?: Array<{
    id?: string | undefined;
    fromStage?: ApplicantStage | null;
    toStage: ApplicantStage;
    createdAt: string;
    actorName?: string | null;
  }>;
}

export interface ApplicantNote {
  id: string;
  submissionId?: string;
  body: string;
  authorName?: string | null;
  createdAt: string;
}

export type EmployerInterviewStatus = 'scheduled' | 'cancelled' | 'completed';

export interface EmployerInterview {
  id: string;
  organizationId: string;
  submissionId: string;
  createdByProfileId: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  location?: string | null;
  meetingUrl?: string | null;
  notes?: string | null;
  status: EmployerInterviewStatus;
  createdAt: string;
  updatedAt: string;
}

export interface EmployerInterviewInput {
  startsAt: string;
  endsAt: string;
  timezone: string;
  location?: string;
  meetingUrl?: string;
  notes?: string;
}

export interface EmployerAnalytics {
  activeJobs: number;
  totalApplicants: number;
  interviews: number;
  offers: number;
  hires: number;
  stageCounts: Partial<Record<ApplicantStage, number>>;
  /** Applicants in an open stage (new → offer) with no assignee; null when the API omits it. */
  unassigned?: number | null;
  recentApplicants?: ApplicantSummary[];
}

export interface EmployerMessageThread {
  id: string;
  subject: string;
  applicantId?: string | null;
  applicantName?: string | null;
  participantEmail?: string | null;
  jobTitle?: string | null;
  preview?: string | null;
  unreadCount: number;
  lastMessageAt: string;
}

export interface EmployerMessage {
  id: string;
  threadId: string;
  direction: 'inbound' | 'outbound';
  body: string;
  sentAt: string;
  senderName?: string | null;
  senderEmail?: string | null;
  deliveryStatus?: 'queued' | 'sent' | 'failed' | string | undefined;
}

export interface EmployerMessageThreadDetail extends EmployerMessageThread {
  messages: EmployerMessage[];
}
