// Week math is timezone-sensitive by design (claimants certify local calendar
// weeks); pin a DST-observing zone so assertions are deterministic everywhere.
process.env.TZ = 'America/Chicago';

import { describe, expect, it } from 'vitest';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { WORK_SEARCH_STATES } from './stateRegistry';
import {
  deriveRow,
  enumerateWeekEndings,
  fmtFormDate,
  fmtShortDate,
  groupByWeek,
  localDateOf,
  partitionEligible,
  snapToWeekEnding,
  weekEndingOf,
} from './workSearchEntries';

function app(overrides: Partial<Application> = {}): Application {
  return {
    id: 'app-1',
    jobId: 'job-1',
    status: 'applied',
    notes: '',
    resumeId: null,
    resumeVariantId: null,
    jobTitle: 'Frontend Engineer',
    jobCompany: 'Acme Corp',
    job: null,
    appliedAt: '2026-07-21T15:00:00.000Z',
    createdAt: '2026-07-20T12:00:00.000Z',
    updatedAt: '2026-07-21T15:00:00.000Z',
    ...overrides,
  };
}

describe('weekEndingOf', () => {
  it('maps a Saturday 23:59 local to that same Saturday', () => {
    // 2026-07-25 is a Saturday; 23:59 Chicago = 04:59Z Sunday.
    expect(weekEndingOf('2026-07-25T23:59:59-05:00', 6)).toBe('2026-07-25');
  });

  it('maps Sunday 00:00 local to the following Saturday', () => {
    expect(weekEndingOf('2026-07-26T00:00:00-05:00', 6)).toBe('2026-08-01');
  });

  it('uses the LOCAL date, not the UTC date, at week boundaries', () => {
    // Friday 11:30pm Chicago is Saturday 04:30 UTC. UTC bucketing would push
    // this into the next benefit week; local keeps it in the imminent one.
    expect(weekEndingOf('2026-07-25T04:30:00.000Z', 6)).toBe('2026-07-25');
  });

  it('supports Sunday-ending states (NY-style)', () => {
    // 2026-07-26 is a Sunday.
    expect(weekEndingOf('2026-07-26T12:00:00-05:00', 0)).toBe('2026-07-26');
    expect(weekEndingOf('2026-07-27T12:00:00-05:00', 0)).toBe('2026-08-02');
  });

  it('is stable across the spring-forward week', () => {
    // US DST starts 2026-03-08; every day that week still lands on 2026-03-14.
    for (let day = 8; day <= 14; day++) {
      expect(weekEndingOf(`2026-03-${String(day).padStart(2, '0')}T12:00:00-05:00`, 6)).toBe(
        '2026-03-14',
      );
    }
  });

  it('is stable across the fall-back week and year boundaries', () => {
    expect(weekEndingOf('2026-11-01T12:00:00-06:00', 6)).toBe('2026-11-07');
    expect(weekEndingOf('2026-12-30T12:00:00-06:00', 6)).toBe('2027-01-02');
    expect(weekEndingOf('2028-02-29T12:00:00-06:00', 6)).toBe('2028-03-04');
  });
});

describe('enumerateWeekEndings', () => {
  it('yields consecutive 7-day-apart dates across DST transitions', () => {
    const weeks = enumerateWeekEndings('2026-02-28', '2026-04-04');
    expect(weeks).toEqual([
      '2026-02-28',
      '2026-03-07',
      '2026-03-14',
      '2026-03-21',
      '2026-03-28',
      '2026-04-04',
    ]);
  });

  it('throws beyond the range cap', () => {
    expect(() => enumerateWeekEndings('2020-01-04', '2026-01-03')).toThrow(/exceeds/);
  });
});

describe('date formatting', () => {
  it('formats week endings as MM/DD/YYYY and row dates as M/D', () => {
    expect(fmtFormDate('2026-07-25')).toBe('07/25/2026');
    expect(fmtShortDate('2026-07-05')).toBe('7/5');
  });

  it('snaps arbitrary dates to their week ending', () => {
    expect(snapToWeekEnding('2026-07-22', 6)).toBe('2026-07-25');
    expect(snapToWeekEnding('2026-07-25', 6)).toBe('2026-07-25');
  });
});

describe('partitionEligible', () => {
  it('includes every submitted status with a date, including withdrawn', () => {
    const apps = (['applied', 'interviewing', 'offer', 'rejected', 'withdrawn'] as const).map(
      (status, i) => app({ id: `a${i}`, status }),
    );
    const { eligible, excluded } = partitionEligible(apps);
    expect(eligible).toHaveLength(5);
    expect(excluded).toHaveLength(0);
  });

  it('excludes saved rows even when they somehow carry a date', () => {
    const { eligible, excluded } = partitionEligible([app({ status: 'saved' })]);
    expect(eligible).toHaveLength(0);
    expect(excluded[0]).toMatchObject({ reason: 'not_submitted', status: 'saved' });
  });

  it('excludes dateless submitted rows but surfaces the tracked-on date', () => {
    const { eligible, excluded } = partitionEligible([app({ appliedAt: null })]);
    expect(eligible).toHaveLength(0);
    expect(excluded[0]).toMatchObject({
      reason: 'missing_date',
      candidateDate: localDateOf('2026-07-20T12:00:00.000Z'),
    });
  });

  it('promotes dateless rows only under the explicit opt-in, flagged', () => {
    const { eligible } = partitionEligible([app({ appliedAt: null })], {
      useCreatedAtFallback: true,
    });
    expect(eligible).toHaveLength(1);
    const [promoted] = eligible;
    expect(promoted?.dateFromCreatedAt).toBe(true);
    const row = deriveRow(promoted!.application, promoted!.contactDate, 6, {
      dateFromCreatedAt: true,
    });
    expect(row.warnings).toContain('date_from_created_at');
  });
});

