type CalendlyEventStatus = 'active' | 'archived';
export type CalendlyBookingStatus = 'confirmed' | 'canceled' | 'completed' | 'no_show';
/** A `meeting` link is a plain booking; an `interview` link auto-provisions and
 * links an interview session when it is booked. */
export type CalendlyEventKind = 'meeting' | 'interview';

export interface CalendlyEventType {
  id: string;
  ownerProfileId: string;
  publicToken: string;
  linkEnabled: boolean;
  status: CalendlyEventStatus;
  title: string;
  description: string;
  durationMinutes: number;
  bufferBeforeMin: number;
  bufferAfterMin: number;
  minNoticeMin: number;
  maxAdvanceDays: number;
  timezone: string;
  location: string;
  color: string;
  kind: CalendlyEventKind;
  jobId: string;
  applicationId: string;
  jobTitle: string;
  jobCompany: string;
  createdAt: string;
  updatedAt: string;
}

interface CalendlyRule {
  id: string;
  dayOfWeek: number;
  startMinute: number;
  endMinute: number;
}

export interface CalendlyOverride {
  id: string;
  onDate: string;
  available: boolean;
  startMinute: number | null;
  endMinute: number | null;
}

export interface CalendlyAvailability {
  rules: CalendlyRule[];
  overrides: CalendlyOverride[];
}

export interface CalendlyBooking {
  id: string;
  eventTypeId: string;
  ownerProfileId: string;
  bookerProfileId: string;
  startsAt: string;
  endsAt: string;
  inviteeName: string;
  inviteeEmail: string;
  inviteePhone: string;
  inviteeNotes: string;
  inviteeTimezone: string;
  status: CalendlyBookingStatus;
  manageToken: string;
  jobId: string;
  applicationId: string;
  interviewSessionId: string;
  createdAt: string;
  updatedAt: string;
}

export interface CalendlySlot {
  startUtc: string;
  endUtc: string;
}

/**
 * One window of open times. The server caps a response; `hasMore` says it
 * stopped there, so nothing after the last slot was looked at (it is not
 * booked). The next window, asked from the last day reached, overlaps this one.
 */
export interface CalendlySlotPage {
  slots: CalendlySlot[];
  hasMore: boolean;
}

export type SlotPageBody = { slots?: CalendlySlot[]; hasMore?: boolean } | null | undefined;

export interface CalendlyPublicEventType {
  title: string;
  description: string;
  durationMinutes: number;
  timezone: string;
  location: string;
  color: string;
  kind: CalendlyEventKind;
  ownerName: string;
}

export interface CalendlyEventTypeInput {
  title?: string;
  description?: string;
  durationMinutes?: number;
  bufferBeforeMin?: number;
  bufferAfterMin?: number;
  minNoticeMin?: number;
  maxAdvanceDays?: number;
  timezone?: string;
  location?: string;
  color?: string;
  kind?: CalendlyEventKind;
  jobId?: string;
  applicationId?: string;
  jobTitle?: string;
  jobCompany?: string;
}

export interface CalendlyEventTypePatch extends CalendlyEventTypeInput {
  linkEnabled?: boolean;
  status?: CalendlyEventStatus;
}

export interface CalendlyRuleInput {
  dayOfWeek: number;
  startMinute: number;
  endMinute: number;
}

export interface CalendlyOverrideInput {
  onDate: string;
  available: boolean;
  startMinute?: number | null;
  endMinute?: number | null;
}

export interface CalendlyReserveInput {
  startsAt: string;
  name: string;
  email: string;
  phone?: string;
  notes?: string;
  timezone?: string;
}

export interface CalendlyReservedBooking {
  id: string;
  startsAt: string;
  endsAt: string;
  manageToken: string;
  /** Revealed only after the reservation succeeds; public event previews may
   * redact a private meeting URL to its provider label. */
  location?: string;
}

export interface CalendlyManageView {
  canReschedule?: boolean;
  booking: {
    id: string;
    status: CalendlyBookingStatus;
    startsAt: string;
    endsAt: string;
    inviteeName: string;
    inviteeEmail: string;
    inviteeNotes: string;
    inviteeTimezone: string;
    manageToken: string;
  };
  eventType?: CalendlyPublicEventType;
}

export type CalendlyWriteResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; status?: number };

/**
 * One calendar provider and the owner's connection to it. The server lists
 * every provider it knows. `available` is false when it has no client for this
 * one; `status: 'reauth_required'` means the provider revoked or expired the
 * grant and the owner must reconnect.
 */
export interface CalendarConnection {
  provider: string;
  name: string;
  available: boolean;
  connected: boolean;
  accountEmail: string;
  status: '' | 'active' | 'reauth_required';
  checkConflicts: boolean;
  conflictCalendarIds: string[];
  addBookings: boolean;
  writeCalendarId: string;
  syncAvailability: boolean;
  availabilityCalendarId: string;
  /** A change is waiting to be copied to the calendar. */
  availabilityPending: boolean;
  availabilitySyncedAt: string | null;
  lastError: string;
  connectedAt: string | null;
}

export interface CalendarOption {
  id: string;
  summary: string;
  primary: boolean;
  /** Events can only be written to calendars the owner owns. */
  canWrite: boolean;
  color: string;
}

export interface CalendarSettingsPatch {
  checkConflicts?: boolean;
  conflictCalendarIds?: string[];
  addBookings?: boolean;
  writeCalendarId?: string;
  syncAvailability?: boolean;
  availabilityCalendarId?: string;
}

interface CalendlyStats {
  total: number;
  confirmed: number;
  canceled: number;
  completed: number;
  noShow: number;
  upcoming: number;
  last30: number;
}

interface CalendlyDayCount {
  day: string;
  count: number;
}

export interface CalendlyAnalytics {
  stats: CalendlyStats;
  daily: CalendlyDayCount[];
}

/**
 * Load result for the invitee-facing booking surfaces. `ok: true, data: null`
 * is a genuinely dead link (404/410); `ok: false` is a transport/server failure
 * the invitee can retry — flattening the two painted network blips as dead links.
 */
export type CalendlyPublicLoad<T> = { ok: true; data: T | null } | { ok: false };
