import { beforeEach, describe, expect, it, vi } from 'vitest';

const platformFetchResult = vi.fn();
vi.mock('@jobs/platform/api/platformClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/platform/api/platformClient')>()),
  platformFetchResult: (...args: unknown[]) => platformFetchResult(...args),
}));

import { ApiRequestError } from '@jobs/platform/api/platformClient';
import { applyByEmail, emailApplyPreview, employerApplyAddress } from './emailApply';

const APP_ID = '00000000-0000-4000-8000-000000000001';

/** Answers like platformFetchResult: an error body goes to onErrorBody. */
function answer(status: number, body: Record<string, unknown>) {
  platformFetchResult.mockImplementationOnce(
    async (_path: string, init: { onErrorBody?: (b: unknown) => void }) => {
      if (status >= 400) {
        init.onErrorBody?.(body);
        return { ok: false, status, error: String(body.error ?? `Request failed (${status})`) };
      }
      return { ok: true, status, data: body };
    },
  );
}

describe('applyByEmail', () => {
  beforeEach(() => platformFetchResult.mockReset());

  it('returns the updated application on 200', async () => {
    answer(200, { application: { id: APP_ID, status: 'applied' }, creditsBalance: 4 });
    await expect(applyByEmail(APP_ID)).resolves.toEqual({
      status: 'sent',
      application: { id: APP_ID, status: 'applied' },
      creditsBalance: 4,
    });
    expect(platformFetchResult).toHaveBeenCalledWith(
      `/api/jobs/applications/${APP_ID}/apply-by-email`,
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('reports a 202 as pending, with no application', async () => {
    answer(202, { status: 'pending', message: 'delivery is pending', creditsBalance: 3 });
    await expect(applyByEmail(APP_ID)).resolves.toEqual({
      status: 'pending',
      message: 'delivery is pending',
      creditsBalance: 3,
    });
  });

  it('reports a 409 needs_review instead of throwing its missing error text', async () => {
    answer(409, { status: 'needs_review', message: 'needs review', creditsBalance: 3 });
    await expect(applyByEmail(APP_ID)).resolves.toEqual({
      status: 'needs_review',
      message: 'needs review',
      creditsBalance: 3,
    });
  });

  it('reports a 429 pacing hold with its time', async () => {
    answer(429, {
      error: 'AI Apply is spacing out applications.',
      status: 'held',
      hold: { reason: 'site', until: '2026-12-15T10:30:00Z' },
    });
    await expect(applyByEmail(APP_ID)).resolves.toEqual({
      status: 'held',
      message: 'AI Apply is spacing out applications.',
      until: '2026-12-15T10:30:00Z',
    });
  });

  it('throws any other refusal with its status', async () => {
    answer(409, { error: 'an AI Apply run is already open for this application' });
    const err = await applyByEmail(APP_ID).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiRequestError);
    expect(err).toMatchObject({
      status: 409,
      message: 'an AI Apply run is already open for this application',
    });
  });
});

describe('emailApplyPreview', () => {
  it('writes the email as the server does', () => {
    const preview = emailApplyPreview({
      job: {
        applyEmail: '',
        applyUrl: 'mailto:jobs@acme.test?subject=Hi',
        title: 'x',
        companyName: 'y',
      },
      application: {
        jobTitle: 'Platform Engineer',
        jobCompany: 'Acme',
        coverLetterId: 'cl-1',
        resumeId: 'r1',
        resumeVariantId: 'v1',
      },
      profile: {
        fullName: 'Sam Lee',
        phone: '+1 555 0100',
        linkedinUrl: '',
        githubUrl: 'https://github.com/sam',
        portfolioUrl: '',
        applyInboxAddress: 'sam@apply.example.test',
      },
      coverLetters: [
        { id: 'cl-1', title: 'Acme letter', body: '  Dear Acme,\nI build platforms.  ' },
      ],
    });
    expect(preview).toEqual({
      to: 'jobs@acme.test',
      replyTo: 'sam@apply.example.test',
      subject: 'Application: Platform Engineer — Sam Lee',
      body: [
        'Hello,',
        '',
        'Please find my application for Platform Engineer at Acme.',
        '',
        'Name: Sam Lee',
        'Email: sam@apply.example.test',
        'Phone: +1 555 0100',
        'GitHub: https://github.com/sam',
        '',
        '--- Cover letter ---',
        'Dear Acme,\nI build platforms.',
        '',
        'Thank you,',
        'Sam Lee',
      ].join('\n'),
      attachment: 'Your tailored résumé for this role (Word document)',
      coverLetterTitle: 'Acme letter',
    });
  });

  it('prefers the stored apply email over a mailto link', () => {
    expect(employerApplyAddress({ applyEmail: 'hr@acme.test', applyUrl: 'mailto:x@y.test' })).toBe(
      'hr@acme.test',
    );
    expect(employerApplyAddress({ applyEmail: '', applyUrl: 'https://acme.test/apply' })).toBe('');
  });
});
