/**
 * @vitest-environment happy-dom
 */
import { describe, expect, it, vi } from 'vitest';
import { formatHubDate } from '@jobs/lib/format/formatDate';
import { htmlToPlainText } from '@jobs/shell/jobs/data/jobDigest';
import { sanitizePdfText } from '@jobs/shell/hub/workSearch/formAdapter';
import { csvCell } from '@jobs/shell/employer/employerIntelligence';
import { deleteSavedSearch } from '@jobs/shell/jobs/data/jobsApi';

describe('Batch 5 frontend bug regressions', () => {
  it('formatHubDate guards empty and invalid timestamps', () => {
    expect(formatHubDate('')).toBe('—');
    expect(formatHubDate('not-a-timestamp')).toBe('—');
    expect(formatHubDate('2026-11-12T12:00:00Z')).toContain('2026');
  });

  it('htmlToPlainText does not throw on out-of-range numeric HTML entities', () => {
    const out = htmlToPlainText(
      '&lt;p&gt;Senior Engineer &#9999999; &#xFFFFFFF; &amp;lt;script&amp;gt;&lt;/p&gt;',
    );
    expect(out).toContain('Senior Engineer');
    expect(out).not.toContain('9999999');
  });

  it('sanitizePdfText removes non-WinAnsi glyphs while preserving WinAnsi punctuation', () => {
    const sanitized = sanitizePdfText('Staff ★ Role → łódź… “quoted”\nnext\u200Bline');
    expect(sanitized).toBe('Staff Role -> lódz… “quoted” nextline');
    for (const ch of sanitized) {
      const cp = ch.codePointAt(0) ?? 0;
      expect(cp).toBeLessThanOrEqual(0x2122);
    }
  });

  it('csvCell escapes formula prefixes even with leading whitespace, tabs, or carriage returns', () => {
    expect(csvCell('\t=CMD()')).toBe('"\'\t=CMD()"');
    expect(csvCell('\r+SUM(A1)')).toBe('"\'\r+SUM(A1)"');
    expect(csvCell('  -1+1')).toBe('"\'  -1+1"');
    expect(csvCell('@IMPORT')).toBe('"\'@IMPORT"');
    expect(csvCell('Jane "Ace" Doe')).toBe('"Jane ""Ace"" Doe"');
  });

  it('deleteSavedSearch short-circuits guest local-* IDs without network calls', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    try {
      await expect(deleteSavedSearch('local-123')).resolves.toBe(false);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
