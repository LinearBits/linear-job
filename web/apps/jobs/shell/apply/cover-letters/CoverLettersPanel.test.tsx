/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { coverStarters } from '../starterTemplates';
import { useUnsavedNavigationGuard } from '@jobs/hooks/useUnsavedEdits';
import type { ResumeSummary } from '@jobs/shell/resumes/data/resumesApi';
import type { ResumeAiRoute } from '@jobs/shell/resumes/data/resumesApi';
import type { JobSummary } from '@jobs/shell/jobs/data/jobsApi';

const toast = vi.hoisted(() => ({ push: vi.fn() }));
const api = vi.hoisted(() => ({
  pageCoverLetters: vi.fn(),
  getJobsFeatureState: vi.fn(),
  generateCoverLetter: vi.fn(),
  refineCoverLetter: vi.fn(),
  createCoverLetter: vi.fn(),
  updateCoverLetter: vi.fn(),
}));
const integrations = vi.hoisted(() => ({ getProfileIntegrations: vi.fn() }));
const jobsApi = vi.hoisted(() => ({ listApplicationsStrict: vi.fn() }));
const pilot = vi.hoisted(() => ({ route: null as ResumeAiRoute | null }));
vi.mock('@jobs/shell/apply/templates/useTemplateProfile', async () => {
  const { EMPTY_PROFILE } = await import('@jobs/shell/apply/templates/writingContext');
  return { useTemplateProfile: () => EMPTY_PROFILE };
});
vi.mock('@jobs/shell/resumes/studio/useStudioServices', () => ({
  useResumeAiRoute: () => ({ route: pilot.route }),
}));
vi.mock('@linearbits/shared/ui/toast', () => ({ useToast: () => toast }));
vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => true }));
vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/hub/auto-apply/autoApplyApi')>()),
  ...api,
}));
vi.mock('@/platform/api/profileIntegrationsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/platform/api/profileIntegrationsApi')>()),
  ...integrations,
}));
vi.mock('@jobs/shell/jobs/data/jobsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/jobs/data/jobsApi')>()),
  ...jobsApi,
}));

import { CoverLettersPanel, letterFileName } from './CoverLettersPanel';

/** The guard `JobsLayout` mounts over every Jobs page. */
function PageGuard() {
  useUnsavedNavigationGuard();
  return null;
}

