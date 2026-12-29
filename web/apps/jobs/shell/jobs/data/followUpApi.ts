import {
  apiRequestOrThrow,
  platformFetch,
  platformFetchResult,
} from '@jobs/platform/api/platformClient';

export interface FollowUpQueueItem {
  id?: string;
  targetType?: 'application' | 'contact';
  applicationId: string;
  contactId?: string;
  jobTitle: string;
  company: string;
  status: string;
  cadenceKind: string;
  priority: number;
  daysWaiting: number;
  reason: string;
  recipientEmail?: string;
  recipientName?: string;
  linkedinUrl?: string;
  applyUrl?: string;
  threadId?: string;
  employmentType?: string;
  contractType?: string;
  leadPriority?: string;
  leadSource?: string;
  nextAction?: string;
  suggestedSubject: string;
  suggestedBody: string;
  dueAt?: string;
}

export async function listFollowUpQueue(signal?: AbortSignal): Promise<FollowUpQueueItem[]> {
  const res = await apiRequestOrThrow<{ items: FollowUpQueueItem[] }>(
    '/api/jobs/pipeline/follow-up-queue',
    signal ? { signal } : {},
  );
  if (!Array.isArray(res?.items)) throw new Error('Could not load follow-ups.');
  return res.items;
}

export function actOnFollowUp(body: {
  action: 'done' | 'snooze' | 'log_outreach' | 'send_email' | 'polish_ai';
  targetType?: 'application' | 'contact';
  applicationId?: string;
  contactId?: string;
  snoozeDays?: number;
  dueAt?: string;
  followUpDays?: number;
  channel?: string;
  recipientEmail?: string;
  subject?: string;
  body?: string;
  note?: string;
  jobTitle?: string;
  company?: string;
}) {
  return platformFetchResult<{
    ok: boolean;
    polished?: boolean;
    subject?: string;
    body?: string;
    snoozedUntil?: string;
    threadId?: string;
  }>('/api/jobs/follow-ups/act', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export interface SprintTask {
  id: string;
  title: string;
  detail: string;
  count?: number;
  priority: number;
  actionLabel: string;
  actionPath: string;
  externalUrl?: string;
  completed?: boolean;
  category: 'follow_up' | 'outreach' | 'apply' | 'triage' | 'prep';
}

export interface FastHirePlaybook {
  id: string;
  title: string;
  tag: string;
  whyItWorks: string;
  steps: string[];
  actionLabel: string;
  actionPath?: string;
  externalUrl?: string;
  jobTypes?: string[];
}

export interface DailyBattlePlan {
  generatedAt: string;
  weeklyGoal: number;
  appliedThisWeek: number;
  appliedToday: number;
  followUpsDueCount: number;
  needsContactCount: number;
  staleSavedCount: number;
  activeTracks: string[];
  topSkills?: string[];
  sprintTasks: SprintTask[];
  playbooks: FastHirePlaybook[];
}

export async function getDailyBattlePlan(): Promise<DailyBattlePlan | null> {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return platformFetch<DailyBattlePlan>(
    `/api/jobs/fast-track/daily-plan${tz ? `?tz=${encodeURIComponent(tz)}` : ''}`,
  );
}

export interface PeopleSearchLink {
  id: string;
  label: string;
  description: string;
  url: string;
}

export interface WarmContactMatch {
  contactId: string;
  fullName: string;
  role: string;
  relationship: string;
  email?: string;
  linkedinUrl?: string;
  leadStatus?: string;
}

export interface OutreachScript {
  id: string;
  label: string;
  channel: 'linkedin' | 'email' | string;
  audience: string;
  subject: string;
  body: string;
  polished?: boolean;
}

export interface RoleFastTrackPlaybook {
  title: string;
  company: string;
  employmentType?: string;
  contractType?: string;
  speedScore: number;
  speedVerdict: 'fast_lane' | 'active' | 'crowded' | string;
  signals: string[];
  peopleLinks: PeopleSearchLink[];
  warmContacts: WarmContactMatch[];
  scripts: OutreachScript[];
  quickWins: string[];
  matchedSkills?: string[];
  missingSkills?: string[];
}

export function fetchRoleFastTrackPlaybook(body: {
  jobId?: string;
  applicationId?: string;
  title?: string;
  company?: string;
  location?: string;
  employmentType?: string;
  contractType?: string;
  workMode?: string;
  description?: string;
  skills?: string[];
  status?: string;
  postedAt?: string;
  polishWithAi?: boolean;
  scriptId?: string;
}) {
  return platformFetchResult<RoleFastTrackPlaybook>('/api/jobs/fast-track/playbook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}
