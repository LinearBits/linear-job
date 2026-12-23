// --- Assisted Auto-Apply messaging, kit, review, and notification types ---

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
  | 'general'
  | 'work_auth'
  | 'compensation'
  | 'relocation'
  | 'motivation'
  | 'eeo';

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
