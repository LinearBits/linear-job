import type { ResumeMapping } from '../data/resumesApi';
import { clean, isCurrentRole, PRESENT_END, type CoachFinding } from './resumeCoachText';

const MONTHS: Readonly<Record<string, number>> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  sept: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

type DateFormatKind = 'year' | 'month-year' | 'numeric' | 'present';

export interface ParsedResumeDate {
  /** Months since year 0 (year * 12 + month). */
  month: number;
  kind: DateFormatKind;
}

/**
 * Reads the date shapes résumés use: `2021`, `Mar 2021`, `March 2021`,
 * `03/2021`, `2021-03`, `Present`. `edge` decides where a bare year lands:
 * a start year is January, an end year December.
 */
export function parseResumeDate(
  value: string | undefined,
  edge: 'start' | 'end',
  now: Date = new Date(),
): ParsedResumeDate | null {
  const text = clean(value).toLowerCase().replace(/[’']/g, '');
  if (!text) return null;
  if (PRESENT_END.test(text)) {
    return { month: now.getFullYear() * 12 + now.getMonth(), kind: 'present' };
  }
  let match = text.match(/^([a-z]{3,9})\.?,?\s+(\d{4})$/);
  if (match) {
    const month = MONTHS[match[1]!.slice(0, match[1]!.startsWith('sept') ? 4 : 3)];
    if (month === undefined) return null;
    return { month: Number(match[2]) * 12 + month, kind: 'month-year' };
  }
  match = text.match(/^(\d{1,2})[/.-](\d{4})$/);
  if (match) {
    const month = Number(match[1]) - 1;
    if (month < 0 || month > 11) return null;
    return { month: Number(match[2]) * 12 + month, kind: 'numeric' };
  }
  match = text.match(/^(\d{4})[/.-](\d{1,2})$/);
  if (match) {
    const month = Number(match[2]) - 1;
    if (month < 0 || month > 11) return null;
    return { month: Number(match[1]) * 12 + month, kind: 'numeric' };
  }
  match = text.match(/^(\d{4})$/);
  if (match) return { month: Number(match[1]) * 12 + (edge === 'start' ? 0 : 11), kind: 'year' };
  return null;
}

interface CoachTimelineEntry {
  index: number;
  label: string;
  company: string;
  start: number;
  end: number;
  current: boolean;
}

interface CoachTimelineGap {
  afterIndex: number;
  beforeIndex: number;
  months: number;
}

export interface CoachTimeline {
  entries: CoachTimelineEntry[];
  gaps: CoachTimelineGap[];
  overlaps: { a: number; b: number; months: number }[];
  first: number | null;
  last: number | null;
  /** Total months covered by at least one role (overlaps counted once). */
  coveredMonths: number;
}

const GAP_MONTHS = 4;

export function resumeTimeline(mapping: ResumeMapping, now: Date = new Date()): CoachTimeline {
  const entries: CoachTimelineEntry[] = [];
  (mapping.experience ?? []).forEach((entry, index) => {
    const start = parseResumeDate(entry.start, 'start', now);
    const current = isCurrentRole(entry);
    const end = current
      ? { month: now.getFullYear() * 12 + now.getMonth(), kind: 'present' as const }
      : parseResumeDate(entry.end, 'end', now);
    if (!start || !end || end.month < start.month) return;
    entries.push({
      index,
      label: clean(entry.role) || `Role ${index + 1}`,
      company: clean(entry.company),
      start: start.month,
      end: end.month,
      current,
    });
  });
  const sorted = [...entries].sort((a, b) => a.start - b.start || a.end - b.end);
  const gaps: CoachTimelineGap[] = [];
  const overlaps: CoachTimeline['overlaps'] = [];
  let reach: CoachTimelineEntry | null = null;
  let covered = 0;
  for (const entry of sorted) {
    if (!reach) {
      covered += entry.end - entry.start + 1;
      reach = entry;
      continue;
    }
    const gap = entry.start - reach.end - 1;
    if (gap >= GAP_MONTHS) {
      gaps.push({ afterIndex: reach.index, beforeIndex: entry.index, months: gap });
    }
    if (entry.start <= reach.end) {
      // Months are inclusive here, as in `covered` above.
      const months = Math.min(entry.end, reach.end) - entry.start + 1;
      if (months >= 2) overlaps.push({ a: reach.index, b: entry.index, months });
    }
    covered += Math.max(0, entry.end - Math.max(entry.start - 1, reach.end));
    if (entry.end > reach.end) reach = entry;
  }
  return {
    entries: sorted,
    gaps,
    overlaps,
    first: sorted.length ? Math.min(...sorted.map((e) => e.start)) : null,
    last: sorted.length ? Math.max(...sorted.map((e) => e.end)) : null,
    coveredMonths: covered,
  };
}

export function formatMonths(months: number): string {
  if (months < 12) return `${months} mo`;
  const years = Math.floor(months / 12);
  const rest = months % 12;
  return rest ? `${years} yr ${rest} mo` : `${years} yr`;
}

export function timelineFindings(mapping: ResumeMapping, now: Date): CoachFinding[] {
  const findings: CoachFinding[] = [];
  const kinds = new Set<DateFormatKind>();
  (mapping.experience ?? []).forEach((entry, index) => {
    const owner = clean(entry.role) || clean(entry.company) || `Role ${index + 1}`;
    const startText = clean(entry.start);
    const endText = clean(entry.end);
    const start = parseResumeDate(startText, 'start', now);
    const end = isCurrentRole(entry) ? null : parseResumeDate(endText, 'end', now);
    if (start) kinds.add(start.kind);
    if (end) kinds.add(end.kind);
    if (!startText) {
      findings.push({
        id: `dates:start:${index}`,
        check: 'dates',
        severity: 'warning',
        title: `No start date for ${owner}`,
        detail: 'Readers and ATS parsers both look for when each role began.',
        fieldPath: `experience.${index}.start`,
      });
    } else if (!start) {
      findings.push({
        id: `dates:start:${index}`,
        check: 'dates',
        severity: 'info',
        title: `Unusual start date for ${owner}`,
        detail: `“${startText}” — use “Mar 2021” or “2021”.`,
        fieldPath: `experience.${index}.start`,
      });
    }
    if (endText && !isCurrentRole(entry) && !end) {
      findings.push({
        id: `dates:end:${index}`,
        check: 'dates',
        severity: 'info',
        title: `Unusual end date for ${owner}`,
        detail: `“${endText}” — use “Jun 2024”, “2024” or “Present”.`,
        fieldPath: `experience.${index}.end`,
      });
    }
    if (start && end && end.month < start.month) {
      findings.push({
        id: `dates:order:${index}`,
        check: 'dates',
        severity: 'critical',
        title: `${owner} ends before it starts`,
        detail: `${startText} → ${endText}. Swap or fix the dates.`,
        fieldPath: `experience.${index}.end`,
      });
    }
  });
  const shapes = [...kinds].filter((kind) => kind !== 'present');
  if (shapes.length > 1) {
    findings.push({
      id: 'dates:mixed',
      check: 'dates',
      severity: 'info',
      title: 'Mixed date formats',
      detail: 'Pick one style (“Mar 2021” reads best) and use it for every role.',
      fieldPath: 'experience.0.start',
    });
  }

  const timeline = resumeTimeline(mapping, now);
  const label = (index: number) => {
    const entry = mapping.experience?.[index];
    return clean(entry?.company) || clean(entry?.role) || `Role ${index + 1}`;
  };
  for (const gap of timeline.gaps) {
    findings.push({
      id: `gap:${gap.afterIndex}:${gap.beforeIndex}`,
      check: 'timeline',
      severity: gap.months >= 12 ? 'warning' : 'info',
      title: `${formatMonths(gap.months)} gap after ${label(gap.afterIndex)}`,
      detail:
        'A one-line note (study, caregiving, a sabbatical, freelance) answers the question before it’s asked.',
      fieldPath: `experience.${gap.beforeIndex}.start`,
    });
  }
  for (const overlap of timeline.overlaps) {
    findings.push({
      id: `overlap:${overlap.a}:${overlap.b}`,
      check: 'timeline',
      severity: 'info',
      title: `${label(overlap.a)} and ${label(overlap.b)} overlap ${formatMonths(overlap.months)}`,
      detail: 'Fine for side work or a hand-over — make sure the dates are right.',
      fieldPath: `experience.${overlap.b}.start`,
    });
  }
  return findings;
}
