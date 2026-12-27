/**
 * @vitest-environment happy-dom
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import {
  act,
  fireEvent,
  render as testingRender,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import type { Answer, ApplicantProfile, ReviewCard } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import type { JobSummary } from '@jobs/shell/jobs/data/jobsApi';

const mockGetApplicantProfile = vi.fn();
const mockGetApplyInboxHealth = vi.fn();
const mockSaveApplicantProfile = vi.fn();
const mockListAnswers = vi.fn();
const mockPageAnswers = vi.fn(
  async (input: { search?: string; category?: string; limit?: number; offset?: number }) => {
    const all = (await mockListAnswers()) as Answer[];
    const search = input.search?.toLocaleLowerCase() ?? '';
    const matched = all.filter(
      (item) =>
        (!input.category || item.category === input.category) &&
        `${item.question} ${item.answer}`.toLocaleLowerCase().includes(search),
    );
    const totals: Record<string, number> = {};
    const answers: Answer[] = [];
    for (const category of [
      'general',
      'work_auth',
      'compensation',
      'relocation',
      'motivation',
      'eeo',
    ]) {
      const items = matched.filter((item) => item.category === category);
      if (items.length === 0) continue;
      totals[category] = items.length;
      answers.push(...items.slice(input.offset ?? 0, (input.offset ?? 0) + (input.limit ?? 10)));
    }
    return { answers, totals };
  },
);
const mockCreateAnswer = vi.fn();
const mockUpdateAnswer = vi.fn();
const mockDeleteAnswer = vi.fn();
const mockSuggestAnswer = vi.fn();
const mockFetchReviewDeck = vi.fn();
const mockSubmitReviewDecision = vi.fn();
const mockUndoReviewDecision = vi.fn();
const mockToastPush = vi.fn();

vi.mock('@jobs/shell/apply/templates/useTemplateProfile', async () => {
  const { EMPTY_PROFILE } = await import('@jobs/shell/apply/templates/writingContext');
  return { useTemplateProfile: () => EMPTY_PROFILE };
});
vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', () => ({
  getApplicantProfile: (...args: unknown[]) => mockGetApplicantProfile(...args),
  getApplyInboxHealth: (...args: unknown[]) => mockGetApplyInboxHealth(...args),
  saveApplicantProfile: (...args: unknown[]) => mockSaveApplicantProfile(...args),
  listAnswers: (...args: unknown[]) => mockListAnswers(...args),
  pageAnswers: (input: Parameters<typeof mockPageAnswers>[0]) => mockPageAnswers(input),
  createAnswer: (...args: unknown[]) => mockCreateAnswer(...args),
  updateAnswer: (...args: unknown[]) => mockUpdateAnswer(...args),
  deleteAnswer: (...args: unknown[]) => mockDeleteAnswer(...args),
  suggestAnswer: (...args: unknown[]) => mockSuggestAnswer(...args),
  listCoverLetters: vi.fn(async () => []),
  fetchReviewDeck: (...args: unknown[]) => mockFetchReviewDeck(...args),
  submitReviewDecision: (...args: unknown[]) => mockSubmitReviewDecision(...args),
  undoReviewDecision: (...args: unknown[]) => mockUndoReviewDecision(...args),
}));

vi.mock('@linearbits/shared/ui/toast', () => ({
  useToast: () => ({ push: mockToastPush }),
}));

const mockUseAuth = vi.fn(() => ({
  configured: true,
  loading: false,
  userId: 'user-1',
  isAnonymous: false,
  impersonating: false,
}));
vi.mock('@/platform/session/authContext', () => ({
  useAuth: () => mockUseAuth(),
  useAuthOptional: () => mockUseAuth(),
}));
vi.mock('./ai-apply/learningApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./ai-apply/learningApi')>()),
  listAnswerRequests: vi.fn().mockResolvedValue({ requests: [], total: 0 }),
}));
vi.mock('@jobs/shell/resumes/data/resumesApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/resumes/data/resumesApi')>()),
  listResumesResult: vi.fn().mockResolvedValue({ ok: true, data: [] }),
}));
vi.mock('@/shell/auth/AuthButton', () => ({
  AuthButton: ({ signInLabel }: { signInLabel?: string }) => (
    <button tabIndex={0} type="button">
      {signInLabel ?? 'Sign in'}
    </button>
  ),
}));
vi.mock('@jobs/shell/jobs/data/featuresApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/jobs/data/featuresApi')>()),
  auditSavedAnswers: vi.fn().mockResolvedValue({
    totalAnswers: 0,
    issueCount: 0,
    healthScore: 100,
    issues: [],
  }),
  listJobMutes: vi.fn().mockResolvedValue([]),
  upsertJobMute: vi.fn().mockResolvedValue({ ok: true }),
  deleteJobMute: vi.fn().mockResolvedValue(true),
}));

import { ApplicantProfilePanel } from './profile/ApplicantProfilePanel';
import { AnswerLibraryPanel } from './answers/AnswerLibraryPanel';
import { ReviewDeck } from './overview/ReviewDeck';

function job(id: string, title: string): JobSummary {
  return {
    id,
    companyId: `c-${id}`,
    companyName: 'Acme',
    companySlug: 'acme',
    source: 'greenhouse',
    title,
    location: 'Berlin',
    remote: true,
    department: 'Engineering',
    applyUrl: `https://example.com/${id}`,
    status: 'active',
    ghostScore: 12,
    firstSeenAt: '2026-07-01T00:00:00Z',
    lastSeenAt: '2026-07-08T00:00:00Z',
    lastChangedAt: '2026-07-08T00:00:00Z',
    companyLogoUrl: '',
  };
}

function reviewCard(id: string, title: string, score: number): ReviewCard {
  return {
    job: job(id, title),
    match: {
      score,
      matchedSkills: ['go'],
      missingSkills: ['kafka'],
      whyItFits: 'Strong backend overlap.',
    },
  };
}

/** Panels link into the Jobs router, so every render needs one. */
function render(ui: ReactElement) {
  return testingRender(ui, { wrapper: MemoryRouter });
}

