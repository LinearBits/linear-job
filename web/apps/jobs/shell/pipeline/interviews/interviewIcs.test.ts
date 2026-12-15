import { describe, expect, it, vi } from 'vitest';

const download = vi.hoisted(() => ({ triggerDownload: vi.fn() }));
vi.mock('@jobs/shell/hub/resume-lab/applicantKitExport', () => download);

import {
  downloadInterviewIcs,
  escapeIcsText,
  interviewIcs,
  interviewIcsFilename,
} from './interviewIcs';

const base = {
  id: 'evt-1',
  title: 'Onsite; Acme, Inc.',
  summary: 'Bring ID\nAsk for Dana',
  counterpart: 'dana@acme.example',
  startsAt: '2026-11-18T09:30:00-05:00',
  endsAt: '2026-11-18T11:00:00-05:00',
  location: 'HQ, Floor 3',
  actionUrl: 'https://meet.example.com/abc',
};

function unfold(ics: string): string[] {
  return ics.replace(/\r\n /g, '').split('\r\n');
}

describe('interview .ics', () => {
  it('escapes TEXT values per RFC 5545', () => {
    expect(escapeIcsText('a\\b;c,d\ne')).toBe('a\\\\b\\;c\\,d\\ne');
  });

  it('writes a CRLF calendar with UTC times and escaped fields', () => {
    const ics = interviewIcs(base, Date.parse('2026-11-12T00:00:00Z'))!;
    expect(ics.endsWith('\r\n')).toBe(true);
    expect(ics.split('\r\n').every((line) => new TextEncoder().encode(line).length <= 75)).toBe(
      true,
    );
    const lines = unfold(ics);
    expect(lines[0]).toBe('BEGIN:VCALENDAR');
    expect(lines).toContain('UID:evt-1@linearbits.com');
    expect(lines).toContain('DTSTAMP:20261112T000000Z');
    expect(lines).toContain('DTSTART:20261118T143000Z');
    expect(lines).toContain('DTEND:20261118T160000Z');
    expect(lines).toContain('SUMMARY:Onsite\\; Acme\\, Inc.');
    expect(lines).toContain('LOCATION:HQ\\, Floor 3');
    expect(lines).toContain(
      'DESCRIPTION:Bring ID\\nAsk for Dana\\nWith dana@acme.example\\nhttps://meet.example.com/abc',
    );
    expect(lines).toContain('URL:https://meet.example.com/abc');
    expect(lines).toContain('TRIGGER:-PT30M');
    expect(lines.at(-2)).toBe('END:VCALENDAR');
  });

  it('assumes a 90-minute slot without an end, and drops unsafe links', () => {
    const lines = unfold(
      interviewIcs({
        ...base,
        endsAt: undefined,
        location: undefined,
        actionUrl: 'javascript:alert(1)',
      })!,
    );
    expect(lines).toContain('DTEND:20261118T160000Z');
    expect(lines.some((line) => line.startsWith('URL:') || line.startsWith('LOCATION:'))).toBe(
      false,
    );
  });

  it('folds long lines on character boundaries', () => {
    const summary = `${'é'.repeat(40)}${'\u{1F600}'.repeat(30)}`;
    const ics = interviewIcs({ ...base, summary })!;
    const description = unfold(ics).find((line) => line.startsWith('DESCRIPTION:'))!;
    expect(description.startsWith(`DESCRIPTION:${summary}`)).toBe(true);
    const lone = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
    expect(ics.split('\r\n').some((line) => lone.test(line))).toBe(false);
  });

  it('has nothing to download without a start time', () => {
    expect(interviewIcs({ ...base, startsAt: undefined })).toBe(null);
    expect(downloadInterviewIcs({ ...base, startsAt: undefined })).toBe(false);
    expect(download.triggerDownload).not.toHaveBeenCalled();
    expect(downloadInterviewIcs(base)).toBe(true);
    expect(download.triggerDownload).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'text/calendar;charset=utf-8' }),
      'onsite-acme-inc.ics',
    );
    expect(interviewIcsFilename('***')).toBe('interview.ics');
  });
});