beforeEach(() => {
  pilot.route = null;
  Object.values(api).forEach((mock) => mock.mockReset());
  api.pageCoverLetters.mockResolvedValue({ coverLetters: [], hasMore: false });
  api.getJobsFeatureState.mockResolvedValue('available');
  integrations.getProfileIntegrations.mockResolvedValue({
    ok: true,
    data: { ai: { providers: [] }, openai: { configured: false } },
  });
  jobsApi.listApplicationsStrict.mockReset();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('CoverLettersPanel', () => {
  it('auto-defaults the first résumé and labels untargeted drafts as General letter', async () => {
    const resumes = [
      { id: 'resume-1', title: 'Backend résumé' },
      { id: 'resume-2', title: 'Systems résumé' },
    ] as ResumeSummary[];
    const { rerender } = render(
      <MemoryRouter>
        <CoverLettersPanel resumes={[]} jobs={[]} />
      </MemoryRouter>,
    );
    const jobSelect = (await screen.findByRole('combobox', { name: 'Job' })) as HTMLSelectElement;
    expect(
      within(jobSelect).getByRole('option', { name: 'General letter (no tracked job)' }),
    ).toBeTruthy();

    rerender(
      <MemoryRouter>
        <CoverLettersPanel resumes={resumes} jobs={[]} />
      </MemoryRouter>,
    );
    const resumeSelect = screen.getByRole('combobox', { name: 'Résumé' }) as HTMLSelectElement;
    await waitFor(() => expect(resumeSelect.value).toBe('resume-1'));
  });

  it('starts a letter from the empty saved list', async () => {
    render(
      <MemoryRouter>
        <CoverLettersPanel resumes={[]} jobs={[]} />
      </MemoryRouter>,
    );
    expect(await screen.findByText('No saved letters yet')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Write a letter' }));
    expect(document.activeElement).toBe(
      screen.getByRole('textbox', { name: 'Cover letter draft' }),
    );
  });

  it('retries a failed tracked-job search', async () => {
    jobsApi.listApplicationsStrict
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({
        applications: [{ job: { id: 'job-1', title: 'Designer', companyName: 'Studio' } }],
        total: 1,
        limit: 100,
        offset: 0,
      });
    render(
      <MemoryRouter>
        <CoverLettersPanel resumes={[]} jobs={[]} />
      </MemoryRouter>,
    );

    fireEvent.change(await screen.findByRole('textbox', { name: 'Find tracked job' }), {
      target: { value: 'Designer' },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Retry job search' }));
    await waitFor(() =>
      expect(
        within(screen.getByRole('combobox', { name: 'Job' })).getByText('Designer — Studio'),
      ).toBeTruthy(),
    );
    expect(jobsApi.listApplicationsStrict).toHaveBeenCalledTimes(2);
  });

  it('saves a manual role without using its application ID as a posting ID', async () => {
    const application = {
      id: 'manual-1',
      job: null,
      jobTitle: 'QA Engineer',
      jobCompany: 'Juniper',
    };
    jobsApi.listApplicationsStrict.mockResolvedValueOnce({
      applications: [application, application],
      total: 2,
      limit: 100,
      offset: 0,
    });
    render(
      <MemoryRouter>
        <CoverLettersPanel resumes={[{ id: 'r1', title: 'Riley' } as ResumeSummary]} jobs={[]} />
      </MemoryRouter>,
    );
    const search = await screen.findByRole('textbox', { name: 'Find tracked job' });
    fireEvent.change(search, { target: { value: 'Juniper' } });
    const option = await screen.findByRole<HTMLOptionElement>('option', {
      name: 'QA Engineer — Juniper',
    });
    fireEvent.change(screen.getByRole('combobox', { name: 'Job' }), {
      target: { value: option.value },
    });
    fireEvent.change(search, { target: { value: '' } });
    expect(screen.getByText(/AI generation requires a linked job posting/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Generate with AI' })).toHaveProperty(
      'disabled',
      true,
    );
    fireEvent.change(screen.getByRole('textbox', { name: 'Cover letter draft' }), {
      target: { value: 'My letter' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save cover letter' }));
    await waitFor(() => expect(api.createCoverLetter).toHaveBeenCalledTimes(1));
    const [saved] = api.createCoverLetter.mock.calls[0]!;
    expect(saved).toMatchObject({
      jobTitle: 'QA Engineer',
      jobCompany: 'Juniper',
      title: 'Juniper — QA Engineer',
    });
    expect(saved).not.toHaveProperty('jobId');
  });

  it('loads an older tracked job when a search has more than 100 matches', async () => {
    const recentJobs = Array.from({ length: 100 }, (_, index) => ({
      job: { id: `job-${index}`, title: 'Engineer', companyName: `Company ${index}` },
    }));
    jobsApi.listApplicationsStrict
      .mockResolvedValueOnce({ applications: recentJobs, total: 101, limit: 100, offset: 0 })
      .mockResolvedValueOnce({
        applications: [
          { job: { id: 'job-oldest', title: 'Engineer', companyName: 'Oldest company' } },
        ],
        total: 101,
        limit: 100,
        offset: 100,
      });
    render(
      <MemoryRouter>
        <CoverLettersPanel resumes={[]} jobs={[]} />
      </MemoryRouter>,
    );

    fireEvent.change(await screen.findByRole('textbox', { name: 'Find tracked job' }), {
      target: { value: 'Engineer' },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Load more jobs' }));
    expect(jobsApi.listApplicationsStrict).toHaveBeenLastCalledWith({
      limit: 100,
      offset: 100,
      search: 'Engineer',
    });
    const job = screen.getByRole('combobox', { name: 'Job' });
    await waitFor(() => expect(within(job).getByText('Engineer — Oldest company')).toBeTruthy());
  });

  it('finds an older tracked job and keeps its details after clearing search', async () => {
    const olderJob = {
      id: 'job-older',
      title: 'Staff engineer',
      companyName: 'Older company',
    } as JobSummary;
    jobsApi.listApplicationsStrict.mockResolvedValue({
      applications: [{ job: olderJob }],
      total: 1,
      limit: 100,
      offset: 0,
    });
    api.createCoverLetter.mockResolvedValue({});
    render(
      <MemoryRouter>
        <CoverLettersPanel
          resumes={[]}
          jobs={
            [
              { id: 'job-recent', title: 'Recent role', companyName: 'Recent company' },
            ] as JobSummary[]
          }
        />
      </MemoryRouter>,
    );

    const search = await screen.findByRole('textbox', { name: 'Find tracked job' });
    fireEvent.change(search, { target: { value: 'Staff engineer' } });
    await waitFor(() =>
      expect(jobsApi.listApplicationsStrict).toHaveBeenCalledWith({
        limit: 100,
        offset: 0,
        search: 'Staff engineer',
      }),
    );
    const job = screen.getByRole('combobox', { name: 'Job' }) as HTMLSelectElement;
    await waitFor(() =>
      expect(within(job).getByText('Staff engineer — Older company')).toBeTruthy(),
    );
    fireEvent.change(job, { target: { value: olderJob.id } });
    fireEvent.change(search, { target: { value: '' } });
    expect(job.value).toBe(olderJob.id);

    fireEvent.change(screen.getByRole('textbox', { name: 'Cover letter draft' }), {
      target: { value: 'My letter' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save cover letter' }));
    await waitFor(() =>
      expect(api.createCoverLetter).toHaveBeenCalledWith(
        expect.objectContaining({
          jobId: olderJob.id,
          jobTitle: olderJob.title,
          jobCompany: olderJob.companyName,
          title: 'Older company — Staff engineer',
        }),
      ),
    );
  });

  it('restores the draft and tone when undoing a sample letter', async () => {
    render(
      <MemoryRouter>
        <CoverLettersPanel resumes={[]} jobs={[]} />
      </MemoryRouter>,
    );
    const tone = (await screen.findByRole('combobox', { name: 'Tone' })) as HTMLSelectElement;
    const draft = screen.getByRole('textbox', {
      name: 'Cover letter draft',
    }) as HTMLTextAreaElement;
    fireEvent.change(tone, { target: { value: 'formal' } });
    fireEvent.change(draft, { target: { value: 'My original letter' } });

    fireEvent.click(screen.getByRole('button', { name: /Sample cover letters/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Use sample' }));
    expect(tone.value).toBe(coverStarters[0]!.tone);
    expect(draft.value).toContain('Dear hiring team');

    const undo = toast.push.mock.calls.at(-1)?.[2]?.onClick;
    expect(undo).toBeTypeOf('function');
    await act(async () => undo());
    expect(tone.value).toBe('formal');
    expect(draft.value).toBe('My original letter');
  });

  it('keeps newer draft edits when an older AI generation arrives', async () => {
    let finishGeneration!: (value: { body: string }) => void;
    api.generateCoverLetter.mockReturnValue(
      new Promise<{ body: string }>((resolve) => {
        finishGeneration = resolve;
      }),
    );
    const resumes = [{ id: 'resume-1', title: 'My résumé' }] as ResumeSummary[];
    const jobs = [{ id: 'job-1', title: 'Engineer', companyName: 'Example' }] as JobSummary[];
    render(
      <MemoryRouter>
        <CoverLettersPanel resumes={resumes} jobs={jobs} />
      </MemoryRouter>,
    );
    const resume = (await screen.findByRole('combobox', { name: 'Résumé' })) as HTMLSelectElement;
    const job = screen.getByRole('combobox', { name: 'Job' }) as HTMLSelectElement;
    const draft = screen.getByRole('textbox', {
      name: 'Cover letter draft',
    }) as HTMLTextAreaElement;
    expect(screen.queryByRole('button', { name: 'Generate hosted letter' })).toBeNull();
    fireEvent.change(resume, { target: { value: 'resume-1' } });
    fireEvent.change(job, { target: { value: 'job-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Generate with AI' }));
    await waitFor(() => expect(api.generateCoverLetter).toHaveBeenCalledTimes(1));

    fireEvent.change(draft, { target: { value: 'My newer draft' } });
    await act(async () => finishGeneration({ body: 'Outdated AI letter' }));
    expect(draft.value).toBe('My newer draft');
    expect(screen.getByText(/Your letter changed while AI was writing/)).toBeTruthy();
  });

  it('opens a hosted cover letter as an editable draft without saving it', async () => {
    pilot.route = {
      available: false,
      source: 'none',
      provider: '',
      model: '',
      staff: false,
      hostedDrafts: { limit: 20, remaining: 20 },
    };
    api.getJobsFeatureState.mockResolvedValue('upgrade');
    api.generateCoverLetter.mockResolvedValueOnce({
      body: 'I can help build the Go services.',
      hostedDrafts: { limit: 20, remaining: 19 },
    });
    render(
      <MemoryRouter>
        <CoverLettersPanel
          resumes={[{ id: 'resume-1', title: 'My résumé' } as ResumeSummary]}
          jobs={[{ id: 'job-1', title: 'Engineer', companyName: 'Example' } as JobSummary]}
        />
      </MemoryRouter>,
    );
    const button = (await screen.findByRole('button', {
      name: 'Generate hosted letter',
    })) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.change(screen.getByRole('combobox', { name: 'Résumé' }), {
      target: { value: 'resume-1' },
    });
    fireEvent.change(screen.getByRole('combobox', { name: 'Job' }), { target: { value: 'job-1' } });
    fireEvent.click(button);
    expect(await screen.findByDisplayValue('I can help build the Go services.')).toBeTruthy();
    expect(api.generateCoverLetter).toHaveBeenCalledWith({
      resumeId: 'resume-1',
      jobId: 'job-1',
      tone: 'professional',
      hosted: true,
    });
    expect(api.createCoverLetter).not.toHaveBeenCalled();
    expect(await screen.findByText(/19 of 20 monthly hosted drafts left/)).toBeTruthy();
  });

  it('names the free own-key path and the Pro drafts in one line when AI is locked', async () => {
    pilot.route = {
      available: false,
      source: 'none',
      provider: '',
      model: '',
      staff: false,
    };
    api.getJobsFeatureState.mockResolvedValue('upgrade');
    render(
      <MemoryRouter>
        <CoverLettersPanel
          resumes={[{ id: 'resume-1', title: 'My résumé' } as ResumeSummary]}
          jobs={[{ id: 'job-1', title: 'Engineer', companyName: 'Example' } as JobSummary]}
        />
      </MemoryRouter>,
    );
    const line = await screen.findByTestId('cover-letter-pro-preview');
    expect(line.textContent).toContain('Your own key is free');
    expect(line.textContent).toContain('Pro adds 20 hosted');
  });

  it('keeps newer draft edits when an older AI refinement arrives', async () => {
    let finishRefinement!: (value: { body: string }) => void;
    api.refineCoverLetter.mockReturnValue(
      new Promise<{ body: string }>((resolve) => {
        finishRefinement = resolve;
      }),
    );
    render(
      <MemoryRouter>
        <CoverLettersPanel resumes={[]} jobs={[]} />
      </MemoryRouter>,
    );
    const draft = (await screen.findByRole('textbox', {
      name: 'Cover letter draft',
    })) as HTMLTextAreaElement;
    fireEvent.change(draft, { target: { value: 'First draft' } });
    const instruction = screen.getByRole('textbox', {
      name: 'Refinement instruction',
    }) as HTMLInputElement;
    fireEvent.change(instruction, { target: { value: 'Make it concise' } });
    fireEvent.click(screen.getByRole('button', { name: 'Refine' }));
    await waitFor(() => expect(api.refineCoverLetter).toHaveBeenCalledTimes(1));

    fireEvent.change(draft, { target: { value: 'My newer draft' } });
    await act(async () => finishRefinement({ body: 'Outdated refinement' }));
    expect(draft.value).toBe('My newer draft');
    expect(instruction.value).toBe('Make it concise');
    expect(screen.getByText(/Your letter changed while AI was refining/)).toBeTruthy();
  });

  it('offers Undo after a current AI refinement replaces the draft', async () => {
    api.refineCoverLetter.mockResolvedValue({ body: 'Concise version' });
    render(
      <MemoryRouter>
        <CoverLettersPanel resumes={[]} jobs={[]} />
      </MemoryRouter>,
    );
    const draft = (await screen.findByRole('textbox', {
      name: 'Cover letter draft',
    })) as HTMLTextAreaElement;
    fireEvent.change(draft, { target: { value: 'Original version' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Refinement instruction' }), {
      target: { value: 'Make it concise' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Refine' }));
    await waitFor(() => expect(draft.value).toBe('Concise version'));

    const undo = toast.push.mock.calls.at(-1)?.[2]?.onClick;
    expect(undo).toBeTypeOf('function');
    await act(async () => undo());
    expect(draft.value).toBe('Original version');
  });

  it('keeps a new letter typed while the previous draft is saving', async () => {
    let finishSave!: () => void;
    api.createCoverLetter.mockReturnValue(
      new Promise<void>((resolve) => {
        finishSave = resolve;
      }),
    );
    render(
      <MemoryRouter>
        <CoverLettersPanel resumes={[]} jobs={[]} />
      </MemoryRouter>,
    );
    const draft = (await screen.findByRole('textbox', {
      name: 'Cover letter draft',
    })) as HTMLTextAreaElement;
    fireEvent.change(draft, { target: { value: 'First draft' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save cover letter' }));
    await waitFor(() => expect(api.createCoverLetter).toHaveBeenCalledTimes(1));

    fireEvent.change(draft, { target: { value: 'New draft' } });
    await act(async () => finishSave());
    expect(draft.value).toBe('New draft');
  });

  it('keeps an edited saved letter open when its earlier save finishes', async () => {
    api.pageCoverLetters.mockResolvedValue({
      coverLetters: [
        {
          id: 'letter-1',
          title: 'Saved letter',
          body: 'Saved body',
          tone: 'professional',
          jobTitle: 'Engineer',
          jobCompany: 'Example',
        },
      ],
      hasMore: false,
    });
    let finishSave!: () => void;
    api.updateCoverLetter.mockReturnValue(
      new Promise<void>((resolve) => {
        finishSave = resolve;
      }),
    );
    render(
      <MemoryRouter>
        <CoverLettersPanel resumes={[]} jobs={[]} />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole('button', { name: /^Saved letter/ }));
    const row = screen.getByRole('dialog', { name: 'Saved letter' });
    fireEvent.click(within(row).getByRole('button', { name: 'Edit' }));
    const body = within(row).getByRole('textbox', {
      name: 'Cover letter body',
    }) as HTMLTextAreaElement;
    fireEvent.change(body, { target: { value: 'First body edit' } });
    fireEvent.click(within(row).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.updateCoverLetter).toHaveBeenCalledWith('letter-1', {
        title: 'Saved letter',
        body: 'First body edit',
        tone: 'professional',
      }),
    );

    fireEvent.change(body, { target: { value: 'Newer body edit' } });
    await act(async () => finishSave());
    expect(body.value).toBe('Newer body edit');
    expect(within(row).getByRole('button', { name: 'Save' })).toBeTruthy();
  });

  it('shows word count, reading time, and the length band for the draft', async () => {
    render(
      <MemoryRouter>
        <CoverLettersPanel resumes={[]} jobs={[]} />
      </MemoryRouter>,
    );
    const draft = await screen.findByRole('textbox', { name: 'Cover letter draft' });

    fireEvent.change(draft, { target: { value: Array(120).fill('word').join(' ') } });
    expect(screen.getByText(/120 words · <1 min read/)).toBeTruthy();
    expect(screen.getByText('Short · aim for 250–400 words')).toBeTruthy();

    fireEvent.change(draft, { target: { value: Array(300).fill('word').join(' ') } });
    expect(screen.getByText(/300 words · ~1 min read/)).toBeTruthy();
    expect(screen.getByText('Good length')).toBeTruthy();

    fireEvent.change(draft, { target: { value: Array(520).fill('word').join(' ') } });
    expect(screen.getByText('Long · trim toward 400 words')).toBeTruthy();
  });

  it('lists every unfilled placeholder before saving and selects one in the draft', async () => {
    render(
      <MemoryRouter>
        <CoverLettersPanel resumes={[]} jobs={[]} />
      </MemoryRouter>,
    );
    const draft = (await screen.findByRole('textbox', {
      name: 'Cover letter draft',
    })) as HTMLTextAreaElement;
    fireEvent.change(draft, {
      target: { value: 'Dear [[company]] team, I want the {{role}} role at [[company]].' },
    });

    const save = screen.getByRole('button', { name: 'Save cover letter' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    const warning = document.getElementById(save.getAttribute('aria-describedby')!)!;
    expect(warning.textContent).toContain('Fill 2 placeholders before saving');
    const list = within(warning).getByRole('list', { name: 'Unfilled placeholders' });
    expect(within(list).getAllByRole('button')).toHaveLength(2);

    fireEvent.click(within(list).getByRole('button', { name: 'Select {{role}} in the letter' }));
    expect(document.activeElement).toBe(draft);
    expect(draft.value.slice(draft.selectionStart, draft.selectionEnd)).toBe('{{role}}');

    fireEvent.change(draft, { target: { value: 'Dear Acme team, I want the engineer role.' } });
    expect(screen.queryByRole('list', { name: 'Unfilled placeholders' })).toBeNull();
    expect(save.disabled).toBe(false);
    expect(save.hasAttribute('aria-describedby')).toBe(false);
  });

  it('explains a placeholder that blocks saving an edited letter', async () => {
    api.pageCoverLetters.mockResolvedValue({
      coverLetters: [
        { id: 'letter-1', title: 'Saved letter', body: 'Saved body', tone: 'professional' },
      ],
      hasMore: false,
    });
    render(
      <MemoryRouter>
        <CoverLettersPanel resumes={[]} jobs={[]} />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole('button', { name: /^Saved letter/ }));
    const row = screen.getByRole('dialog', { name: 'Saved letter' });
    fireEvent.click(within(row).getByRole('button', { name: 'Edit' }));
    fireEvent.change(within(row).getByRole('textbox', { name: 'Cover letter body' }), {
      target: { value: 'I led [[a measurable result]].' },
    });

    expect((within(row).getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(within(row).getByText('Fill 1 placeholder before saving:')).toBeTruthy();
    expect(
      within(row).getByRole('button', { name: 'Select [[a measurable result]] in the letter' }),
    ).toBeTruthy();
  });

  it('duplicates a saved letter and opens the copy for renaming', async () => {
    const original = {
      id: 'letter-1',
      title: 'Saved letter',
      body: 'Saved body',
      tone: 'formal',
      jobId: 'job-1',
      jobTitle: 'Engineer',
      jobCompany: 'Example',
    };
    const copy = { ...original, id: 'letter-2', title: 'Saved letter (copy)' };
    api.pageCoverLetters
      .mockResolvedValueOnce({ coverLetters: [original], hasMore: false })
      .mockResolvedValue({ coverLetters: [copy, original], hasMore: false });
    api.createCoverLetter.mockResolvedValue(copy);
    render(
      <MemoryRouter>
        <CoverLettersPanel resumes={[]} jobs={[]} />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole('button', { name: /^Saved letter/ }));
    const row = screen.getByRole('dialog', { name: 'Saved letter' });
    fireEvent.click(within(row).getByRole('button', { name: 'More letter actions' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Duplicate/ }));

    await waitFor(() =>
      expect(api.createCoverLetter).toHaveBeenCalledWith({
        jobId: 'job-1',
        jobTitle: 'Engineer',
        jobCompany: 'Example',
        title: 'Saved letter (copy)',
        body: 'Saved body',
        tone: 'formal',
      }),
    );
    const title = (await screen.findByRole('textbox', {
      name: 'Cover letter title',
    })) as HTMLInputElement;
    expect(title.value).toBe('Saved letter (copy)');
    // The copy opens in the letter sheet, ready to rename.
    expect(title.closest('[role="dialog"]')).toBeTruthy();
    expect(document.activeElement).toBe(title);
    expect(
      (screen.getByRole('textbox', { name: 'Cover letter body' }) as HTMLTextAreaElement).value,
    ).toBe('Saved body');
    await waitFor(() => expect(api.pageCoverLetters).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('textbox', { name: 'Cover letter title' })).toBe(title);
  });

  it('holds back a letter over 20,000 characters instead of letting the server cut it', async () => {
    render(
      <MemoryRouter>
        <CoverLettersPanel resumes={[]} jobs={[]} />
      </MemoryRouter>,
    );
    const draft = await screen.findByRole('textbox', { name: 'Cover letter draft' });
    fireEvent.change(draft, { target: { value: `${'word '.repeat(4000)}Best, Ada!` } });
    const save = screen.getByRole('button', { name: 'Save cover letter' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    expect(screen.getByText(/Keep the letter under 20,000 characters \(\d+ over\)\./)).toBeTruthy();
    expect(draft.getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(draft, { target: { value: 'A short, finished letter.' } });
    expect(save.disabled).toBe(false);
  });

  it('asks before an in-panel link drops an unsaved draft', async () => {
    const original = window.confirm;
    const confirm = vi.fn(() => false);
    window.confirm = confirm;
    render(
      <MemoryRouter>
        <PageGuard />
        <CoverLettersPanel resumes={[]} jobs={[]} />
      </MemoryRouter>,
    );
    fireEvent.change(await screen.findByRole('textbox', { name: 'Cover letter draft' }), {
      target: { value: 'Dear team, a draft in progress.' },
    });
    fireEvent.click(screen.getByRole('link', { name: 'Add one in Résumé Studio' }));
    expect(confirm).toHaveBeenCalledTimes(1);
    window.confirm = original;
  });

  it('says so when a letter could not be downloaded', async () => {
    api.pageCoverLetters.mockResolvedValue({
      coverLetters: [{ id: 'letter-1', title: 'Saved letter', body: 'Saved body', tone: 'formal' }],
      hasMore: false,
    });
    const blocked = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      throw new Error('blocked');
    });
    render(
      <MemoryRouter>
        <CoverLettersPanel resumes={[]} jobs={[]} />
      </MemoryRouter>,
    );
    fireEvent.change(await screen.findByRole('textbox', { name: 'Cover letter draft' }), {
      target: { value: 'A short, finished letter.' },
    });
    for (const name of [/^Download \.txt/, /^Download \.md/]) {
      toast.push.mockClear();
      fireEvent.click(screen.getByRole('button', { name: 'More draft actions' }));
      fireEvent.click(await screen.findByRole('button', { name }));
      expect(toast.push).toHaveBeenCalledWith('Could not download the letter. Try again.', 'bad');
    }

    toast.push.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /^Saved letter/ }));
    const sheet = screen.getByRole('dialog', { name: 'Saved letter' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'More letter actions' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Download \.txt/ }));
    expect(toast.push).toHaveBeenCalledWith('Could not download the letter. Try again.', 'bad');
    blocked.mockRestore();
  });

  it('names downloads after the title in any script', () => {
    expect(letterFileName('Café Noir — Ingénieure logiciel')).toBe(
      'café-noir-ingénieure-logiciel.txt',
    );
    expect(letterFileName('株式会社 — エンジニア')).toBe('株式会社-エンジニア.txt');
    expect(letterFileName('  —  ')).toBe('cover-letter.txt');
  });

  it('flags cover letter clichés and confirms clean direct phrasing', async () => {
    render(
      <MemoryRouter>
        <CoverLettersPanel resumes={[]} jobs={[]} />
      </MemoryRouter>,
    );
    const draft = await screen.findByRole('textbox', { name: 'Cover letter draft' });
    fireEvent.change(draft, {
      target: {
        value: 'To whom it may concern, I am writing to apply because I am a hard worker.',
      },
    });
    const linter = screen.getByTestId('cover-letter-cliche-linter');
    expect(linter.textContent).toContain('Cliché check (3):');

    fireEvent.change(draft, {
      target: {
        value: 'At Acme, your platform team shipped sub-millisecond routing across 40 regions.',
      },
    });
    expect(screen.getByTestId('cover-letter-cliche-linter').textContent).toContain(
      'Cliché check clean',
    );
  });
});
