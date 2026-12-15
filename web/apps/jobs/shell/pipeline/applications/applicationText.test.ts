import { describe, expect, it } from 'vitest';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import {
  applicationPlace,
  applicationTitle,
  postingNotice,
  shortLocation,
  stageEvent,
} from './applicationText';

function app(patch: Partial<Application>): Application {
  return {
    id: 'a1',
    jobId: 'j1',
    status: 'saved',
    notes: '',
    resumeId: null,
    resumeVariantId: null,
    jobTitle: 'Backend Engineer',
    jobCompany: 'Acme',
    job: null,
    appliedAt: null,
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-11-05T00:00:00Z',
    ...patch,
  };
}

describe('shortLocation', () => {
  it('keeps one place and counts the rest', () => {
    expect(shortLocation('Austin, TX; REMOTE (US)')).toBe('Austin, TX · Remote');
    expect(shortLocation('Austin, TX, USA')).toBe('Austin, TX');
    expect(shortLocation('Germany, France, Spain, Italy, Poland')).toBe('Germany +4');
    expect(shortLocation('Portland, OR')).toBe('Portland, OR');
  });

  it('normalizes remote spellings and drops placeholders', () => {
    expect(shortLocation('REMOTE (US)')).toBe('Remote (United States)');
    expect(shortLocation('Fully remote')).toBe('Remote');
    expect(shortLocation('null')).toBe('');
    expect(shortLocation('Other', true)).toBe('Remote');
    expect(shortLocation(undefined)).toBe('');
  });

  it('prefers the captured place, then the posting’s', () => {
    expect(applicationPlace(app({ capturedLocation: 'Berlin' }))).toBe('Berlin');
    expect(
      applicationPlace(app({ job: { location: '', remote: true } as Application['job'] })),
    ).toBe('Remote');
  });
});

describe('stageEvent', () => {
  it('names the event that put the card in its stage, from the right field', () => {
    expect(stageEvent(app({ status: 'saved' }))).toEqual({
      verb: 'Saved',
      at: '2026-11-01T00:00:00Z',
    });
    expect(stageEvent(app({ status: 'applied', appliedAt: '2026-11-03T00:00:00Z' }))).toEqual({
      verb: 'Applied',
      at: '2026-11-03T00:00:00Z',
    });
    expect(stageEvent(app({ status: 'withdrawn' })).verb).toBe('Withdrawn');
    expect(stageEvent(app({ status: 'rejected' })).at).toBe('2026-11-05T00:00:00Z');
  });

  it('times a later stage from its pipeline move, not from an unrelated edit', () => {
    const loop = app({
      status: 'interviewing',
      appliedAt: '2026-07-10T00:00:00Z',
      pipelineActivityAt: '2026-10-12T00:00:00Z',
      updatedAt: '2026-11-17T18:00:00Z',
    });
    expect(stageEvent(loop)).toEqual({ verb: 'Interviewing ·', at: '2026-10-12T00:00:00Z' });
    // An auto-close keeps the activity time; the close itself is the update.
    expect(
      stageEvent(app({ ...loop, status: 'no_response', updatedAt: '2026-11-18T00:00:00Z' })).at,
    ).toBe('2026-11-18T00:00:00Z');
  });

  it('falls back from a blank catalog title to the captured one', () => {
    expect(applicationTitle(app({ job: { title: ' ' } as Application['job'] }))).toBe(
      'Backend Engineer',
    );
  });
});

describe('postingNotice', () => {
  const withJob = (status: 'active' | 'gone' | 'unverified') =>
    app({ job: { title: 'Backend Engineer', status } as Application['job'] });

  it('marks closed and unverified postings, which can no longer be applied to', () => {
    expect(postingNotice(withJob('gone'))?.label).toBe('Posting closed');
    expect(postingNotice(withJob('unverified'))).toEqual({
      label: 'Unverified posting',
      title: expect.stringMatching(/can no longer confirm this posting is open/),
    });
  });

  it('says nothing about a live posting or a role with no catalog posting', () => {
    expect(postingNotice(withJob('active'))).toBeNull();
    expect(postingNotice(app({ job: null }))).toBeNull();
  });
});
