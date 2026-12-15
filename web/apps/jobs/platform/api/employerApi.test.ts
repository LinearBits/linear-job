import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@linearbits/shared/api/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@linearbits/shared/api/config')>()),
  apiServerHttpBase: () => 'https://api.example.test',
}));

import {
  EmployerApiError,
  addEmployerApplicantNote,
  claimEmployerOrganization,
  createEmployerInterview,
  createEmployerJob,
  getEmployerApplicant,
  getEmployerMessageThread,
  isEmployerCapabilityUnavailable,
  listEmployerApplicants,
  listEmployerMembers,
  listEmployerMessageThreads,
  listEmployerInterviews,
  listEmployerOrganizations,
  publishEmployerJob,
  putEmployerNotificationPreferences,
  replyToEmployerMessageThread,
  requestManualEmployerVerification,
  updateEmployerJob,
  updateEmployerInterview,
  verifyEmployerDomain,
  type EmployerJobInput,
} from './employerApi';

const JOB_INPUT: EmployerJobInput = {
  title: 'Staff Engineer',
  department: 'Engineering',
  location: 'Chicago, IL',
  workMode: 'hybrid',
  employmentType: 'full_time',
  seniority: 'Staff',
  industry: 'Software',
  companySize: '201–500 employees',
  salaryMin: 180000,
  salaryMax: 220000,
  salaryCurrency: 'USD',
  sponsorship: true,
  skills: ['Go', 'TypeScript'],
  benefits: ['Health insurance'],
  description: 'Own the platform.',
  screeningQuestions: [
    {
      id: 'why-this-role',
      question: 'Why this role?',
      prompt: 'Why this role?',
      type: 'select',
      required: true,
      options: ['Mission', 'Team'],
    },
  ],
  applicationRoute: 'internal',
};

