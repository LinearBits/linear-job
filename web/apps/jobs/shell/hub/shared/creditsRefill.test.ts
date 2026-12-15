import { describe, expect, it } from 'vitest';
import { nextCreditRefill } from './creditsRefill';

describe('nextCreditRefill', () => {
  it('is 00:00 UTC on the 1st of the next UTC month', () => {
    expect(nextCreditRefill(new Date('2026-11-16T12:00:00Z')).toISOString()).toBe(
      '2026-12-01T00:00:00.000Z',
    );
  });

  it('rolls the year over in December', () => {
    expect(nextCreditRefill(new Date('2026-12-31T23:59:00Z')).toISOString()).toBe(
      '2027-01-01T00:00:00.000Z',
    );
  });

  it('reads the month in UTC, not local time', () => {
    // 23:30 UTC on Nov 30 is already Dec 1 east of UTC; the grant period is still November.
    expect(nextCreditRefill(new Date('2026-11-30T23:30:00Z')).toISOString()).toBe(
      '2026-12-01T00:00:00.000Z',
    );
  });
});
