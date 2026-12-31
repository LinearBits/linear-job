import { platformFetchResult } from './platformClient';
import type {
  CalendlyAvailability,
  CalendlyBookingStatus,
  CalendlyEventKind,
  CalendlyEventType,
  CalendlyOverride,
} from './calendlyTypes';

export type {
  CalendlyAvailability,
  CalendlyBookingStatus,
  CalendlyEventKind,
  CalendlyEventType,
  CalendlyOverride,
};

export interface CalendlyEventTypeInput {
  title: string;
  description?: string;
  durationMinutes: number;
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

export interface CalendlyRuleInput {
  dayOfWeek: number;
  startMinute: number;
  endMinute: number;
}

const BASE = '/api/calendly';

export class BookingLinkLimitError extends Error {
  readonly status = 402;
  constructor(message = 'Booking link limit reached') {
    super(message);
  }
}

export class AvailabilityRulesChangedError extends Error {
  readonly status = 409;
  constructor() {
    super('Availability rules changed in another session');
  }
}

export async function listEventTypes(): Promise<CalendlyEventType[] | null> {
  const res = await platformFetchResult<{ eventTypes: CalendlyEventType[] }>(`${BASE}/event-types`);
  return res.ok ? (res.data?.eventTypes ?? []) : null;
}

export async function createEventType(
  input: CalendlyEventTypeInput,
): Promise<CalendlyEventType | null> {
  const res = await platformFetchResult<{ eventType: CalendlyEventType }>(`${BASE}/event-types`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    if (res.status === 402 || res.usageLimit) throw new BookingLinkLimitError(res.error);
    return null;
  }
  return res.data?.eventType ?? null;
}

export async function deleteEventType(id: string): Promise<boolean> {
  const res = await platformFetchResult<unknown>(`${BASE}/event-types/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  return res.ok;
}

export async function getAvailability(): Promise<CalendlyAvailability | null> {
  const res = await platformFetchResult<CalendlyAvailability>(`${BASE}/availability`);
  return res.ok ? (res.data ?? { rules: [], overrides: [] }) : null;
}

export async function replaceRules(
  rules: CalendlyRuleInput[],
  expectedRules?: CalendlyRuleInput[],
): Promise<CalendlyAvailability | null> {
  const res = await platformFetchResult<CalendlyAvailability>(`${BASE}/availability/rules`, {
    method: 'PUT',
    body: JSON.stringify(expectedRules ? { rules, expectedRules } : { rules }),
  });
  if (!res.ok) {
    if (res.status === 409) throw new AvailabilityRulesChangedError();
    return null;
  }
  return res.data;
}

export function bookingIcsUrl(token: string, bookingId: string): string {
  return `${BASE}/public/${encodeURIComponent(token)}/bookings/${encodeURIComponent(bookingId)}/calendar.ics`;
}