describe('employerApi', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('lists the signed-in user organizations with credentials', async () => {
    const organizations = [
      {
        id: 'org-1',
        name: 'Acme',
        slug: 'acme',
        websiteUrl: 'https://acme.test',
        claimedDomain: 'acme.test',
        verificationStatus: 'verified',
        membership: {
          id: 'member-1',
          organizationId: 'org-1',
          profileId: 'profile-1',
          role: 'owner',
          status: 'active',
        },
      },
    ];
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ organizations }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await expect(listEmployerOrganizations()).resolves.toEqual([
      expect.objectContaining({
        id: 'org-1',
        domain: 'acme.test',
        website: 'https://acme.test',
        currentUserRole: 'owner',
      }),
    ]);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.example.test/api/employer/organizations',
      expect.objectContaining({ credentials: 'include', signal: expect.any(AbortSignal) }),
    );
  });

  it('normalizes backend membership lifecycle statuses', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          members: [
            {
              id: 'member-invited',
              organizationId: 'org-1',
              inviteEmail: 'invitee@example.test',
              role: 'recruiter',
              status: 'invited',
            },
            {
              id: 'member-revoked',
              organizationId: 'org-1',
              inviteEmail: 'former@example.test',
              role: 'hiring_manager',
              status: 'revoked',
            },
          ],
        }),
        { status: 200 },
      ),
    );

    await expect(listEmployerMembers('org-1')).resolves.toEqual([
      expect.objectContaining({
        id: 'member-invited',
        email: 'invitee@example.test',
        status: 'pending',
      }),
      expect.objectContaining({
        id: 'member-revoked',
        email: 'former@example.test',
        status: 'disabled',
      }),
    ]);
  });

  it('creates and publishes a posting through organization-scoped routes', async () => {
    const job = {
      ...JOB_INPUT,
      screeningQuestions: [
        {
          id: 'why-this-role',
          prompt: 'Why this role?',
          type: 'select',
          required: true,
          options: ['Mission', 'Team'],
        },
      ],
      id: 'job-1',
      organizationId: 'org / one',
      version: 1,
      status: 'draft',
    };
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ job }), { status: 201 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            job: { ...job, catalogJobId: 'catalog-job-1', status: 'published' },
          }),
          { status: 200 },
        ),
      );

    await expect(createEmployerJob('org / one', JOB_INPUT)).resolves.toMatchObject({
      ...job,
      screeningQuestions: [
        {
          id: 'why-this-role',
          question: 'Why this role?',
          prompt: 'Why this role?',
          type: 'select',
          required: true,
          options: ['Mission', 'Team'],
        },
      ],
    });
    await expect(publishEmployerJob('org / one', 'job/1')).resolves.toMatchObject({
      catalogJobId: 'catalog-job-1',
      status: 'published',
    });

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      'https://api.example.test/api/employer/organizations/org%20%2F%20one/jobs',
    );
    expect(fetchMock.mock.calls[0]?.[1]).toEqual(expect.objectContaining({ method: 'POST' }));
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      ...JOB_INPUT,
      screeningQuestions: [
        {
          id: 'why-this-role',
          prompt: 'Why this role?',
          type: 'select',
          required: true,
          options: ['Mission', 'Team'],
        },
      ],
    });
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      'https://api.example.test/api/employer/organizations/org%20%2F%20one/jobs/job%2F1/publish',
    );
  });

  it('sends posting versions and humanizes legacy screening slugs', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          job: {
            ...JOB_INPUT,
            id: 'job-1',
            organizationId: 'org-1',
            version: 4,
            status: 'draft',
            screeningQuestions: [{ id: 'legacy-1', prompt: 'work_authorization', required: true }],
          },
        }),
        { status: 200 },
      ),
    );

    await expect(
      updateEmployerJob('org-1', 'job-1', { title: 'Principal Engineer' }, 3),
    ).resolves.toMatchObject({
      version: 4,
      screeningQuestions: [
        expect.objectContaining({
          id: 'legacy-1',
          question: 'Work authorization',
          prompt: 'Work authorization',
        }),
      ],
    });
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      title: 'Principal Engineer',
      expectedVersion: 3,
    });
  });

  it('serializes applicant filters and preserves pagination metadata', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          applicants: [
            {
              id: 'submission-1',
              organizationId: 'org-1',
              jobId: 'job-1',
              jobTitle: 'Engineer',
              candidateName: 'A. Candidate',
              stage: 'screening',
              submittedAt: '2026-07-27T00:00:00Z',
            },
          ],
          total: 51,
          limit: 20,
          offset: 20,
        }),
        { status: 200 },
      ),
    );

    await expect(
      listEmployerApplicants('org-1', {
        jobId: 'job-1',
        stage: 'screening',
        assigneeId: 'profile-1',
        q: '  Ada Lovelace  ',
        limit: 20,
        offset: 20,
      }),
    ).resolves.toMatchObject({ total: 51, limit: 20, offset: 20 });

    const url = String(fetchMock.mock.calls[0]?.[0]);
    expect(url).toContain('/api/employer/organizations/org-1/applicants?');
    expect(url).toContain('jobId=job-1');
    expect(url).toContain('stage=screening');
    expect(url).toContain('assigneeId=profile-1');
    expect(url).toContain('q=Ada+Lovelace');
    expect(url).toContain('limit=20');
    expect(url).toContain('offset=20');
  });

  it('uses submission identity for résumé downloads and preserves typed screening answers', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          applicant: {
            id: 'candidate-profile-1',
            submissionId: 'submission-1',
            organizationId: 'org-1',
            jobId: 'job-1',
            jobTitle: 'Engineer',
            candidateName: 'Ada Candidate',
            stage: 'screening',
            submittedAt: '2026-07-27T00:00:00Z',
            resumeFilename: 'ada.pdf',
            answersSnapshot: {
              work_authorization: true,
              preferred_locations: ['Chicago', 'Remote'],
            },
          },
        }),
        { status: 200 },
      ),
    );

    await expect(getEmployerApplicant('org-1', 'submission-1')).resolves.toMatchObject({
      submittedResume: {
        downloadUrl:
          'https://api.example.test/api/employer/organizations/org-1/applicants/submission-1/resume',
      },
      answers: [
        { question: 'Work authorization', answer: 'Yes' },
        { question: 'Preferred locations', answer: 'Chicago, Remote' },
      ],
    });
  });

  it('sends notes and preferences with the backend envelopes expected by the contract', async () => {
    const note = {
      id: 'note-1',
      submissionId: 'submission-1',
      body: 'Strong systems background.',
      createdAt: '2026-07-27T00:00:00Z',
    };
    const preferences = [
      {
        workspace: 'employer' as const,
        event: 'new_application',
        channel: 'email' as const,
        cadence: 'immediate' as const,
        timezone: 'America/Chicago',
        enabled: true,
      },
    ];
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ note }), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ preferences }), { status: 200 }));

    await expect(addEmployerApplicantNote('org-1', 'submission-1', note.body)).resolves.toEqual(
      note,
    );
    await expect(putEmployerNotificationPreferences('org-1', preferences)).resolves.toEqual(
      preferences,
    );
    expect(fetchMock.mock.calls[0]?.[1]).toEqual(
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ body: note.body }) }),
    );
    expect(fetchMock.mock.calls[1]?.[1]).toEqual(
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({ preferences }),
      }),
    );
  });

  it('returns the domain challenge and verification status without inventing an organization', async () => {
    const challenge = {
      claimId: 'claim-1',
      domain: 'acme.test',
      record: '_linear-jobs.acme.test',
      token: 'verification-token',
      expiresAt: '2026-07-28T00:00:00Z',
      status: 'pending' as const,
    };
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ challenge }), { status: 201 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ verified: true, status: 'verified' }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: 'manual_pending' }), { status: 202 }),
      );

    await expect(claimEmployerOrganization('org-1', { domain: 'acme.test' })).resolves.toEqual(
      challenge,
    );
    await expect(verifyEmployerDomain('org-1')).resolves.toEqual({
      verified: true,
      status: 'verified',
    });
    await expect(requestManualEmployerVerification('org-1', 'acme.test')).resolves.toEqual({
      status: 'manual_pending',
    });
    expect(fetchMock.mock.calls[0]?.[1]).toEqual(
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ domain: 'acme.test' }),
      }),
    );
    expect(fetchMock.mock.calls[2]).toEqual([
      'https://api.example.test/api/employer/organizations/org-1/manual-verification',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ domain: 'acme.test' }),
      }),
    ]);
  });

  it('lists, schedules, and updates interviews under the applicant resource', async () => {
    const interview = {
      id: 'interview-1',
      organizationId: 'org-1',
      submissionId: 'submission-1',
      createdByProfileId: 'profile-1',
      startsAt: '2026-08-01T15:00:00Z',
      endsAt: '2026-08-01T16:00:00Z',
      timezone: 'America/Chicago',
      location: 'Video',
      meetingUrl: 'https://meet.example.test/one',
      notes: '',
      status: 'scheduled',
      createdAt: '2026-07-27T00:00:00Z',
      updatedAt: '2026-07-27T00:00:00Z',
    };
    const input = {
      startsAt: interview.startsAt,
      endsAt: interview.endsAt,
      timezone: interview.timezone,
      location: interview.location,
      meetingUrl: interview.meetingUrl,
    };
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ interviews: [interview] }), { status: 200 }),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ interview }), { status: 201 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ interview: { ...interview, status: 'completed' } }), {
          status: 200,
        }),
      );

    await expect(listEmployerInterviews('org-1', 'submission-1')).resolves.toEqual([interview]);
    await expect(createEmployerInterview('org-1', 'submission-1', input)).resolves.toEqual(
      interview,
    );
    await expect(
      updateEmployerInterview('org-1', 'submission-1', 'interview-1', {
        status: 'completed',
      }),
    ).resolves.toMatchObject({ status: 'completed' });

    expect(fetchMock.mock.calls[1]).toEqual([
      'https://api.example.test/api/employer/organizations/org-1/applicants/submission-1/interviews',
      expect.objectContaining({ method: 'POST', body: JSON.stringify(input) }),
    ]);
    expect(fetchMock.mock.calls[2]).toEqual([
      'https://api.example.test/api/employer/organizations/org-1/applicants/submission-1/interviews/interview-1',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ status: 'completed' }),
      }),
    ]);
  });

  it('surfaces an unavailable inbox separately from an empty inbox', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: 'Employer mail is not enabled' }), { status: 501 }),
    );

    const error = await listEmployerMessageThreads('org-1').catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(EmployerApiError);
    expect(error).toMatchObject({ status: 501, message: 'Employer mail is not enabled' });
    expect(isEmployerCapabilityUnavailable(error)).toBe(true);
  });

  it('preserves employer thread metadata on list and detail responses', async () => {
    const thread = {
      id: 'thread-1',
      submissionId: 'submission-1',
      subject: 'Application: Staff Engineer',
      candidateName: 'Ada Lovelace',
      candidateEmail: 'ada@example.test',
      jobTitle: 'Staff Engineer',
      lastMessage: 'Thank you',
      lastMessageAt: '2026-07-28T12:00:00Z',
      unreadCount: 1,
    };
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            threads: [thread],
            total: 1,
            unreadTotal: 9,
            limit: 20,
            offset: 0,
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            thread: { ...thread, unreadCount: 0 },
            messages: [
              {
                id: 1,
                threadId: 'thread-1',
                direction: 'candidate',
                body: 'Thank you',
                createdAt: '2026-07-28T12:00:00Z',
              },
            ],
          }),
          { status: 200 },
        ),
      );

    await expect(
      listEmployerMessageThreads('org-1', { q: '  Ada  ', unreadOnly: true, limit: 20 }),
    ).resolves.toMatchObject({
      unreadTotal: 9,
      items: [
        {
          applicantId: 'submission-1',
          applicantName: 'Ada Lovelace',
          participantEmail: 'ada@example.test',
          jobTitle: 'Staff Engineer',
          preview: 'Thank you',
        },
      ],
    });
    await expect(getEmployerMessageThread('org-1', 'thread-1')).resolves.toMatchObject({
      applicantId: 'submission-1',
      applicantName: 'Ada Lovelace',
      participantEmail: 'ada@example.test',
      messages: [{ id: '1', direction: 'inbound', body: 'Thank you' }],
    });
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('q=Ada');
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('unreadOnly=true');
  });

  it('sends and returns idempotent employer replies', async () => {
    const message = {
      id: 'message-1',
      threadId: 'thread-1',
      direction: 'employer',
      body: 'Following up',
      createdAt: '2026-07-28T12:05:00Z',
    };
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response(JSON.stringify({ message, created: false }), { status: 200 }),
      );

    await expect(
      replyToEmployerMessageThread('org-1', 'thread-1', message.body, 'reply-key-1'),
    ).resolves.toMatchObject({
      created: false,
      message: { id: 'message-1', direction: 'outbound' },
    });
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      body: message.body,
      idempotencyKey: 'reply-key-1',
    });
    expect(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get('Idempotency-Key')).toBe(
      'reply-key-1',
    );
  });
});
