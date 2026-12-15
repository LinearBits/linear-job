/**
 * @vitest-environment happy-dom
 */
import { beforeEach, describe, expect, it } from 'vitest';
import type { JobSummary } from '@jobs/lib/types/jobTypes';
import {
  clearGuestApplications,
  createGuestApplication,
  createGuestApplicationByJobId,
  createGuestApplicationFromUrl,
  listGuestApplications,
  updateGuestApplication,
} from './applicationsStore';

const APPLIED_ON = '2026-10-01T12:00:00.000Z';

describe('guest applications from an import', () => {
  beforeEach(() => clearGuestApplications());

  it.each(['local-resume-new', null])(
    'clears the old tailored attachment when the base becomes %s',
    (resumeId) => {
      const app = createGuestApplicationByJobId('job-1', 'Engineer', 'Acme');
      updateGuestApplication(app.id, {
        resumeId: 'local-resume-old',
        resumeVariantId: 'variant-old',
      });
      updateGuestApplication(app.id, { notes: 'Keep the selection' });
      expect(listGuestApplications()[0]?.resumeVariantId).toBe('variant-old');
      updateGuestApplication(app.id, { resumeId });
      expect(listGuestApplications()[0]).toMatchObject({ resumeId, resumeVariantId: null });
    },
  );

  it('keeps an explicitly supplied replacement variant', () => {
    const app = createGuestApplicationByJobId('job-1', 'Engineer', 'Acme');
    updateGuestApplication(app.id, {
      resumeId: 'local-resume-old',
      resumeVariantId: 'variant-old',
    });
    updateGuestApplication(app.id, {
      resumeId: 'local-resume-new',
      resumeVariantId: 'variant-new',
    });
    expect(listGuestApplications()[0]).toMatchObject({
      resumeId: 'local-resume-new',
      resumeVariantId: 'variant-new',
    });
  });

  it('keeps the sheet stage and applied date for a catalog job', () => {
    const app = createGuestApplicationByJobId('job-1', 'Engineer', 'Acme', 'applied', APPLIED_ON);
    expect(app.status).toBe('applied');
    expect(app.appliedAt).toBe(APPLIED_ON);
  });

  it('keeps the applied date for a link from another site', () => {
    const app = createGuestApplicationFromUrl({
      url: 'https://acme.example/jobs/1',
      title: 'Engineer',
      company: 'Acme',
      status: 'applied',
      appliedAt: APPLIED_ON,
    });
    expect(app.status).toBe('applied');
    expect(app.appliedAt).toBe(APPLIED_ON);
  });

  it('only moves a tracked job forward', () => {
    const first = createGuestApplicationByJobId('job-1', 'Engineer', 'Acme');
    updateGuestApplication(first.id, { status: 'offer' });
    expect(createGuestApplicationByJobId('job-1', 'Engineer', 'Acme', 'applied').status).toBe(
      'offer',
    );
    expect(createGuestApplicationByJobId('job-1', 'Engineer', 'Acme').status).toBe('offer');

    const saved = createGuestApplicationByJobId('job-2', 'Designer', 'Beta');
    const promoted = createGuestApplicationByJobId(
      'job-2',
      'Designer',
      'Beta',
      'applied',
      APPLIED_ON,
    );
    expect(promoted.id).toBe(saved.id);
    expect(promoted.status).toBe('applied');
    expect(promoted.appliedAt).toBe(APPLIED_ON);
  });

  it('never takes a tracked role back to Saved when it is saved again', () => {
    const job = { id: 'job-3', title: 'Engineer', companyName: 'Acme' } as JobSummary;
    const first = createGuestApplication(job);
    updateGuestApplication(first.id, { status: 'interviewing' });
    const again = createGuestApplication(job);
    expect(again.id).toBe(first.id);
    expect(again.status).toBe('interviewing');
    expect(listGuestApplications().find((app) => app.id === first.id)?.status).toBe('interviewing');
    expect(createGuestApplication(job, 'offer').status).toBe('offer');
  });
});
