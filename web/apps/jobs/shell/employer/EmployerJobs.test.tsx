/** @vitest-environment happy-dom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const apiMocks = vi.hoisted(() => ({
  listJobs: vi.fn(),
  createJob: vi.fn(),
  updateJob: vi.fn(),
  publishJob: vi.fn(),
  pauseJob: vi.fn(),
}));

vi.mock('@jobs/platform/api/employerApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@jobs/platform/api/employerApi')>();
  return {
    ...actual,
    listEmployerJobs: apiMocks.listJobs,
    createEmployerJob: apiMocks.createJob,
    updateEmployerJob: apiMocks.updateJob,
    publishEmployerJob: (...args: unknown[]) => apiMocks.publishJob(...args),
    pauseEmployerJob: (...args: unknown[]) => apiMocks.pauseJob(...args),
  };
});

import {
  CONFIRM_DIALOG_EVENT,
  type ConfirmDialogEventDetail,
} from '@/lib/chrome/confirmDialogStore';
import { leaveUnsaved } from '@jobs/hooks/useUnsavedEdits';
import { STORAGE_KEYS } from '@jobs/store/storageKeys';
import { EmployerApiError } from '@jobs/platform/api/employerApi';
import { resetTemplateLibrariesForTests, templateLibrary } from '@/lib/templates';
import { ToastContext } from '@linearbits/shared/ui/toast';
import { EmployerJobs } from './EmployerJobs';
import { HIRING_ROLE_CATEGORIES } from './roleCategories';

const organization = {
  id: 'org-1',
  name: 'Acme',
  verificationStatus: 'verified' as const,
  currentUserRole: 'owner' as const,
};

const job = (id: string, title: string) => ({
  id,
  organizationId: 'org-1',
  version: 1,
  title,
  department: 'Engineering',
  location: 'Remote',
  workMode: 'remote' as const,
  employmentType: 'full_time' as const,
  seniority: 'Senior',
  industry: 'Technology',
  companySize: '51-200',
  salaryMin: null,
  salaryMax: null,
  salaryCurrency: 'USD',
  sponsorship: false,
  skills: [],
  benefits: [],
  description: `${title} description`,
  screeningQuestions: [],
  applicationRoute: 'internal' as const,
  applicationEmail: '',
  applicationUrl: '',
  status: 'draft' as const,
  applicantCount: 0,
  updatedAt: '2026-07-28T00:00:00.000Z',
});

describe('EmployerJobs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    localStorage.clear();
    resetTemplateLibrariesForTests();
    apiMocks.listJobs.mockResolvedValue([]);
    apiMocks.createJob.mockImplementation((_organizationId: string, input: object) =>
      Promise.resolve({
        ...input,
        id: 'job-1',
        organizationId: 'org-1',
        version: 1,
        status: 'draft',
        applicantCount: 0,
      }),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    sessionStorage.clear();
  });

  it('autosaves a titled draft without requiring publication', async () => {
    render(<EmployerJobs organization={organization} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Post your first role' }));
    vi.useFakeTimers();
    fireEvent.change(screen.getByLabelText(/Job title/), {
      target: { value: 'Staff Platform Engineer' },
    });
    fireEvent.change(screen.getByLabelText(/Description/), {
      target: { value: 'Own the systems that power candidate and employer workflows.' },
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_050);
    });

    expect(apiMocks.createJob).toHaveBeenCalledTimes(1);
    expect(apiMocks.createJob.mock.calls[0]?.[0]).toBe('org-1');
    expect(apiMocks.createJob.mock.calls[0]?.[1]).toMatchObject({
      title: 'Staff Platform Engineer',
      description: 'Own the systems that power candidate and employer workflows.',
    });
  });

  it.each([
    ['saves nothing and forgets the draft', true],
    ['saves the draft once editing goes on', false],
  ])('%s when a link asked to discard it', async (_name, discard) => {
    let answer: (agreed: boolean) => void = () => {};
    const onRequest = (event: Event) => {
      const { detail } = event as CustomEvent<ConfirmDialogEventDetail>;
      detail.handled = true;
      answer = detail.resolve;
    };
    window.addEventListener(CONFIRM_DIALOG_EVENT, onRequest);
    const view = render(<EmployerJobs organization={organization} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Post your first role' }));
    vi.useFakeTimers();
    try {
      fireEvent.change(screen.getByLabelText(/Job title/), { target: { value: 'Staff Engineer' } });
      const stored = STORAGE_KEYS.EMPLOYER_JOB_DRAFT('org-1');
      expect(sessionStorage.getItem(stored)).toContain('Staff Engineer');
      const seconds = (count: number) =>
        act(async () => void (await vi.advanceTimersByTimeAsync(count * 1_000)));

      const leave = vi.fn();
      leaveUnsaved(leave);
      await seconds(3);
      expect(apiMocks.createJob).not.toHaveBeenCalled();

      await act(async () => answer(discard));
      expect(leave).toHaveBeenCalledTimes(discard ? 1 : 0);
      // The next page's code is still loading.
      await seconds(2);
      expect(apiMocks.createJob).toHaveBeenCalledTimes(discard ? 0 : 1);
      view.unmount();
      expect(sessionStorage.getItem(stored)).toBeNull();
    } finally {
      window.removeEventListener(CONFIRM_DIALOG_EVENT, onRequest);
    }
  });

  it('keeps publishing locked until the organization is verified', async () => {
    render(<EmployerJobs organization={{ ...organization, verificationStatus: 'pending' }} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Post your first role' }));
    fireEvent.change(screen.getByLabelText(/Job title/), {
      target: { value: 'Senior Backend Engineer' },
    });
    fireEvent.change(screen.getByLabelText(/Description/), {
      target: { value: 'Design a simple hiring experience.' },
    });

    const publish = screen.getByRole('button', { name: 'Publish' }) as HTMLButtonElement;
    expect(publish.disabled).toBe(true);
    expect(screen.getByText(/Verify your company in Hiring › Settings/)).toBeTruthy();
  });

  it('routes the verify banner to Settings', async () => {
    const onRouteChange = vi.fn();
    render(
      <EmployerJobs
        organization={{ ...organization, verificationStatus: 'pending' }}
        onRouteChange={onRouteChange}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Post your first role' }));
    fireEvent.click(screen.getByRole('button', { name: 'Verify company' }));
    expect(onRouteChange).toHaveBeenCalledWith('settings');
  });

  it('marks required fields and previews readable work mode and pay', async () => {
    render(<EmployerJobs organization={organization} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Post your first role' }));

    expect(screen.getByLabelText(/Job title/).getAttribute('aria-required')).toBe('true');
    expect(screen.getByLabelText(/Role category/).getAttribute('aria-required')).toBe('true');
    expect(screen.getByLabelText(/Location/).getAttribute('aria-required')).toBeNull();

    fireEvent.change(screen.getByLabelText(/Work mode/), { target: { value: 'onsite' } });
    fireEvent.change(screen.getByLabelText(/Minimum/), { target: { value: '140000' } });
    fireEvent.change(screen.getByLabelText(/Maximum/), { target: { value: '180000' } });
    fireEvent.change(screen.getByLabelText(/Currency/), { target: { value: 'EUR' } });

    expect(screen.getByText(/On-site · Full time/)).toBeTruthy();
    expect(screen.getByText('€140K – €180K / year')).toBeTruthy();
  });

  it('ties an inverted salary range to both inputs and swaps it in one click', async () => {
    render(<EmployerJobs organization={organization} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Post your first role' }));
    const min = screen.getByLabelText(/Minimum/) as HTMLInputElement;
    const max = screen.getByLabelText(/Maximum/) as HTMLInputElement;
    fireEvent.change(min, { target: { value: '200000' } });
    fireEvent.change(max, { target: { value: '150000' } });

    expect(min.getAttribute('aria-invalid')).toBe('true');
    expect(max.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(min.getAttribute('aria-describedby')!)?.textContent).toMatch(
      /minimum salary is higher than the maximum, so this draft can’t save/,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Swap values' }));
    expect(min.value).toBe('150000');
    expect(max.value).toBe('200000');
    expect(min.getAttribute('aria-invalid')).toBeNull();
  });

  it('stops autosave on a salary the server would refuse and says why', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      render(<EmployerJobs organization={organization} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Post your first role' }));
      fireEvent.change(screen.getByLabelText(/^Job title/), {
        target: { value: 'Platform Engineer' },
      });
      const min = screen.getByLabelText(/Minimum/) as HTMLInputElement;
      fireEvent.change(min, { target: { value: '0' } });
      expect(min.getAttribute('aria-invalid')).toBe('true');
      expect(screen.getByRole('alert').textContent).toMatch(/Salary must be more than zero/);
      await vi.advanceTimersByTimeAsync(2_500);
      expect(apiMocks.createJob).not.toHaveBeenCalled();

      fireEvent.change(min, { target: { value: '99999999999' } });
      expect(screen.getByRole('alert').textContent).toMatch(/too large/);
      await vi.advanceTimersByTimeAsync(2_500);
      expect(apiMocks.createJob).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('flags a likely typo in a very wide salary range without blocking it', async () => {
    render(<EmployerJobs organization={organization} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Post your first role' }));
    fireEvent.change(screen.getByLabelText(/Minimum/), { target: { value: '12000' } });
    fireEvent.change(screen.getByLabelText(/Maximum/), { target: { value: '1500000' } });
    expect(screen.getByText(/more than ten times the minimum/)).toBeTruthy();
    expect(
      (screen.getByLabelText(/Minimum/) as HTMLInputElement).getAttribute('aria-invalid'),
    ).toBeNull();
  });

  it('describes a field by its hint and flags a malformed application email', async () => {
    render(<EmployerJobs organization={organization} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Post your first role' }));
    const title = screen.getByLabelText(/^Job title/);
    expect(document.getElementById(title.getAttribute('aria-describedby')!)?.textContent).toMatch(
      /The title engineers search for/,
    );

    fireEvent.change(screen.getByLabelText(/Application route/), { target: { value: 'email' } });
    const email = screen.getByLabelText(/Application email/);
    fireEvent.change(email, { target: { value: 'jobs-at-acme' } });
    expect(email.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('Enter an email like jobs@company.com.')).toBeTruthy();
    fireEvent.change(email, { target: { value: 'jobs@acme.com' } });
    expect(email.getAttribute('aria-invalid')).toBeNull();
  });

  it('keeps live refreshes from replacing the roles list with a skeleton', async () => {
    apiMocks.listJobs.mockResolvedValue([job('job-a', 'Alpha')]);
    const { rerender } = render(<EmployerJobs organization={organization} refreshVersion={0} />);
    expect(await screen.findByText('Alpha')).toBeTruthy();

    let resolveRefresh!: (value: ReturnType<typeof job>[]) => void;
    apiMocks.listJobs.mockReturnValue(
      new Promise((resolve) => {
        resolveRefresh = resolve;
      }),
    );
    rerender(<EmployerJobs organization={organization} refreshVersion={1} />);

    expect(await screen.findByText('Updating…')).toBeTruthy();
    expect(screen.getByText('Alpha')).toBeTruthy();
    expect(screen.queryByRole('status', { name: 'Loading roles' })).toBeNull();
    await act(async () => resolveRefresh([job('job-a', 'Alpha')]));
    expect(screen.queryByText('Updating…')).toBeNull();
  });

  it('keeps the roles on screen when a live refresh fails, and says so', async () => {
    apiMocks.listJobs.mockResolvedValueOnce([job('job-a', 'Alpha')]);
    const { rerender } = render(<EmployerJobs organization={organization} refreshVersion={0} />);
    expect(await screen.findByText('Alpha')).toBeTruthy();

    apiMocks.listJobs.mockRejectedValueOnce(new Error('offline'));
    rerender(<EmployerJobs organization={organization} refreshVersion={1} />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/Could not refresh/);
    expect(screen.getByText('Alpha')).toBeTruthy();

    apiMocks.listJobs.mockResolvedValueOnce([job('job-a', 'Alpha 2')]);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Alpha 2')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('does not let a stale autosave retarget a newly opened job', async () => {
    let resolveAlpha!: (value: ReturnType<typeof job>) => void;
    const alphaSave = new Promise<ReturnType<typeof job>>((resolve) => {
      resolveAlpha = resolve;
    });
    apiMocks.listJobs.mockResolvedValue([job('job-a', 'Alpha'), job('job-b', 'Beta')]);
    apiMocks.updateJob.mockImplementation(
      (_organizationId: string, id: string, input: Record<string, unknown>) =>
        id === 'job-a' ? alphaSave : Promise.resolve({ ...job(id, 'Beta'), ...input }),
    );

    render(<EmployerJobs organization={organization} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Alpha' }));
    vi.useFakeTimers();
    fireEvent.change(screen.getByLabelText(/Job title/), {
      target: { value: 'Alpha revised' },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_050);
    });
    expect(apiMocks.updateJob).toHaveBeenCalledWith(
      'org-1',
      'job-a',
      expect.objectContaining({ title: 'Alpha revised' }),
      1,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Back to roles' }));
    expect((screen.getByLabelText(/Job title/) as HTMLInputElement).value).toBe('Alpha revised');
    await act(async () => {
      resolveAlpha({ ...job('job-a', 'Alpha revised') });
      await Promise.resolve();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Back to roles' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit Beta' }));
    expect((screen.getByLabelText(/Job title/) as HTMLInputElement).value).toBe('Beta');
    fireEvent.change(screen.getByLabelText(/Job title/), {
      target: { value: 'Beta revised' },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_050);
    });
    expect(apiMocks.updateJob).toHaveBeenLastCalledWith(
      'org-1',
      'job-b',
      expect.objectContaining({ title: 'Beta revised' }),
      1,
    );
  });

  it('waits for an explicit save before changing a live role', async () => {
    apiMocks.listJobs.mockResolvedValue([{ ...job('job-live', 'Live role'), status: 'published' }]);
    apiMocks.updateJob.mockImplementation(
      (_organizationId: string, id: string, input: Record<string, unknown>) =>
        Promise.resolve({ ...job(id, 'Live role'), ...input, status: 'published', version: 2 }),
    );
    render(<EmployerJobs organization={organization} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Live role' }));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fireEvent.change(screen.getByLabelText(/^Job title/), { target: { value: 'Live role v' } });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });
      expect(apiMocks.updateJob).not.toHaveBeenCalled();
      expect(screen.getByText(/candidates still see the live version/)).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
      await waitFor(() =>
        expect(apiMocks.updateJob).toHaveBeenCalledWith(
          'org-1',
          'job-live',
          expect.objectContaining({ title: 'Live role v' }),
          1,
        ),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('lets a live role with unsaved edits be saved, discarded or kept when leaving', async () => {
    const live = { ...job('job-live', 'Live role'), status: 'published' as const };
    apiMocks.listJobs.mockResolvedValue([live]);
    apiMocks.updateJob.mockImplementation(
      (_organizationId: string, id: string, input: Record<string, unknown>) =>
        Promise.resolve({ ...live, id, ...input, version: 2 }),
    );
    render(<EmployerJobs organization={organization} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Live role' }));
    fireEvent.change(screen.getByLabelText(/^Job title/), { target: { value: 'Live role v2' } });

    fireEvent.click(screen.getByRole('button', { name: 'Back to roles' }));
    const prompt = await screen.findByRole('alertdialog');
    expect(prompt.textContent).toMatch(/unsaved changes/);
    expect(document.activeElement?.textContent).toBe('Save and leave');
    fireEvent.click(within(prompt).getByRole('button', { name: 'Keep editing' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect((screen.getByLabelText(/^Job title/) as HTMLInputElement).value).toBe('Live role v2');

    fireEvent.click(screen.getByRole('button', { name: 'Back to roles' }));
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Discard changes',
      }),
    );
    expect(await screen.findByRole('button', { name: 'Edit Live role' })).toBeTruthy();
    expect(apiMocks.updateJob).not.toHaveBeenCalled();
  });

  it('asks before pausing over unsaved edits and can pause without saving them', async () => {
    const live = { ...job('job-live', 'Live role'), status: 'published' as const };
    apiMocks.listJobs.mockResolvedValue([live]);
    apiMocks.pauseJob.mockResolvedValue({ ...live, status: 'paused', version: 2 });
    render(<EmployerJobs organization={organization} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Live role' }));
    fireEvent.change(screen.getByLabelText(/^Job title/), { target: { value: 'Half typed' } });

    fireEvent.click(screen.getByRole('button', { name: 'More role actions' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Pause/ }));
    expect(apiMocks.pauseJob).not.toHaveBeenCalled();
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Discard and pause',
      }),
    );
    await waitFor(() => expect(apiMocks.pauseJob).toHaveBeenCalledWith('org-1', 'job-live'));
    expect(apiMocks.updateJob).not.toHaveBeenCalled();
    await waitFor(() =>
      expect((screen.getByLabelText(/^Job title/) as HTMLInputElement).value).toBe('Live role'),
    );
  });

  it('accepts any whole salary without a browser step mismatch', async () => {
    render(<EmployerJobs organization={organization} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Post your first role' }));
    for (const input of [screen.getByLabelText(/Minimum/), screen.getByLabelText(/Maximum/)]) {
      expect(input.getAttribute('min')).toBe('0');
      expect(input.getAttribute('step')).toBe('1');
    }
  });

  it('opens the role it was sent to and links applicants to that role', async () => {
    apiMocks.listJobs.mockResolvedValue([
      { ...job('job-1', 'Alpha'), applicantCount: 3 },
      job('job-2', 'Beta'),
    ]);
    const onReviewCandidates = vi.fn();
    const { unmount } = render(
      <EmployerJobs organization={organization} onReviewCandidates={onReviewCandidates} />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Review 3 candidates for Alpha' }));
    expect(onReviewCandidates).toHaveBeenCalledWith('job-1');
    unmount();

    render(<EmployerJobs organization={organization} openJobId="job-2" />);
    await waitFor(() =>
      expect((screen.getByLabelText(/^Job title/) as HTMLInputElement).value).toBe('Beta'),
    );
  });

  it('saves a dirty titled draft before leaving the editor', async () => {
    render(<EmployerJobs organization={organization} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Post your first role' }));
    fireEvent.change(screen.getByLabelText(/Job title/), {
      target: { value: 'Platform Engineer' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Back to roles' }));

    await waitFor(() => expect(apiMocks.createJob).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole('button', { name: 'Edit Platform Engineer' })).toBeTruthy();
  });

  it('reserves exact screening matches before assigning metadata to inserted questions', async () => {
    const richJob = {
      ...job('job-rich', 'Rich role'),
      screeningQuestions: [
        {
          id: 'question-1',
          question: 'Original question',
          prompt: 'Original question',
          type: 'select' as const,
          required: false,
          options: ['One', 'Two'],
        },
      ],
    };
    apiMocks.listJobs.mockResolvedValue([richJob]);
    apiMocks.updateJob.mockImplementation((_organizationId: string, _id: string, input: object) =>
      Promise.resolve({ ...richJob, ...input, version: 2 }),
    );

    render(<EmployerJobs organization={organization} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Rich role' }));
    vi.useFakeTimers();
    fireEvent.change(screen.getByLabelText(/Screening questions/), {
      target: { value: 'New question\nOriginal question' },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_050);
    });

    expect(apiMocks.updateJob).toHaveBeenCalledWith(
      'org-1',
      'job-rich',
      expect.objectContaining({
        screeningQuestions: [
          expect.objectContaining({
            question: 'New question',
            prompt: 'New question',
            type: 'text',
          }),
          expect.objectContaining({
            id: 'question-1',
            question: 'Original question',
            prompt: 'Original question',
            type: 'select',
            required: false,
            options: ['One', 'Two'],
          }),
        ],
      }),
      1,
    );
  });

  it('copies the published catalog job URL instead of the employer posting URL', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    apiMocks.listJobs.mockResolvedValue([
      {
        ...job('posting-1', 'Public role'),
        catalogJobId: 'catalog-job-1',
        status: 'published',
      },
    ]);

    render(<EmployerJobs organization={organization} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Public role' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Copy public link' }));

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const copied = new URL(String(writeText.mock.calls[0]?.[0]));
    expect(copied.pathname).toBe('/jobs/search');
    expect(copied.searchParams.get('job')).toBe('catalog-job-1');
    expect(copied.searchParams.get('job')).not.toBe('posting-1');
    expect(await screen.findByText('Link copied')).toBeTruthy();
  });

  it('offers only the tech role categories and fits the title example to the one picked', async () => {
    render(<EmployerJobs organization={organization} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Post your first role' }));

    const category = screen.getByLabelText(/Role category/) as HTMLSelectElement;
    expect(category.value).toBe('Software engineering');
    expect(Array.from(category.options).some((option) => option.value === '')).toBe(false);
    const labels = Array.from(category.options)
      .map((option) => option.value)
      .filter(Boolean);
    expect(labels).toEqual(HIRING_ROLE_CATEGORIES.map((entry) => entry.label));
    expect(labels).toHaveLength(13);
    expect(Array.from(category.options).map((option) => option.textContent)).toContain('AI / ML');

    fireEvent.change(category, { target: { value: 'Mobile' } });
    expect((screen.getByLabelText(/Job title/) as HTMLInputElement).placeholder).toBe(
      'Senior iOS Engineer',
    );
  });

  it('fills a new role from a template after a preview, and undoes it', async () => {
    const push = vi.fn();
    render(
      <ToastContext.Provider value={{ push }}>
        <EmployerJobs organization={organization} />
      </ToastContext.Provider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Post your first role' }));
    const bar = screen.getByTestId('employer-job-template-bar');
    fireEvent.click(within(bar).getByRole('button', { name: 'Backend engineer' }));

    const dialog = await screen.findByRole('dialog', { name: 'Backend engineer' });
    expect(within(dialog).getByRole('heading', { name: 'Senior Backend Engineer' })).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/^Team/), {
      target: { value: 'the Billing team' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use this post' }));

    const title = screen.getByLabelText(/Job title/) as HTMLInputElement;
    expect(title.value).toBe('Senior Backend Engineer');
    expect((screen.getByLabelText(/Role category/) as HTMLSelectElement).value).toBe('Backend');
    expect((screen.getByLabelText(/^Skills/) as HTMLInputElement).value).toContain('PostgreSQL');
    const description = screen.getByLabelText(/^Description/) as HTMLTextAreaElement;
    expect(description.value).toContain('You join the Billing team at');
    expect((screen.getByLabelText(/Minimum/) as HTMLInputElement).value).toBe('');
    expect(screen.getByText(/Look for the double brackets/)).toBeTruthy();

    act(() => push.mock.calls.at(-1)?.[2].onClick());
    expect(title.value).toBe('');
    expect(description.value).toBe('');
  });

  it('keeps typed text unless the person chooses to replace it', async () => {
    render(<EmployerJobs organization={organization} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Post your first role' }));
    const title = screen.getByLabelText(/Job title/) as HTMLInputElement;
    fireEvent.change(title, { target: { value: 'Payments Engineer' } });

    const pick = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Job post templates' }));
      const gallery = await screen.findByRole('dialog', { name: 'Job post templates' });
      fireEvent.click(within(gallery).getByRole('button', { name: 'Data engineer' }));
      return screen.findByRole('dialog', { name: 'Data engineer' });
    };
    let dialog = await pick();
    expect(within(dialog).getByText(/You already wrote the job title/)).toBeTruthy();
    fireEvent.change(within(dialog).getByRole('textbox', { name: /^Team/ }), {
      target: { value: 'the Billing team' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hybrid' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Fill the rest' }));
    expect(title.value).toBe('Payments Engineer');
    expect((screen.getByLabelText(/^Work mode/) as HTMLSelectElement).value).toBe('hybrid');
    // What one post said is not kept for the next one.
    expect(templateLibrary('jobs', 'employer-job-posts').getState().answers).toEqual({});
    expect((screen.getByLabelText(/^Skills/) as HTMLInputElement).value).toContain('Airflow');

    dialog = await pick();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Replace what I wrote' }));
    expect(title.value).toBe('Data Engineer');
  });

  it('saves the open post as a template that starts the next one', async () => {
    render(<EmployerJobs organization={organization} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Post your first role' }));
    fireEvent.change(screen.getByLabelText(/Job title/), { target: { value: 'Data Engineer' } });
    fireEvent.change(screen.getByLabelText(/^Description/), {
      target: { value: 'Our usual words.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save this post as a template' }));
    const save = await screen.findByRole('dialog', { name: 'Save as template' });
    fireEvent.change(within(save).getByRole('textbox'), { target: { value: 'Our data post' } });
    fireEvent.click(within(save).getByRole('button', { name: 'Save template' }));

    fireEvent.click(screen.getByRole('button', { name: 'Job post templates' }));
    const gallery = await screen.findByRole('dialog', { name: 'Job post templates' });
    fireEvent.click(within(gallery).getByRole('button', { name: 'Our data post' }));
    const dialog = await screen.findByRole('dialog', { name: 'Our data post' });
    expect(within(dialog).getByText('Our usual words.')).toBeTruthy();
  });

  it('adds suggested skills to the list and takes them out again', async () => {
    render(<EmployerJobs organization={organization} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Post your first role' }));
    const skills = screen.getByLabelText(/^Skills/) as HTMLInputElement;
    const group = screen.getByRole('group', { name: 'Skill suggestions' });
    fireEvent.click(within(group).getByRole('button', { name: 'Python' }));
    fireEvent.click(within(group).getByRole('button', { name: 'Java' }));
    expect(skills.value).toBe('Python, Java');
    fireEvent.click(within(group).getByRole('button', { name: 'Python' }));
    expect(skills.value).toBe('Java');
  });

  it('explains a 422 at publish for a non-tech title and keeps publishing off until it changes', async () => {
    const publishJob = vi
      .fn()
      .mockRejectedValue(
        new EmployerApiError(
          'LinearBits Jobs lists technology roles only: the title must name a software, web, mobile, data, AI/ML, DevOps/cloud, security, QA, IT, architecture or engineering-leadership role',
          422,
        ),
      );
    apiMocks.publishJob = publishJob;
    const draft = {
      ...job('job-ops', 'Office Manager'),
      location: 'Remote',
      description: 'x'.repeat(200),
      skills: ['Go', 'SQL', 'Kubernetes'],
    };
    apiMocks.listJobs.mockResolvedValue([draft]);
    render(<EmployerJobs organization={organization} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Office Manager' }));
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));

    expect(await screen.findByText('This title can’t be published.')).toBeTruthy();
    expect(screen.getByText(/lists technology roles only/)).toBeTruthy();
    expect(screen.getByLabelText(/Job title/).getAttribute('aria-invalid')).toBe('true');
    expect((screen.getByRole('button', { name: 'Publish' }) as HTMLButtonElement).disabled).toBe(
      true,
    );

    fireEvent.change(screen.getByLabelText(/Job title/), {
      target: { value: 'Senior Backend Engineer' },
    });
    expect(screen.queryByText('This title can’t be published.')).toBeNull();
  });

  it('inserts 3 standard engineering screening questions and updates the appeal strip', async () => {
    render(<EmployerJobs organization={organization} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Post your first role' }));
    const appeal = screen.getByTestId('employer-job-appeal-strip');
    expect(appeal.textContent).toContain('Add a pay range');
    fireEvent.change(screen.getByLabelText(/Minimum/), { target: { value: '150000' } });
    fireEvent.change(screen.getByLabelText(/Maximum/), { target: { value: '190000' } });
    expect(appeal.textContent).toContain('Pay range shown');

    fireEvent.click(screen.getByTestId('insert-standard-screening-questions'));
    expect((screen.getByLabelText(/Screening questions/) as HTMLTextAreaElement).value).toContain(
      'Are you legally authorized to work',
    );
  });
});