describe('deriveRow', () => {
  it('derives all columns from a fully-populated application', () => {
    const row = deriveRow(
      app({
        capturedLocation: 'Chicago, IL',
        canonicalUrl: 'https://www.acme.com/careers/123',
        status: 'interviewing',
      }),
      '2026-07-21',
      6,
    );
    expect(row).toMatchObject({
      employerName: 'Acme Corp',
      employerAddress: 'Chicago, IL - acme.com',
      personContacted: '',
      methodOfContact: 'Online',
      typeOfWork: 'Frontend Engineer',
      resultShort: 'Interview',
      resultLong: 'Interview scheduled',
      weekEnding: '2026-07-25',
    });
    expect(row.warnings).toHaveLength(0);
  });

  it('prefers canonicalUrl over sourceUrl and survives invalid URLs', () => {
    const row = deriveRow(
      app({
        sourceUrl: 'not a url',
        canonicalUrl: 'https://boards.greenhouse.io/acme/jobs/1',
      }),
      '2026-07-21',
      6,
    );
    expect(row.employerAddress).toBe('boards.greenhouse.io');
  });

  it('reports Email when the application or job indicates an email channel', () => {
    expect(deriveRow(app({ applyMethod: 'email' }), '2026-07-21', 6).methodOfContact).toBe('Email');
    const withJob = app({
      job: { applyEmail: 'jobs@acme.com', applicationChannel: 'email' } as Application['job'],
    });
    expect(deriveRow(withJob, '2026-07-21', 6).methodOfContact).toBe('Email');
  });

  it('handles guest-shaped rows (no job, no applyMethod, no canonicalUrl)', () => {
    const row = deriveRow(
      app({ job: null, sourceUrl: 'https://www.example.com/job', capturedLocation: '' }),
      '2026-07-21',
      6,
    );
    expect(row.methodOfContact).toBe('Online');
    expect(row.employerAddress).toBe('example.com');
    expect(row.warnings).toHaveLength(0);
  });

  it('never fabricates: empty fields stay blank and carry warnings', () => {
    const row = deriveRow(
      app({ jobCompany: '', jobTitle: '', capturedLocation: '' }),
      '2026-07-21',
      6,
    );
    expect(row.employerName).toBe('');
    expect(row.employerAddress).toBe('');
    expect(row.typeOfWork).toBe('');
    expect(row.warnings).toEqual(
      expect.arrayContaining(['missing_company', 'missing_address', 'missing_title']),
    );
  });
});

describe('groupByWeek', () => {
  const IL = WORK_SEARCH_STATES.IL;

  it('includes empty weeks inside the range and flags deficiency', () => {
    const row = deriveRow(app(), '2026-07-21', 6);
    const { weeks } = groupByWeek([row], '2026-07-18', '2026-08-01', IL);
    expect(weeks.map((w) => w.weekEnding)).toEqual(['2026-07-18', '2026-07-25', '2026-08-01']);
    expect(weeks[0]?.entries).toHaveLength(0);
    expect(weeks[0]?.deficient).toBe(true);
    expect(weeks[1]?.entries).toHaveLength(1);
    expect(weeks[1]?.deficient).toBe(false);
  });

  it('surfaces rows outside the range instead of dropping them', () => {
    const inside = deriveRow(app({ id: 'in' }), '2026-07-21', 6);
    const outside = deriveRow(app({ id: 'out' }), '2026-06-01', 6);
    const { weeks, outsideRange } = groupByWeek([inside, outside], '2026-07-25', '2026-07-25', IL);
    expect(weeks[0]?.entries.map((r) => r.applicationId)).toEqual(['in']);
    expect(outsideRange.map((r) => r.applicationId)).toEqual(['out']);
  });

  it('orders entries deterministically by date then id', () => {
    const a = deriveRow(app({ id: 'b' }), '2026-07-21', 6);
    const b = deriveRow(app({ id: 'a' }), '2026-07-21', 6);
    const c = deriveRow(app({ id: 'z' }), '2026-07-20', 6);
    const { weeks } = groupByWeek([a, b, c], '2026-07-25', '2026-07-25', IL);
    expect(weeks[0]?.entries.map((r) => r.applicationId)).toEqual(['z', 'a', 'b']);
  });

  it('keeps an accepted application on the record', () => {
    const accepted = app({ status: 'accepted' });
    const { eligible, excluded } = partitionEligible([accepted]);
    expect(eligible).toHaveLength(1);
    expect(excluded).toHaveLength(0);
  });
});
