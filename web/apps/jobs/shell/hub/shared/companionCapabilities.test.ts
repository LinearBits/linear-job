import { describe, expect, it } from 'vitest';
import {
  encodeCompanionResumeId,
  isPlainPrimaryClick,
  openJobPayload,
} from './companionCapabilities';

const URL = 'https://boards.example.com/acme/123';

describe('openJobPayload', () => {
  it('names the application, the catalog job, and the posting for a Companion that takes handoffs', () => {
    expect(
      openJobPayload(
        URL,
        {
          applicationId: 'app-1',
          jobId: 'job-1',
          title: ' Staff Engineer ',
          company: 'Acme',
          resumeId: encodeCompanionResumeId('res-1', 'var-2'),
          tab: 'job',
          openFastTrack: true,
        },
        ['openJob', 'fastTrack'],
      ),
    ).toEqual({
      url: URL,
      applicationId: 'app-1',
      catalogJobId: 'job-1',
      handoff: {
        applicationId: 'app-1',
        jobId: 'job-1',
        title: 'Staff Engineer',
        company: 'Acme',
        resumeId: 'res-1::var-2',
        tab: 'job',
        openFastTrack: true,
      },
    });
  });

  it('always carries title and company, so a hop to the employer’s site still matches', () => {
    const payload = openJobPayload(URL, { applicationId: 'app-1' }, ['fastTrack']);
    expect(payload).toEqual({
      url: URL,
      applicationId: 'app-1',
      handoff: { applicationId: 'app-1', title: '', company: '' },
    });
  });

  it('keeps core handoff fields and strips only openFastTrack when fastTrack is absent', () => {
    expect(
      openJobPayload(
        URL,
        {
          applicationId: 'app-1',
          jobId: 'job-1',
          title: 'Staff Engineer',
          company: 'Acme',
          resumeId: 'res-1::var-2',
          tab: 'apply',
          openFastTrack: true,
        },
        ['openJob'],
      ),
    ).toEqual({
      url: URL,
      applicationId: 'app-1',
      catalogJobId: 'job-1',
      handoff: {
        applicationId: 'app-1',
        jobId: 'job-1',
        title: 'Staff Engineer',
        company: 'Acme',
        resumeId: 'res-1::var-2',
        tab: 'apply',
      },
    });
  });

  it('sends only the URL to an older Companion or when there is nothing to hand off', () => {
    expect(openJobPayload(URL, { applicationId: 'app-1', title: 'x' }, [])).toEqual({
      url: URL,
    });
    expect(openJobPayload(URL, undefined, ['openJob', 'fastTrack'])).toEqual({ url: URL });
  });
});

describe('encodeCompanionResumeId & isPlainPrimaryClick', () => {
  it('encodes resume variants without double-appending and detects plain primary clicks', () => {
    expect(encodeCompanionResumeId('res-1', 'var-1')).toBe('res-1::var-1');
    expect(encodeCompanionResumeId('res-1::var-1', 'var-2')).toBe('res-1::var-1');
    expect(encodeCompanionResumeId('res-1', null)).toBe('res-1');
    expect(encodeCompanionResumeId('', 'var-1')).toBeUndefined();

    expect(
      isPlainPrimaryClick({
        button: 0,
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
      }),
    ).toBe(true);
    expect(
      isPlainPrimaryClick({
        button: 0,
        metaKey: true,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
      }),
    ).toBe(false);
    expect(
      isPlainPrimaryClick({
        button: 1,
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
      }),
    ).toBe(false);
  });
});
