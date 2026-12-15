import { apiServerHttpBase } from '@linearbits/shared/api/config';
import type {
  ApplicantAnswerSnapshot,
  ApplicantDetail,
  ApplicantNote,
  ApplicantStage,
  ApplicantSummary,
  EmployerAnalytics,
  EmployerJob,
  EmployerJobInput,
  EmployerMembership,
  EmployerMessage,
  EmployerMessageThread,
  EmployerOrganization,
  EmployerRole,
  ScreeningQuestion,
  WorkMode,
} from './employerApi.types';

export type WireAnalytics = Partial<EmployerAnalytics> & {
  openJobs?: number;
  totalApplications?: number;
  hired?: number;
  conversionRate?: number;
};

export type WireMembership = Omit<EmployerMembership, 'status'> & {
  inviteEmail?: string | null;
  invitedAt?: string | null;
  joinedAt?: string | null;
  status?: EmployerMembership['status'] | 'invited' | 'revoked';
};

export type WireOrganization = Omit<
  EmployerOrganization,
  'domain' | 'website' | 'currentUserRole' | 'memberships'
> & {
  websiteUrl?: string | null;
  claimedDomain?: string | null;
  verified?: boolean;
  membership?: WireMembership;
  domain?: string | null;
  website?: string | null;
  currentUserRole?: EmployerRole;
  memberships?: WireMembership[];
};

export type WireJob = Omit<
  EmployerJob,
  'version' | 'workMode' | 'applicationEmail' | 'applicationUrl' | 'screeningQuestions'
> & {
  version?: number;
  workMode: WorkMode | 'on_site';
  applyEmail?: string | null;
  applyUrl?: string | null;
  applicationEmail?: string | null;
  applicationUrl?: string | null;
  screeningQuestions?: Array<{
    id?: string;
    prompt?: string;
    label?: string;
    question?: string;
    type?: ScreeningQuestion['type'];
    required?: boolean;
    options?: string[];
  }>;
};

export type WireApplicant = Omit<ApplicantSummary, 'jobId' | 'assigneeName' | 'submissionId'> & {
  organizationId: string;
  postingId?: string;
  jobId?: string;
  submissionId?: string;
  assigneeDisplayName?: string | null;
  assigneeName?: string | null;
  resumeTitle?: string | null;
  resumeFilename?: string | null;
  contactSnapshot?: unknown;
  answersSnapshot?: unknown;
  answersQuestionsChanged?: boolean;
  coverLetter?: string | null;
  consentedAt?: string | null;
  events?: Array<{
    id?: string | number;
    fromStage?: ApplicantStage | '';
    toStage?: ApplicantStage | '';
    createdAt: string;
  }>;
  notes?: ApplicantNote[];
};

export type WireMessageThread = Partial<EmployerMessageThread> & {
  id: string;
  subject: string;
  candidateName?: string | null;
  candidateEmail?: string | null;
  submissionId?: string | null;
  lastMessage?: string | null;
  lastMessageAt: string;
  unreadCount: number;
};

export type WireMessage = Partial<Omit<EmployerMessage, 'id' | 'direction' | 'sentAt'>> & {
  id: string | number;
  threadId: string;
  direction: 'candidate' | 'employer' | 'inbound' | 'outbound';
  body: string;
  sentAt?: string;
  createdAt?: string;
};

function employerApplicantResumePath(organizationId: string, submissionId: string): string {
  return `/api/employer/organizations/${encodeURIComponent(organizationId)}/applicants/${encodeURIComponent(submissionId)}/resume`;
}

function applicantResumeUrl(organizationId: string, submissionId: string): string {
  return `${apiServerHttpBase()}${employerApplicantResumePath(organizationId, submissionId)}`;
}

export function normalizeMember(member: WireMembership): EmployerMembership {
  const { inviteEmail, invitedAt, joinedAt, status, ...rest } = member;
  const normalizedStatus =
    status === 'invited'
      ? 'pending'
      : status === 'revoked'
        ? 'disabled'
        : status === 'pending' || status === 'active' || status === 'disabled'
          ? status
          : undefined;
  return {
    ...rest,
    email: member.email || inviteEmail || null,
    status: normalizedStatus,
    ...((member.createdAt ?? joinedAt ?? invitedAt)
      ? { createdAt: member.createdAt ?? joinedAt ?? invitedAt ?? '' }
      : {}),
  };
}

export function normalizeOrganization(organization: WireOrganization): EmployerOrganization {
  const { membership: wireMembership, memberships: wireMemberships, ...rest } = organization;
  const membership = wireMembership ? normalizeMember(wireMembership) : undefined;
  return {
    ...rest,
    domain: organization.domain ?? organization.claimedDomain ?? null,
    website: organization.website ?? organization.websiteUrl ?? null,
    currentUserRole: organization.currentUserRole ?? membership?.role,
    memberships:
      wireMemberships?.map((item) => normalizeMember(item)) ??
      (membership ? [membership] : undefined),
  };
}

function humanizeScreeningPrompt(value: string): string {
  const prompt = value.trim();
  if (!/^[a-z0-9]+(?:[_-][a-z0-9]+)+$/i.test(prompt)) return prompt;
  const humanized = prompt.replace(/[_-]+/g, ' ');
  return `${humanized.charAt(0).toUpperCase()}${humanized.slice(1)}`;
}

