import { describe, expect, it } from 'vitest';
import { detectAts } from './atsTargeting';

describe('detectAts', () => {
  it('detects known ATS platforms from the apply URL host', () => {
    expect(detectAts('https://boards.greenhouse.io/acme/jobs/123')?.name).toBe('Greenhouse');
    expect(detectAts('https://jobs.lever.co/acme/abc')?.name).toBe('Lever');
    expect(detectAts('https://acme.wd1.myworkdayjobs.com/careers/job/x')?.name).toBe('Workday');
    expect(detectAts('https://qualcomm.eightfold.ai/careers/job/1')?.name).toBe('Eightfold');
    expect(detectAts('https://apply.careers.microsoft.com/careers/job/1')?.name).toBe('Eightfold');
    expect(
      detectAts('https://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/1')
        ?.name,
    ).toBe('Oracle Recruiting');
    expect(detectAts('https://career4.successfactors.com/career?company=acme')?.name).toBe(
      'SAP SuccessFactors',
    );
    expect(detectAts('https://careers-acme.icims.com/jobs/999')?.name).toBe('iCIMS');
    expect(detectAts('https://acme.taleo.net/careersection/x')?.name).toBe('Taleo');
    expect(detectAts('https://jobs.ashbyhq.com/acme/xyz')?.name).toBe('Ashby');
  });

  it('always appends the universal tips to platform-specific ones', () => {
    const gh = detectAts('https://boards.greenhouse.io/acme/jobs/1');
    expect(gh).not.toBeNull();
    expect(gh!.tips.length).toBeGreaterThan(1);
    expect(gh!.tips.some((t) => /single-column/i.test(t))).toBe(true);
  });

  it('returns null for unknown hosts or empty input', () => {
    expect(detectAts('https://careers.acme.com/job/1')).toBeNull();
    expect(detectAts('')).toBeNull();
    expect(detectAts(undefined)).toBeNull();
    expect(detectAts(null)).toBeNull();
  });
});
