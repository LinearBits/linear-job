import { apiRequestOrThrow } from '@jobs/platform/api/platformClient';
import { notifyApplicationsChanged } from '@jobs/lib/events/applicationsChanged';
import type { CoverLetter } from '@jobs/lib/types/jobTypes';

/** The latest follow-up email drafted for an application. */
export interface FollowUpDraft {
  subject: string;
  body: string;
  draftedAt: string;
  usedAi: boolean;
}

/** An application kit built from a pasted job description. */
export interface Kit {
  applicationId: string;
  jobTitle: string;
  company: string;
  location?: string;
  jobUrl?: string;
  status: string;
  resumeId?: string;
  resumeVariantId?: string;
  coverLetterId?: string;
  followUp?: FollowUpDraft;
  createdAt: string;
  /** Detail view only. */
  jobDescription?: string;
  instructions?: string;
  coverLetter?: CoverLetter;
}

export interface NewKitInput {
  resumeId: string;
  jobDescription: string;
  jobTitle?: string;
  company?: string;
  jobUrl?: string;
  instructions?: string;
  tone?: string;
}

export interface NewKitResult {
  kit: Kit;
  warnings: string[];
  usedAi: boolean;
}

export async function createKit(input: NewKitInput): Promise<NewKitResult> {
  const res = await apiRequestOrThrow<NewKitResult>('/api/jobs/kits', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  notifyApplicationsChanged();
  return { kit: res.kit, warnings: res.warnings ?? [], usedAi: Boolean(res.usedAi) };
}

export async function listKits(signal?: AbortSignal): Promise<Kit[]> {
  const res = await apiRequestOrThrow<{ kits: Kit[] }>('/api/jobs/kits', signal ? { signal } : {});
  return res?.kits ?? [];
}

export async function getKit(id: string, signal?: AbortSignal): Promise<Kit> {
  const res = await apiRequestOrThrow<{ kit: Kit }>(
    `/api/jobs/kits/${encodeURIComponent(id)}`,
    signal ? { signal } : {},
  );
  return res.kit;
}

export async function draftFollowUp(applicationId: string, notes = ''): Promise<FollowUpDraft> {
  const res = await apiRequestOrThrow<{ followUp: FollowUpDraft }>(
    `/api/jobs/applications/${encodeURIComponent(applicationId)}/follow-up-draft`,
    { method: 'POST', body: JSON.stringify({ notes }) },
  );
  return res.followUp;
}
