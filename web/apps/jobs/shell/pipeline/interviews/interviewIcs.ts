import type { InterviewEvent } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { triggerDownload } from '@jobs/shell/hub/resume-lab/applicantKitExport';
import { interviewEndsAt } from '../applications/trackerSignals';

type CalendarInterview = Pick<InterviewEvent, 'id' | 'title' | 'summary' | 'counterpart'> & {
  startsAt?: string | undefined;
  endsAt?: string | undefined;
  location?: string | undefined;
  actionUrl?: string | undefined;
};

const encoder = new TextEncoder();

/** RFC 5545 TEXT: backslash, semicolon, and comma escaped; newlines as \n. */
export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

/** Content lines longer than 75 octets continue on the next line after a space. */
function foldLine(line: string): string {
  if (encoder.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = '';
  let size = 0;
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    if (size + bytes > (parts.length === 0 ? 75 : 74)) {
      parts.push(current);
      current = '';
      size = 0;
    }
    current += char;
    size += bytes;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

function icsUtc(ms: number): string {
  return new Date(ms)
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z')
    .replace(/[-:]/g, '');
}

function httpsUrl(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

/** A one-event calendar file in UTC, or null when the interview has no start time. */
export function interviewIcs(event: CalendarInterview, now = Date.now()): string | null {
  const start = Date.parse(event.startsAt ?? '');
  if (!Number.isFinite(start)) return null;
  const end = interviewEndsAt(event);
  const title = event.title.trim() || 'Interview';
  const url = httpsUrl(event.actionUrl);
  const location = event.location?.trim() || url || '';
  const description = [
    event.summary.trim(),
    event.counterpart.trim() ? `With ${event.counterpart.trim()}` : '',
    url ?? '',
  ]
    .filter(Boolean)
    .join('\n');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//LinearBits//Job tracker//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${escapeIcsText(event.id)}@linearbits.com`,
    `DTSTAMP:${icsUtc(now)}`,
    `DTSTART:${icsUtc(start)}`,
    `DTEND:${icsUtc(end)}`,
    `SUMMARY:${escapeIcsText(title)}`,
    location ? `LOCATION:${escapeIcsText(location)}` : '',
    description ? `DESCRIPTION:${escapeIcsText(description)}` : '',
    url ? `URL:${url}` : '',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeIcsText(title)}`,
    'TRIGGER:-PT30M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return `${lines.filter(Boolean).map(foldLine).join('\r\n')}\r\n`;
}

export function interviewIcsFilename(title: string): string {
  const slug = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return `${slug || 'interview'}.ics`;
}

/** Downloads the interview as an .ics; false when it has no start time to put on a calendar. */
export function downloadInterviewIcs(event: CalendarInterview): boolean {
  const ics = interviewIcs(event);
  if (!ics) return false;
  triggerDownload(
    new Blob([ics], { type: 'text/calendar;charset=utf-8' }),
    interviewIcsFilename(event.title),
  );
  return true;
}