export function normalizeJob(job: WireJob): EmployerJob {
  return {
    ...job,
    version: Number.isInteger(job.version) && Number(job.version) > 0 ? Number(job.version) : 1,
    workMode: job.workMode === 'on_site' ? 'onsite' : job.workMode,
    applicationEmail: job.applicationEmail ?? job.applyEmail ?? null,
    applicationUrl: job.applicationUrl ?? job.applyUrl ?? null,
    screeningQuestions: (job.screeningQuestions ?? []).flatMap((item) => {
      const prompt = humanizeScreeningPrompt(item.prompt ?? item.question ?? item.label ?? '');
      const options = (item.options ?? []).filter(
        (option): option is string => typeof option === 'string',
      );
      return prompt
        ? [
            {
              id: item.id,
              question: prompt,
              prompt,
              type: item.type ?? 'text',
              required: item.required ?? false,
              options,
            },
          ]
        : [];
    }),
  };
}

export function jobInputForWire(input: Partial<EmployerJobInput>): Record<string, unknown> {
  const { applicationEmail, applicationUrl, screeningQuestions, workMode, ...rest } = input;
  return {
    ...rest,
    ...(workMode ? { workMode: workMode === 'onsite' ? 'on_site' : workMode } : {}),
    ...(screeningQuestions !== undefined
      ? {
          screeningQuestions: screeningQuestions.map((item) => ({
            ...(item.id ? { id: item.id } : {}),
            prompt: (item.prompt ?? item.question).trim(),
            type: item.type ?? 'text',
            required: item.required,
            options: [...(item.options ?? [])],
          })),
        }
      : {}),
    ...(applicationEmail !== undefined ? { applyEmail: applicationEmail } : {}),
    ...(applicationUrl !== undefined ? { applyUrl: applicationUrl } : {}),
  };
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function normalizeAnswerValue(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (Array.isArray(value)) {
    return value
      .flatMap((item) => {
        const normalized = normalizeAnswerValue(item);
        return normalized === null ? [] : [normalized];
      })
      .join(', ');
  }
  return null;
}

function normalizeAnswers(value: unknown): ApplicantAnswerSnapshot[] {
  if (Array.isArray(value)) {
    return value.flatMap((item) => {
      const entry = record(item);
      const rawQuestion =
        typeof entry?.question === 'string'
          ? entry.question
          : typeof entry?.prompt === 'string'
            ? entry.prompt
            : typeof entry?.label === 'string'
              ? entry.label
              : '';
      const question = humanizeScreeningPrompt(rawQuestion);
      const answer = normalizeAnswerValue(entry?.answer);
      return question || answer !== null
        ? [{ question: question || 'Screening question', answer: answer ?? '' }]
        : [];
    });
  }
  const entries = record(value);
  return entries
    ? Object.entries(entries).flatMap(([question, answer]) => {
        const normalized = normalizeAnswerValue(answer);
        return normalized === null
          ? []
          : [{ question: humanizeScreeningPrompt(question), answer: normalized }];
      })
    : [];
}

export function normalizeApplicant(applicant: WireApplicant): ApplicantDetail {
  const contact = record(applicant.contactSnapshot);
  return {
    ...applicant,
    id: applicant.id,
    submissionId: applicant.submissionId ?? applicant.id,
    jobId: applicant.jobId ?? applicant.postingId ?? '',
    assigneeName: applicant.assigneeName ?? applicant.assigneeDisplayName ?? null,
    candidatePhone:
      typeof contact?.phone === 'string'
        ? contact.phone
        : typeof contact?.phoneNumber === 'string'
          ? contact.phoneNumber
          : null,
    submittedResume:
      applicant.resumeFilename || applicant.resumeTitle
        ? {
            filename: applicant.resumeFilename ?? applicant.resumeTitle ?? 'Résumé snapshot',
            downloadUrl: applicantResumeUrl(
              applicant.organizationId,
              applicant.submissionId ?? applicant.id,
            ),
          }
        : null,
    coverLetter: applicant.coverLetter ?? null,
    answers: normalizeAnswers(applicant.answersSnapshot),
    consentedAt: applicant.consentedAt ?? null,
    stageHistory: (applicant.events ?? []).flatMap((event) =>
      event.toStage
        ? [
            {
              id: event.id === undefined ? undefined : String(event.id),
              fromStage: event.fromStage || null,
              toStage: event.toStage,
              createdAt: event.createdAt,
            },
          ]
        : [],
    ),
  };
}

export function normalizeThread(thread: WireMessageThread): EmployerMessageThread {
  return {
    id: thread.id,
    subject: thread.subject,
    applicantId: thread.applicantId ?? thread.submissionId ?? null,
    applicantName: thread.applicantName ?? thread.candidateName ?? null,
    participantEmail: thread.participantEmail ?? thread.candidateEmail ?? null,
    jobTitle: thread.jobTitle || null,
    preview: thread.preview ?? thread.lastMessage ?? null,
    unreadCount: thread.unreadCount,
    lastMessageAt: thread.lastMessageAt,
  };
}

export function normalizeMessage(message: WireMessage): EmployerMessage {
  return {
    id: String(message.id),
    threadId: message.threadId,
    direction:
      message.direction === 'candidate' || message.direction === 'inbound' ? 'inbound' : 'outbound',
    body: message.body,
    sentAt: message.sentAt ?? message.createdAt ?? '',
    senderName: message.senderName ?? null,
    senderEmail: message.senderEmail ?? null,
    deliveryStatus: message.deliveryStatus,
  };
}
