import { describe, expect, it } from 'vitest';
import { parseResume } from '../engine';
import {
  MAX_INPUT_CHARACTERS,
  SAMPLE_RESUME,
  confidencePercent,
  countWords,
  formatDateRange,
  formatDuration,
  formatMetricLabel,
  portableResumeJson,
  reviewNotices,
  validateResumeText,
} from './resumeUtils';

describe('resume utilities', () => {
  it('counts words across uneven whitespace', () => {
    expect(countWords('  Product\nengineer\tbuilding useful tools  ')).toBe(5);
    expect(countWords('   ')).toBe(0);
  });

  it('caps résumé text at 200,000 characters', () => {
    expect(validateResumeText('a'.repeat(MAX_INPUT_CHARACTERS))).toBeNull();
    expect(validateResumeText('a'.repeat(MAX_INPUT_CHARACTERS + 1))).toContain('200,000');
  });

  it('formats parser metadata for compact display', () => {
    expect(formatDuration(284)).toBe('284 ms');
    expect(formatDuration(1250)).toBe('1.25 s');
    expect(formatDuration(12_340)).toBe('12.3 s');
    expect(formatDuration(-1)).toBe('—');
    expect(formatMetricLabel('bullet_count')).toBe('Bullet count');
    expect(formatMetricLabel('sectionsFound')).toBe('Sections Found');
    expect(formatDateRange('2021', '', true)).toBe('2021 — Present');
  });

  it('reads confidence as a clamped whole percentage', () => {
    expect(confidencePercent(0.876)).toBe(88);
    expect(confidencePercent(73.4)).toBe(73);
    expect(confidencePercent(140)).toBe(100);
    expect(confidencePercent(Number.NaN)).toBe(0);
  });

  it('lists review notices once, missing fields first, without blanks', () => {
    expect(
      reviewNotices({
        missingFields: ['email', 'email'],
        warnings: ['', 'Dates look ambiguous', 'Missing or unclear: email'],
      }),
    ).toEqual(['Missing or unclear: email', 'Dates look ambiguous']);
  });

  it('serializes the portable result with the parser, résumé, and diagnostics only', () => {
    const result = parseResume(SAMPLE_RESUME, 'unified-v1');
    const portable = JSON.parse(portableResumeJson(result)) as Record<string, unknown>;
    expect(Object.keys(portable)).toEqual(['parser', 'resume', 'diagnostics']);
    expect(portable['resume']).toEqual(result.resume);
  });
});
