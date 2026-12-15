import { describe, expect, it } from 'vitest';
import { sourceStatus } from './IngestSourcesList';
import { publicEvidenceUrl } from './jobsUi';
import type { IngestSource } from './jobsAdminApi';

function source(patch: Partial<IngestSource>): IngestSource {
  return {
    source: 'rippling',
    kind: 'ats',
    enabled: true,
    fetchCap: 2000,
    priority: 570,
    displayName: 'Rippling',
    description: '',
    homepageUrl: '',
    lastPolledAt: null,
    lastSucceededAt: null,
    lastError: '',
    lastJobCount: 0,
    ...patch,
  };
}

describe('sourceStatus', () => {
  it('uses current board results over a stale provider poll error', () => {
    expect(
      sourceStatus(
        source({
          lastError: 'all 4 boards polled failed',
          boardHealth: { enabled: 4, succeeded: 4, failed: 0 },
        }),
      ),
    ).toEqual({ tone: 'good', text: '4/4 boards last polled successfully' });
  });

  it('shows both successes and failures for a recovering provider', () => {
    expect(
      sourceStatus(source({ boardHealth: { enabled: 82, succeeded: 31, failed: 51 } })),
    ).toEqual({
      tone: 'warn',
      text: '31/82 boards last polled successfully · 51 last failed',
    });
  });

  it('keeps feed errors visible', () => {
    expect(sourceStatus(source({ kind: 'feed', lastError: 'feed unavailable' }))).toEqual({
      tone: 'bad',
      text: 'feed unavailable',
    });
  });

  it('allows only http(s) URLs without embedded credentials in publicEvidenceUrl', () => {
    expect(publicEvidenceUrl('https://boards.greenhouse.io/acme/jobs/1')).toBe(
      'https://boards.greenhouse.io/acme/jobs/1',
    );
    expect(publicEvidenceUrl('javascript:alert(1)')).toBeUndefined();
    expect(publicEvidenceUrl('data:text/html,hi')).toBeUndefined();
    expect(publicEvidenceUrl('https://user:pass@example.com/job')).toBeUndefined();
  });
});
