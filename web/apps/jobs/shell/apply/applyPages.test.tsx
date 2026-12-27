/**
 * @vitest-environment happy-dom
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APPLY_CARDS } from '@jobs/jobsPaths';
import { JOBS_WORKSPACES } from '@jobs/shell/nav/jobsNav';
import type { JobSummary } from '@jobs/shell/jobs/data/jobsApi';

const mockProfileDirty = vi.hoisted(() => ({ value: false }));
vi.mock('./profile/ApplicantProfilePanel', async () => {
  const { useReportUnsavedEdits } = await import('@jobs/hooks/useUnsavedEdits');
  return {
    ApplicantProfilePanel: () => {
      useReportUnsavedEdits(mockProfileDirty.value);
      return <p>profile panel</p>;
    },
  };
});
vi.mock('./answers/AnswerLibraryPanel', () => ({
  AnswerLibraryPanel: () => <p>answers panel</p>,
}));
vi.mock('./preferences/ApplyPreferencesPanel', () => ({
  ApplyPreferencesPanel: () => <p>preferences panel</p>,
}));
vi.mock('@jobs/shell/hub/shared/ExtensionPanel', () => ({
  ExtensionPanel: () => <p>extension panel</p>,
}));
vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => true }));
vi.mock('./useApplyKitSources', () => ({
  useApplyKitSources: () => ({
    resumes: [],
    jobs: [],
    loading: false,
    error: null,
    retry: () => {},
  }),
}));
vi.mock('./templates/useTemplateProfile', async () => {
  const { EMPTY_PROFILE } = await import('./templates/writingContext');
  return { useTemplateProfile: () => EMPTY_PROFILE };
});
const mockDeleteCoverLetter = vi.hoisted(() => vi.fn());
const mockCreateCoverLetter = vi.hoisted(() => vi.fn());
const mockGenerateCoverLetter = vi.hoisted(() => vi.fn());
const mockPageCoverLetters = vi.hoisted(() => vi.fn());
const mockFeatureState = vi.hoisted(() => vi.fn());
const mockGetIntegrations = vi.hoisted(() => vi.fn());
vi.mock('@/platform/api/profileIntegrationsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/platform/api/profileIntegrationsApi')>()),
  getProfileIntegrations: mockGetIntegrations,
}));
vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/hub/auto-apply/autoApplyApi')>()),
  getJobsFeatureState: mockFeatureState,
  deleteCoverLetter: mockDeleteCoverLetter,
  createCoverLetter: mockCreateCoverLetter,
  generateCoverLetter: mockGenerateCoverLetter,
  pageCoverLetters: mockPageCoverLetters,
  listCoverLetters: async () => [
    {
      id: 'l1',
      title: 'Acme — Backend Engineer',
      body: 'Dear Acme,',
      tone: 'professional',
      source: 'manual',
      createdAt: '2026-11-01T00:00:00Z',
      updatedAt: '2026-11-01T00:00:00Z',
    },
  ],
}));

import { ApplySettingsPage } from './ApplySettingsPage';
import { ProfileAnswersPage } from './ProfileAnswersPage';
import { CoverLettersPanel } from './cover-letters/CoverLettersPanel';
import { WritingKitHubPage } from './WritingKitHubPage';

function PathProbe() {
  return <output data-testid="path">{useLocation().pathname}</output>;
}

function SearchProbe() {
  return <output data-testid="search">{useLocation().search}</output>;
}

function renderAt(path: string, page: ReactElement) {
  return render(<MemoryRouter initialEntries={[path]}>{page}</MemoryRouter>);
}

afterEach(() => {
  vi.restoreAllMocks();
});

beforeEach(() => {
  mockGenerateCoverLetter.mockReset();
  mockFeatureState.mockReset().mockResolvedValue('granted');
  mockGetIntegrations.mockReset().mockResolvedValue({
    ok: true,
    data: { openai: { configured: false }, ai: { providers: [] } },
  });
  mockPageCoverLetters.mockReset().mockResolvedValue({
    coverLetters: [
      {
        id: 'l1',
        title: 'Acme — Backend Engineer',
        body: 'Dear Acme,',
        tone: 'professional',
        source: 'manual',
        createdAt: '2026-11-01T00:00:00Z',
        updatedAt: '2026-11-01T00:00:00Z',
      },
    ],
    hasMore: false,
  });
});

describe('Apply Kit pages', () => {
  it('are résumés, the Writing Kit with its four pages, and AI Apply', () => {
    const apply = JOBS_WORKSPACES.find((workspace) => workspace.id === 'apply')!;
    expect(apply.pages.map(({ label, to }) => [label, to])).toEqual([
      ['Résumés', '/jobs/resumes'],
      ['Writing Kit', '/jobs/apply/profile'],
      ['AI Apply', '/jobs/apply/ai'],
    ]);
    const kit = apply.pages.find((page) => page.id === 'writing-kit')!;
    expect(kit.children?.map(({ label, to }) => [label, to])).toEqual([
      ['Profile & answers', '/jobs/apply/profile'],
      ['Cover letters', '/jobs/apply/cover-letters'],
      ['Templates', '/jobs/apply/templates'],
      ['Application kits', '/jobs/apply/kits'],
    ]);
  });
});

describe('WritingKitHubPage', () => {
  it('opens on one command row whose view switch controls the view below', () => {
    renderAt(
      '/jobs/apply/profile',
      <>
        <WritingKitHubPage />
        <PathProbe />
      </>,
    );
    const tab = screen.getByRole('tab', { name: 'Profile & answers' });
    expect(tab.getAttribute('aria-selected')).toBe('true');
    const panel = screen.getByRole('tabpanel');
    expect(panel.id).toBe(tab.getAttribute('aria-controls'));
    expect(panel.getAttribute('aria-labelledby')).toBe(tab.id);
    expect(within(panel).getByText('profile panel')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: /Templates/ }));
    expect(screen.getByTestId('path').textContent).toBe('/jobs/apply/templates');
  });

  it('asks before a view switch would drop unsaved profile edits', async () => {
    mockProfileDirty.value = true;
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    vi.stubGlobal('confirm', confirm);
    try {
      renderAt(
        '/jobs/apply/profile',
        <>
          <WritingKitHubPage />
          <PathProbe />
        </>,
      );
      fireEvent.click(screen.getByRole('tab', { name: /Cover letters/ }));
      await act(async () => {});
      expect(screen.getByTestId('path').textContent).toBe('/jobs/apply/profile');
      fireEvent.click(screen.getByRole('tab', { name: /Cover letters/ }));
      await waitFor(() =>
        expect(screen.getByTestId('path').textContent).toBe('/jobs/apply/cover-letters'),
      );
      expect(confirm).toHaveBeenCalledTimes(2);
    } finally {
      mockProfileDirty.value = false;
      vi.unstubAllGlobals();
    }
  });

  it('keeps the filter and the open template in the address, and what was typed across templates', () => {
    renderAt(
      '/jobs/apply/templates?family=follow_up',
      <>
        <WritingKitHubPage />
        <SearchProbe />
      </>,
    );
    const search = () => new URLSearchParams(screen.getByTestId('search').textContent ?? '');
    const jobTitle = () => screen.getByRole('textbox', { name: 'Job title' }) as HTMLInputElement;
    expect(search().get('t')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Checking in after applying/ }));
    expect(search().get('t')).toBe('follow-up/one-week');
    expect(search().get('family')).toBe('follow_up');
    fireEvent.change(jobTitle(), { target: { value: 'Staff SRE' } });

    fireEvent.click(screen.getByRole('button', { name: 'Back to all templates' }));
    expect(search().get('t')).toBeNull();
    expect(search().get('family')).toBe('follow_up');
    // Writing its own address does not remount the workbench: typed values stay.
    fireEvent.click(screen.getByRole('button', { name: /^Withdrawing an application/ }));
    expect(jobTitle().value).toBe('Staff SRE');
  });

  it('opens a shared link to one template straight away', () => {
    renderAt('/jobs/apply/templates?family=offer&t=offer%2Fnegotiate-base', <WritingKitHubPage />);
    expect(screen.getByRole('heading', { name: 'Asking for more base pay' })).toBeTruthy();
  });

  it('lifts the templates view’s family picker and search into its command row', () => {
    renderAt('/jobs/apply/templates', <WritingKitHubPage />);
    const row = screen.getByRole('heading', { name: 'Writing Kit' }).closest('header')!;
    expect(within(row).getByRole('searchbox', { name: 'Search templates' })).toBeTruthy();
    expect(within(row).getByRole('button', { name: /Template family:/ })).toBeTruthy();
    expect(
      within(screen.getByRole('tabpanel')).queryByRole('searchbox', { name: 'Search templates' }),
    ).toBeNull();
  });
});

describe('ProfileAnswersPage', () => {
  it('shows the applicant profile and the screening answers as two cards', () => {
    renderAt('/jobs/apply/profile', <ProfileAnswersPage />);
    const profile = screen.getByRole('region', { name: 'Applicant profile' });
    const answers = screen.getByRole('region', { name: 'Screening answers' });
    expect(within(profile).getByText('profile panel')).toBeTruthy();
    expect(within(answers).getByText('answers panel')).toBeTruthy();
    expect(answers.id).toBe(APPLY_CARDS.answers.id);
    expect(profile.parentElement?.className).toContain('xl:grid-cols-');
    expect(answers.className).toContain('xl:sticky');
  });

  it('brings the answers card into view for an #answers link', () => {
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
    renderAt(APPLY_CARDS.answers.to, <ProfileAnswersPage />);
    expect(scroll).toHaveBeenCalled();
    expect(scroll.mock.contexts[0]).toBe(screen.getByRole('region', { name: 'Screening answers' }));
  });

  it('leaves the scroll position alone without a hash', () => {
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
    renderAt('/jobs/apply/profile', <ProfileAnswersPage />);
    expect(scroll).not.toHaveBeenCalled();
  });
});

describe('CoverLettersPanel', () => {
  it('offers AI provider setup after access changes during generation', async () => {
    mockGenerateCoverLetter.mockRejectedValueOnce(new Error('upgrade required'));
    renderAt(
      '/jobs/apply/cover-letters',
      <CoverLettersPanel
        resumes={[
          {
            id: 'r1',
            title: 'Backend',
            originalFilename: 'cv.pdf',
            isPublic: false,
            updatedAt: '',
          },
        ]}
        jobs={[{ id: 'j1', title: 'Engineer', companyName: 'Acme' } as JobSummary]}
      />,
    );
    await screen.findByRole('region', { name: 'New cover letter' });
    fireEvent.change(screen.getByRole('combobox', { name: /^Résumé/ }), {
      target: { value: 'r1' },
    });
    fireEvent.change(screen.getByRole('combobox', { name: /^Job/ }), { target: { value: 'j1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Generate with AI' }));
    expect(await screen.findByText(/Connect your LLM provider/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open AI keys' }).getAttribute('href')).toBe(
      '/jobs/settings#ai-keys',
    );
  });

  it('allows a selected personal provider to generate and refine without platform AI access', async () => {
    mockFeatureState.mockResolvedValue('upgrade');
    mockGetIntegrations.mockResolvedValue({
      ok: true,
      data: {
        openai: { configured: true },
        ai: {
          activeProvider: 'anthropic',
          providers: [
            { provider: 'openai', configured: true, active: false, model: 'gpt-4o' },
            { provider: 'anthropic', configured: true, active: true, model: 'claude-sonnet-4-6' },
          ],
        },
      },
    });
    renderAt(
      '/jobs/apply/cover-letters',
      <CoverLettersPanel
        resumes={[
          {
            id: 'r1',
            title: 'Backend',
            originalFilename: 'cv.pdf',
            isPublic: false,
            updatedAt: '',
          },
        ]}
        jobs={[{ id: 'j1', title: 'Engineer', companyName: 'Acme' } as JobSummary]}
      />,
    );
    await screen.findByRole('region', { name: 'New cover letter' });
    fireEvent.change(screen.getByRole('combobox', { name: /^Résumé/ }), {
      target: { value: 'r1' },
    });
    fireEvent.change(screen.getByRole('combobox', { name: /^Job/ }), { target: { value: 'j1' } });
    await screen.findByText(/Uses your active LLM provider/);
    expect(
      (screen.getByRole('button', { name: 'Generate with AI' }) as HTMLButtonElement).disabled,
    ).toBe(false);
    fireEvent.change(screen.getByRole('textbox', { name: 'Cover letter draft' }), {
      target: { value: 'Dear team, I am interested.' },
    });
    expect(screen.getByRole('button', { name: 'Refine' })).toBeTruthy();
  });

  it('keeps platform AI locked when a saved personal key is not selected', async () => {
    mockFeatureState.mockResolvedValue('upgrade');
    mockGetIntegrations.mockResolvedValue({
      ok: true,
      data: {
        openai: { configured: true },
        ai: {
          providers: [{ provider: 'openai', configured: true, active: false, model: 'gpt-4o' }],
        },
      },
    });
    renderAt('/jobs/apply/cover-letters', <CoverLettersPanel resumes={[]} jobs={[]} />);
    await screen.findByRole('region', { name: 'New cover letter' });
    await waitFor(() => expect(mockGetIntegrations).toHaveBeenCalled());
    expect(screen.getByText(/to generate letters on your own tokens/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Connect an AI key' }).getAttribute('href')).toBe(
      '/jobs/settings#ai-keys',
    );
    expect(
      (screen.getByRole('button', { name: /Generate with AI/ }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('recognizes a legacy personal OpenAI key when no providers are saved', async () => {
    mockFeatureState.mockResolvedValue('upgrade');
    mockGetIntegrations.mockResolvedValue({
      ok: true,
      data: { openai: { configured: true }, ai: { providers: [] } },
    });
    renderAt('/jobs/apply/cover-letters', <CoverLettersPanel resumes={[]} jobs={[]} />);
    await screen.findByText(/Uses your active LLM provider/);
    expect(screen.queryByRole('link', { name: 'Connect an AI key' })).toBeNull();
  });

  it('searches saved letters beyond the first page and loads older letters on demand', async () => {
    const letter = (id: string, title: string) => ({
      id,
      title,
      body: 'A personal letter.',
      tone: 'professional',
      source: 'manual',
      createdAt: '2026-11-01T00:00:00Z',
      updatedAt: '2026-11-01T00:00:00Z',
    });
    mockPageCoverLetters.mockImplementation(async ({ search, offset }) => {
      if (search === 'Zeta') return { coverLetters: [letter('z', 'Zeta analyst')], hasMore: false };
      if (search === 'Nobody') return { coverLetters: [], hasMore: false };
      if (offset === 12) return { coverLetters: [letter('older', 'Older letter')], hasMore: false };
      return {
        coverLetters: Array.from({ length: 12 }, (_, index) =>
          letter(String(index), `Letter ${index}`),
        ),
        hasMore: true,
      };
    });

    renderAt('/jobs/apply/cover-letters', <CoverLettersPanel resumes={[]} jobs={[]} />);
    const search = await screen.findByRole('searchbox', { name: 'Search saved cover letters' });
    expect(screen.getByRole('button', { name: 'Load more letters' })).toBeTruthy();
    fireEvent.change(search, { target: { value: 'Zeta' } });
    expect(await screen.findByText('Zeta analyst')).toBeTruthy();
    expect(mockPageCoverLetters).toHaveBeenCalledWith({ search: 'Zeta', limit: 12 });
    expect(screen.queryByText('Letter 0')).toBeNull();

    fireEvent.change(search, { target: { value: 'Nobody' } });
    expect(await screen.findByText(/No saved letters match your search/)).toBeTruthy();
    expect(screen.queryByText('No saved letters yet')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    await screen.findByText('Letter 0');
    fireEvent.click(screen.getByRole('button', { name: 'Load more letters' }));
    expect(await screen.findByText('Older letter')).toBeTruthy();
    expect(mockPageCoverLetters).toHaveBeenCalledWith({ search: '', limit: 12, offset: 12 });
  });

  it('puts the letter editor beside the saved letters', async () => {
    renderAt('/jobs/apply/cover-letters', <CoverLettersPanel resumes={[]} jobs={[]} />);
    const saved = await screen.findByRole('region', { name: 'Saved letters' });
    const editor = screen.getByRole('region', { name: 'New cover letter' });
    expect(within(saved).getByText('Acme — Backend Engineer')).toBeTruthy();
    expect(within(editor).getByRole('textbox', { name: 'Cover letter draft' })).toBeTruthy();
    expect(saved.parentElement).toBe(editor.parentElement);
    expect(editor.parentElement?.className).toContain('lg:grid-cols-');
  });

  it('labels the pickers by their visible labels', async () => {
    renderAt('/jobs/apply/cover-letters', <CoverLettersPanel resumes={[]} jobs={[]} />);
    expect(await screen.findByRole('combobox', { name: /^Résumé/ })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: /^Job/ })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Select résumé…' })).toBeTruthy();
  });

  it('previews categorized cover letters and requires personal evidence before saving', async () => {
    mockCreateCoverLetter.mockClear();
    mockCreateCoverLetter.mockResolvedValue({});
    renderAt('/jobs/apply/cover-letters', <CoverLettersPanel resumes={[]} jobs={[]} />);
    await screen.findByRole('region', { name: 'New cover letter' });
    fireEvent.click(screen.getByRole('button', { name: /Sample cover letters/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Core letters' }));
    fireEvent.click(screen.getByRole('button', { name: /Short and direct/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Use sample' }));
    expect(
      (screen.getByRole('textbox', { name: 'Cover letter draft' }) as HTMLTextAreaElement).value,
    ).toContain('[[relevant skill or project]]');
    expect(
      (screen.getByRole('button', { name: 'Save cover letter' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(mockCreateCoverLetter).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('textbox', { name: 'Cover letter draft' }), {
      target: { value: 'A completed personal letter.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save cover letter' }));
    await waitFor(() =>
      expect(mockCreateCoverLetter).toHaveBeenCalledWith(
        expect.objectContaining({ body: 'A completed personal letter.' }),
      ),
    );
  });

  it('says why Generate is off with no tracked jobs and links to Find jobs', async () => {
    renderAt(
      '/jobs/apply/cover-letters',
      <CoverLettersPanel
        resumes={[
          {
            id: 'r1',
            title: 'Backend',
            originalFilename: 'cv.pdf',
            isPublic: false,
            updatedAt: '',
          },
        ]}
        jobs={[]}
      />,
    );
    const generate = await screen.findByRole('button', { name: /Generate with AI/ });
    expect((generate as HTMLButtonElement).disabled).toBe(true);
    expect(generate.getAttribute('aria-describedby')).toBeTruthy();
    expect(screen.getByText(/haven’t saved one yet/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Find jobs' }).getAttribute('href')).toBe(
      '/jobs/search',
    );
  });

  it('shows a source load failure with a retry', async () => {
    const onRetry = vi.fn();
    renderAt(
      '/jobs/apply/cover-letters',
      <CoverLettersPanel
        resumes={[]}
        jobs={[]}
        sourcesError="Could not load your tracked jobs."
        onRetrySources={onRetry}
      />,
    );
    expect(await screen.findByText('Could not load your tracked jobs.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalled();
  });

  it('confirms a delete and titles a failure as a delete failure', async () => {
    mockDeleteCoverLetter.mockRejectedValueOnce(new Error('Server error'));
    renderAt('/jobs/apply/cover-letters', <CoverLettersPanel resumes={[]} jobs={[]} />);

    fireEvent.click(await screen.findByRole('button', { name: /^Acme — Backend Engineer/ }));
    const sheet = screen.getByRole('dialog', { name: 'Acme — Backend Engineer' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'More letter actions' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Delete/ }));
    expect(mockDeleteCoverLetter).not.toHaveBeenCalled();
    expect(within(sheet).getByText(/Delete this letter\?/)).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(mockDeleteCoverLetter).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Could not delete the cover letter')).toBeTruthy();
    expect(screen.queryByText('Could not load cover letters')).toBeNull();
  });
});

describe('ApplySettingsPage', () => {
  it('stacks match preferences and the browser extension as Setup sections', () => {
    renderAt('/jobs/apply/ai?view=setup', <ApplySettingsPage />);
    const preferences = screen.getByRole('region', { name: 'Match preferences' });
    expect(preferences.id).toBe(APPLY_CARDS.preferences.id);
    expect(within(preferences).getByText('preferences panel')).toBeTruthy();
    const extension = screen.getByText('extension panel').parentElement;
    expect(extension?.id).toBe(APPLY_CARDS.extension.id);
    // One settings column, not a two-card grid.
    expect(preferences.parentElement?.className).not.toContain('grid-cols-2');
  });

  it('renders just the asked-for section', () => {
    renderAt('/jobs/apply/ai?view=setup', <ApplySettingsPage section="extension" />);
    expect(screen.getByText('extension panel')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Match preferences' })).toBeNull();
  });

  it('brings the extension into view for an #extension link', () => {
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
    renderAt(APPLY_CARDS.extension.to, <ApplySettingsPage />);
    expect(scroll.mock.contexts[0]).toBe(screen.getByText('extension panel').parentElement);
  });
});
