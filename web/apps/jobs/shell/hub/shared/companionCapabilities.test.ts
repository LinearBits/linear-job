import { describe, expect, it } from 'vitest';
import { openJobPayload } from './companionCapabilities';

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
          tab: 'job',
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
        tab: 'job',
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

  it('sends only the URL to an older Companion or when there is nothing to hand off', () => {
    expect(openJobPayload(URL, { applicationId: 'app-1', title: 'x' }, ['openJob'])).toEqual({
      url: URL,
    });
    expect(openJobPayload(URL, undefined, ['openJob', 'fastTrack'])).toEqual({ url: URL });
  });
});