describe('ApplicantProfilePanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetApplyInboxHealth.mockResolvedValue({
      status: 'active',
      active: true,
      checks: {
        outboundSender: true,
        inboundDomain: true,
        mx: true,
        webhookSignature: true,
        forwarding: true,
      },
    });
    mockUseAuth.mockReturnValue({
      configured: true,
      loading: false,
      userId: 'user-1',
      isAnonymous: false,
      impersonating: false,
    });
  });

  it('hides the vault and never fetches PII while impersonating', async () => {
    mockUseAuth.mockReturnValue({
      configured: true,
      loading: false,
      userId: 'user-1',
      isAnonymous: false,
      impersonating: true,
    });
    render(<ApplicantProfilePanel />);
    expect(await screen.findByText('Applicant profile hidden')).toBeTruthy();
    expect(mockGetApplicantProfile).not.toHaveBeenCalled();
  });

  it('prompts to sign in and never fetches while anonymous', async () => {
    mockUseAuth.mockReturnValue({
      configured: true,
      loading: false,
      userId: 'guest-1',
      isAnonymous: true,
      impersonating: false,
    });
    render(<ApplicantProfilePanel />);
    expect(await screen.findByText('Sign in to save your applicant profile')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign in to continue' })).toBeTruthy();
    expect(mockGetApplicantProfile).not.toHaveBeenCalled();
  });

  it('loads the vault and saves edits', async () => {
    mockGetApplicantProfile.mockResolvedValue(null);
    mockSaveApplicantProfile.mockImplementation(async (p: Partial<ApplicantProfile>) => ({
      ...p,
      profileId: 'p1',
    }));

    render(<ApplicantProfilePanel />);
    await waitFor(() => expect(mockGetApplicantProfile).toHaveBeenCalled());

    const fullName = await screen.findByLabelText('Full name');
    fireEvent.change(fullName, { target: { value: 'Ada Lovelace' } });

    fireEvent.click(screen.getByRole('button', { name: /Save profile/ }));
    await waitFor(() =>
      expect(mockSaveApplicantProfile).toHaveBeenCalledWith(
        expect.objectContaining({ fullName: 'Ada Lovelace' }),
      ),
    );
    expect(await screen.findByText('Saved')).toBeTruthy();
  });

  it('shows a retry instead of a blank, saveable form when the vault fails to load', async () => {
    mockGetApplicantProfile.mockRejectedValueOnce(new Error('Service unavailable'));
    mockGetApplicantProfile.mockResolvedValueOnce(null);

    render(<ApplicantProfilePanel />);

    expect(await screen.findByText('Could not load your applicant profile')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Save profile/ })).toBeNull();
    expect(screen.queryByLabelText('Full name')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByLabelText('Full name')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Save profile/ })).toBeTruthy();
    expect(mockSaveApplicantProfile).not.toHaveBeenCalled();
  });

  it('asks each yes/no question as a radio group named by the question', async () => {
    mockGetApplicantProfile.mockResolvedValue(null);
    render(<ApplicantProfilePanel />);

    const group = await screen.findByRole('radiogroup', { name: 'Authorized to work?' });
    const yes = within(group).getByRole('radio', { name: 'Yes' });
    expect(within(group).getByRole('radio', { name: 'Skip' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    fireEvent.click(yes);
    expect(yes.getAttribute('aria-checked')).toBe('true');
    expect(group.closest('label')).toBeNull();
  });

  it('titles a failed kit download as a download failure, not a save failure', async () => {
    mockGetApplicantProfile.mockResolvedValue(null);
    mockListAnswers.mockRejectedValueOnce(new Error('Answers unavailable'));
    render(<ApplicantProfilePanel />);

    fireEvent.click(await screen.findByRole('button', { name: /Download kit/ }));

    expect(await screen.findByText('Could not build the download kit')).toBeTruthy();
    expect(screen.queryByText('Save failed')).toBeNull();
  });

  it('shows the automatic application email without a disable control', async () => {
    mockGetApplicantProfile.mockResolvedValue({
      profileId: 'p1',
      fullName: 'Ada Lovelace',
      email: 'ada@personal.example',
      phone: '',
      location: '',
      address: '',
      workAuthorized: null,
      needsSponsorship: null,
      willingToRelocate: null,
      salaryExpectation: '',
      linkedinUrl: '',
      githubUrl: '',
      portfolioUrl: '',
      gender: '',
      veteranStatus: '',
      disabilityStatus: '',
      applyInboxAddress: 'u_ada@careers.linearbits.com',
      applyInboxEnabled: true,
      createdAt: '2026-07-21T00:00:00Z',
      updatedAt: '2026-07-21T00:00:00Z',
    } satisfies ApplicantProfile);

    render(<ApplicantProfilePanel />);
    expect(await screen.findByText('u_ada@careers.linearbits.com')).toBeTruthy();
    expect(screen.getByText('Active')).toBeTruthy();
    expect(screen.getByLabelText('Personal email (kept private)')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Disable' })).toBeNull();
  });
});

describe('AnswerLibraryPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListAnswers.mockResolvedValue([]);
  });

  it('adds a new answer to the library', async () => {
    const created: Answer = {
      id: 'a1',
      category: 'general',
      question: 'Why us?',
      answer: 'Because of the mission.',
      isDefault: false,
      createdAt: '2026-07-01T00:00:00Z',
      updatedAt: '2026-07-01T00:00:00Z',
    };
    mockCreateAnswer.mockResolvedValue(created);
    mockListAnswers.mockResolvedValueOnce([]).mockResolvedValueOnce([created]);

    render(<AnswerLibraryPanel />);
    const questionInput = await screen.findByPlaceholderText(/Why do you want to work here/);

    fireEvent.change(questionInput, {
      target: { value: 'Why us?' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Answer' }), {
      target: { value: 'Because of the mission.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Add answer/ }));

    await waitFor(() =>
      expect(mockCreateAnswer).toHaveBeenCalledWith({
        category: 'general',
        question: 'Why us?',
        answer: 'Because of the mission.',
      }),
    );
    expect(await screen.findByText('Why us?')).toBeTruthy();
  });

  it('finds an older answer through server search and pages one category', async () => {
    const answers: Answer[] = Array.from({ length: 12 }, (_, index) => ({
      id: `a-${index}`,
      category: 'general',
      question: index === 11 ? 'Unique older question' : `Question ${index}`,
      answer: 'My answer',
      isDefault: false,
      createdAt: '2026-07-01T00:00:00Z',
      updatedAt: '2026-07-01T00:00:00Z',
    }));
    mockListAnswers.mockResolvedValue(answers);
    render(<AnswerLibraryPanel />);

    const search = await screen.findByRole('searchbox', { name: 'Search saved answers' });
    expect(screen.queryByText('Unique older question')).toBeNull();
    expect(screen.getByRole('button', { name: 'Load more general answers' })).toBeTruthy();
    fireEvent.change(search, { target: { value: 'Unique' } });
    expect(await screen.findByText('Unique older question')).toBeTruthy();
    expect(mockPageAnswers).toHaveBeenCalledWith({ search: 'Unique', limit: 10 });

    fireEvent.change(search, { target: { value: '' } });
    await screen.findByText('Question 0');
    fireEvent.click(screen.getByRole('button', { name: 'Load more general answers' }));
    expect(await screen.findByText('Unique older question')).toBeTruthy();
    expect(mockPageAnswers).toHaveBeenCalledWith({
      search: '',
      category: 'general',
      limit: 10,
      offset: 10,
    });
  });

  it('shows an empty state with no saved answers', async () => {
    render(<AnswerLibraryPanel />);
    expect(await screen.findByText('No saved answers yet')).toBeTruthy();
  });

  it('keeps a personal-fact sample out of the saved answer library until it is completed', async () => {
    mockCreateAnswer.mockResolvedValue({});
    render(<AnswerLibraryPanel />);
    await screen.findByText('No saved answers yet');
    fireEvent.click(screen.getByRole('button', { name: /Sample profile answers/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Work authorization' }));
    fireEvent.click(screen.getByRole('button', { name: /Are you legally authorized/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Use sample' }));
    expect((screen.getByRole('button', { name: /Add answer/ }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(mockCreateAnswer).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('textbox', { name: 'Answer' }), {
      target: { value: 'Yes.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Add answer/ }));
    await waitFor(() =>
      expect(mockCreateAnswer).toHaveBeenCalledWith({
        category: 'work_auth',
        question: 'Are you legally authorized to work in the location of this role?',
        answer: 'Yes.',
      }),
    );
  });

  it('confirms a delete and sends it once', async () => {
    mockListAnswers
      .mockResolvedValueOnce([
        {
          id: 'a1',
          category: 'general',
          question: 'Why us?',
          answer: 'Mission.',
          isDefault: false,
          createdAt: '2026-07-01T00:00:00Z',
          updatedAt: '2026-07-01T00:00:00Z',
        },
      ])
      .mockResolvedValueOnce([]);
    let finish!: () => void;
    mockDeleteAnswer.mockReturnValue(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    render(<AnswerLibraryPanel />);

    fireEvent.click(await screen.findByRole('button', { name: 'More answer actions' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete answer' }));
    expect(mockDeleteAnswer).not.toHaveBeenCalled();
    const confirm = screen.getByRole('button', { name: 'Delete' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(mockDeleteAnswer).toHaveBeenCalledTimes(1);
    expect((confirm as HTMLButtonElement).disabled).toBe(true);

    finish();
    await waitFor(() => expect(screen.queryByText('Why us?')).toBeNull());
  });

  it('offers Undo when an AI suggestion replaces a typed answer', async () => {
    mockSuggestAnswer.mockResolvedValue('Suggested answer.');
    render(<AnswerLibraryPanel />);
    const questionInput = await screen.findByPlaceholderText(/Why do you want to work here/);

    fireEvent.change(questionInput, {
      target: { value: 'Why us?' },
    });
    const answer = screen.getByRole('textbox', { name: 'Answer' }) as HTMLTextAreaElement;
    fireEvent.change(answer, { target: { value: 'My own words.' } });
    fireEvent.click(screen.getByRole('button', { name: /Suggest with AI/ }));

    await waitFor(() => expect(answer.value).toBe('Suggested answer.'));
    expect(mockToastPush).toHaveBeenCalledWith(
      'Answer replaced with the AI suggestion.',
      'info',
      expect.objectContaining({ label: 'Undo' }),
    );
    const undo = mockToastPush.mock.calls[0]![2] as { onClick: () => void };
    act(() => undo.onClick());
    expect(answer.value).toBe('My own words.');
  });

  it('turns a missing OpenAI key into a setup notice with a link', async () => {
    mockSuggestAnswer.mockRejectedValue(new Error('OpenAI API key not configured'));
    render(<AnswerLibraryPanel />);
    const questionInput = await screen.findByPlaceholderText(/Why do you want to work here/);

    fireEvent.change(questionInput, {
      target: { value: 'Why us?' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Suggest with AI/ }));

    expect(await screen.findByText('AI provider not configured')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open Jobs AI settings' }).getAttribute('href')).toBe(
      '/jobs/settings#ai-keys',
    );
  });
});

describe('ReviewDeck', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('prompts to pick a resume when none is active', async () => {
    render(
      <ReviewDeck
        resumeId={null}
        onOpenJob={vi.fn()}
        onApplied={vi.fn()}
        onOpenResumeTab={vi.fn()}
      />,
    );
    expect(await screen.findByText('Add a résumé first')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open Résumé Studio' })).toBeTruthy();
    expect(mockFetchReviewDeck).not.toHaveBeenCalled();
  });

  it('waits for the résumé list instead of asking for a résumé', () => {
    render(<ReviewDeck resumeId={null} resumesLoading onOpenJob={vi.fn()} onApplied={vi.fn()} />);
    expect(screen.getByRole('status', { name: 'Loading your résumés' })).toBeTruthy();
    expect(screen.queryByText('Add a résumé first')).toBeNull();
  });

  it('offers a retry when the résumé list failed to load', () => {
    const onRetry = vi.fn();
    render(
      <ReviewDeck
        resumeId={null}
        resumesError="Network down"
        onRetryResumes={onRetry}
        onOpenJob={vi.fn()}
        onApplied={vi.fn()}
      />,
    );
    expect(screen.getByText('Could not load your résumés')).toBeTruthy();
    expect(screen.queryByText('Add a résumé first')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalled();
  });

  it('renders the top match and records an apply decision', async () => {
    mockFetchReviewDeck.mockResolvedValue([
      reviewCard('j1', 'Backend Engineer', 87),
      reviewCard('j2', 'Platform Engineer', 60),
    ]);
    mockSubmitReviewDecision.mockResolvedValue(null);
    const onApplied = vi.fn();

    render(<ReviewDeck resumeId="r1" onOpenJob={vi.fn()} onApplied={onApplied} />);

    expect(await screen.findByText('Backend Engineer')).toBeTruthy();
    // The filter row carries the count; there is no separate "N matches to review" pill.
    expect(screen.queryByText('matches to review')).toBeNull();
    expect(screen.getByRole('complementary', { name: 'Up next' })).toBeTruthy();
    expect(screen.getByText('Strong backend overlap.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Save to tracker/ }));
    await waitFor(() => expect(mockSubmitReviewDecision).toHaveBeenCalledWith('j1', 'apply'));
    await waitFor(() => expect(onApplied).toHaveBeenCalled());
  });
});
