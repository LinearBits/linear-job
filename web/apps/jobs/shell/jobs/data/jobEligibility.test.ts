import { describe, expect, it } from 'vitest';
import { jobEligibility } from './jobEligibility';

describe('job application eligibility', () => {
  const now = Date.parse('2026-11-19T12:00:00Z');
  const date = (days: number) => new Date(now - days * 86_400_000).toISOString();
  it.each([
    [29.999, 'current', true],
    [30, 'old', false],
    [59.999, 'old', false],
    [60, 'very_old', false],
  ])('categorizes %s days at exact elapsed-time boundaries', (age, category, canApply) => {
    expect(
      jobEligibility({ status: 'active', postedAt: date(Number(age)), firstSeenAt: date(0) }, now),
    ).toMatchObject({ category, canApply });
  });
  it('does not let recrawling or a changed posting date reset known age', () => {
    for (const [posted, seen] of [
      [45, 0],
      [0, 45],
    ]) {
      expect(
        jobEligibility({ status: 'active', postedAt: date(posted!), firstSeenAt: date(seen!) }, now)
          .canApply,
      ).toBe(false);
    }
  });
  it('preserves unknown dates but blocks listings known for at least 30 days', () => {
    expect(jobEligibility({ status: 'active', firstSeenAt: date(0) }, now).category).toBe(
      'unknown',
    );
    expect(jobEligibility({ status: 'active', firstSeenAt: date(30) }, now).canApply).toBe(false);
    expect(
      jobEligibility({ status: 'active', postedAt: 'invalid', firstSeenAt: date(30) }, now)
        .canApply,
    ).toBe(false);
    expect(
      jobEligibility({ status: 'active', postedAt: date(-1), firstSeenAt: date(0) }, now).category,
    ).toBe('unknown');
  });
  it('honors a server block when local dates are incomplete', () => {
    expect(
      jobEligibility(
        {
          status: 'active',
          firstSeenAt: date(0),
          applicationEligibility: { category: 'old', canApply: false, reason: 'Old posting' },
        },
        now,
      ).canApply,
    ).toBe(false);
  });
  it('rechecks a cached evergreen decision against both deadlines', () => {
    const job = {
      status: 'active',
      firstSeenAt: date(45),
      lastSeenAt: date(2),
      applicationEligibility: { category: 'evergreen', canApply: true, reason: 'Confirmed' },
    } as const;
    expect(jobEligibility(job, now)).toMatchObject({ category: 'evergreen', canApply: true });
    expect(jobEligibility(job, now + 1)).toMatchObject({ category: 'old', canApply: false });
    expect(jobEligibility({ ...job, postedAt: date(90) }, now)).toMatchObject({
      category: 'very_old',
      canApply: false,
    });
  });
  it('blocks closed listings even when newly posted', () => {
    expect(
      jobEligibility({ status: 'gone', postedAt: date(0), firstSeenAt: date(0) }, now),
    ).toMatchObject({ category: 'closed', canApply: false });
  });
  it('blocks postings its source can no longer confirm', () => {
    expect(
      jobEligibility({ status: 'unverified', postedAt: date(0), firstSeenAt: date(0) }, now),
    ).toMatchObject({ category: 'unverified', canApply: false, label: 'Unverified' });
  });
  it('keeps 30–89 day active evergreen postings applyable when confirmed within 48h', () => {
    expect(
      jobEligibility(
        {
          status: 'active',
          postedAt: date(45),
          firstSeenAt: date(45),
          lastSeenAt: date(0.5),
        },
        now,
      ),
    ).toMatchObject({
      category: 'evergreen',
      canApply: true,
      label: 'Evergreen · confirmed active',
    });
    expect(
      jobEligibility(
        {
          status: 'active',
          postedAt: date(45),
          firstSeenAt: date(45),
          lastSeenAt: date(3),
        },
        now,
      ).canApply,
    ).toBe(false);
    expect(
      jobEligibility(
        {
          status: 'active',
          postedAt: date(95),
          firstSeenAt: date(95),
          lastSeenAt: date(0.5),
        },
        now,
      ).canApply,
    ).toBe(false);
  });
});
