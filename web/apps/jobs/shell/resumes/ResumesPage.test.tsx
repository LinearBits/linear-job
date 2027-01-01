/**
 * @vitest-environment happy-dom
 */
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Link, MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { ResumesPage } from './ResumesPage';
import { platformFetchResult } from '@jobs/platform/api/platformClient';

const mockListResumesResult = vi.hoisted(() => vi.fn());
const mockDeleteResume = vi.hoisted(() => vi.fn());
const mockRestoreResume = vi.hoisted(() => vi.fn());
const mockListDeletedResumesResult = vi.hoisted(() => vi.fn());
const mockGetResumeResult = vi.hoisted(() => vi.fn());
const mockCanFeature = vi.hoisted(() => vi.fn());
const mockAuthState = vi.hoisted(() => ({
  configured: false,
  loading: false,
  userId: 'owner-1',
  profile: { id: 'owner-1' } as { id: string; admin_role?: string },
  isAnonymous: false,
  ensureSignedIn: async () => 'owner-1',
}));
const mockDeleteGuestResume = vi.hoisted(() => vi.fn());
const mockDeleteGuestResumeFile = vi.hoisted(() => vi.fn());
const mockListGuestResumeSummaries = vi.hoisted(() => vi.fn());
const mockUploadResume = vi.hoisted(() => vi.fn());
const mockCreateResumeFromMapping = vi.hoisted(() => vi.fn());
const mockGetGuestResumeAsApi = vi.hoisted(() => vi.fn());

vi.mock('@/platform/session/authContext', () => ({
  useAuth: () => mockAuthState,
  useAuthOptional: () => mockAuthState,
}));

vi.mock('@/hooks/useEntitlements', () => ({
  useEntitlements: () => ({ can: mockCanFeature }),
}));

vi.mock('@jobs/hooks/useJobsNavigation', () => ({
  useJobsNavigation: () => ({
    goHome: vi.fn(),
    openSettings: vi.fn(),
    openStorageSettings: vi.fn(),
  }),
}));

vi.mock('@jobs/hooks/useGuestMigrationRefresh', () => ({ useGuestMigrationRefresh: () => {} }));

// The matches popover is a market lookup outside this page's behavior.
vi.mock('@jobs/shell/jobs/data/jobsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/jobs/data/jobsApi')>()),
}));

vi.mock('@jobs/shell/components/ViewOnlyBanner', () => ({ ViewOnlyBanner: () => null }));
vi.mock('./PasteProfileImport', () => ({ PasteProfileImport: () => <p>Paste panel</p> }));
vi.mock('./ResumeEditor', () => ({
  ResumeEditor: ({
    resume,
    onSaved,
    onBack,
    backLabel,
    onDirtyChange,
    initialTab,
    panelRequest,
    switcher,
  }: {
    resume: {
      id: string;
      title: string;
      originalFilename: string;
      isPublic: boolean;
      updatedAt: string;
      parseStatus?: string;
      parseMode?: string;
      parseError?: string;
      mapping: unknown;
      ownerProfileId?: string;
      contentType?: string;
      createdAt?: string;
    };
    onSaved: (r: typeof resume) => void;
    onBack?: () => void;
    backLabel?: string;
    onDirtyChange?: (dirty: boolean) => void;
    initialTab: string;
    panelRequest?: { tab: string; nonce: number } | null;
    switcher?: ReactNode;
  }) => (
    <div>
      <p>Editing {resume.title}</p>
      <p>Saved at {resume.updatedAt}</p>
      <p>Opened on {initialTab}</p>
      {panelRequest ? <p>Asked for {panelRequest.tab}</p> : null}
      {switcher}
      <button tabIndex={0} type="button" onClick={() => onDirtyChange?.(true)}>
        Mark editor dirty
      </button>
      {onBack ? (
        <button tabIndex={0} type="button" onClick={onBack}>
          Back to {backLabel ?? 'All résumés'}
        </button>
      ) : null}
      <button
        tabIndex={0}
        type="button"
        onClick={() =>
          onSaved({
            ...resume,
            parseStatus: 'ready',
            parseMode: 'python',
            parseError: '',
            updatedAt: '2026-07-29T12:00:00.000Z',
          })
        }
      >
        Simulate reprocess save
      </button>
    </div>
  ),
}));
vi.mock('./DirectoryPage', () => ({
  DirectoryPage: ({
    query,
    onCustomize,
  }: {
    query: string;
    onCustomize: (resume: {
      id: string;
      ownerProfileId: string;
      title: string;
      originalFilename: string;
      contentType: string;
      mapping: {
        contact: { name: string; email: string; phone: string; location: string; links: string[] };
        summary: string;
        skills: string[];
        experience: unknown[];
        projects: unknown[];
        education: unknown[];
        certifications: unknown[];
      };
      isPublic: boolean;
      parseStatus: string;
      createdAt: string;
      updatedAt: string;
    }) => void;
  }) => (
    <div data-testid="directory-page">
      <h1>Public résumés</h1>
      Directory:{query}
      <button
        tabIndex={0}
        type="button"
        onClick={() =>
          onCustomize({
            id: 'dir-resume-1',
            ownerProfileId: 'owner-2',
            title: 'Directory Resume',
            originalFilename: 'directory.pdf',
            contentType: 'application/pdf',
            mapping: {
              contact: { name: 'Candidate', email: '', phone: '', location: '', links: [] },
              summary: 'Summary',
              skills: [],
              experience: [],
              projects: [],
              education: [],
              certifications: [],
            },
            isPublic: true,
            parseStatus: 'ready',
            createdAt: '2026-07-21T00:00:00.000Z',
            updatedAt: '2026-07-21T00:00:00.000Z',
          })
        }
      >
        Customize from directory
      </button>
    </div>
  ),
}));

function SearchProbe() {
  const { search } = useLocation();
  return <div data-testid="search">{search}</div>;
}

function HistoryBack() {
  const navigate = useNavigate();
  return (
    <button tabIndex={0} type="button" onClick={() => void navigate(-1)}>
      History back
    </button>
  );
}

function sampleResume(id = 'resume-1', title = 'Resume 1') {
  return {
    id,
    ownerProfileId: 'owner-1',
    title,
    originalFilename: `${id}.pdf`,
    contentType: 'application/pdf',
    mapping: {
      contact: { name: 'Candidate', email: '', phone: '', location: '', links: [] as string[] },
      summary: 'Summary',
      skills: [] as string[],
      experience: [] as unknown[],
      projects: [] as unknown[],
      education: [] as unknown[],
      certifications: [] as unknown[],
    },
    isPublic: false,
    parseStatus: 'ready' as const,
    createdAt: '2026-07-21T00:00:00.000Z',
    updatedAt: '2026-07-21T00:00:00.000Z',
  };
}

function renderResumes(initialEntry = '/resumes') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <SearchProbe />
      <ResumesPage />
    </MemoryRouter>,
  );
}

vi.mock('@jobs/store/guestPersistence', () => ({
  createGuestResume: vi.fn(),
  emptyResumeMapping: () => ({
    contact: { name: '', email: '', phone: '', location: '', links: [] },
    summary: '',
    skills: [],
    experience: [],
    projects: [],
    education: [],
    certifications: [],
  }),
  localResumeToApi: vi.fn(),
  deleteGuestResume: mockDeleteGuestResume,
  deleteGuestResumeFile: mockDeleteGuestResumeFile,
  getGuestResumeAsApi: mockGetGuestResumeAsApi,
  isGuestResumeId: (id: string) => id.startsWith('local-'),
  listGuestResumeSummaries: mockListGuestResumeSummaries,
  updateGuestResume: vi.fn(),
}));

vi.mock('@jobs/platform/api/platformClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/platform/api/platformClient')>()),
  platformFetchResult: vi.fn().mockResolvedValue({ ok: true, status: 200, data: {} }),
}));

vi.mock('./data/resumesApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./data/resumesApi')>()),
  getResumeAiRoute: vi
    .fn()
    .mockResolvedValue({ ok: true, data: { available: true, source: 'byok' } }),
  createResumeFromMapping: mockCreateResumeFromMapping,
  createResumeSnapshot: vi.fn().mockResolvedValue({ ok: false, error: 'offline' }),
  listResumeVariants: vi.fn().mockResolvedValue([]),
  deleteResume: mockDeleteResume,
  restoreResume: mockRestoreResume,
  listDeletedResumesResult: mockListDeletedResumesResult,
  downloadResumeSource: vi.fn(),
  getResumeResult: mockGetResumeResult,
  listResumesResult: mockListResumesResult,
  listResumeFormats: vi.fn().mockResolvedValue({
    available: true,
    source: 'python',
    maxUploadBytes: 25 * 1024 * 1024,
    formats: [
      {
        id: 'pdf',
        label: 'PDF',
        extensions: ['.pdf'],
        mimeTypes: ['application/pdf'],
        maxBytes: 25 * 1024 * 1024,
      },
    ],
  }),
  updateResume: vi.fn(),
  uploadResume: mockUploadResume,
}));

/** The library is the command row's switcher popover inside the editor. */
function openSwitcher() {
  fireEvent.click(screen.getByRole('button', { name: /^Your résumés/ }));
  return screen.getByRole('dialog', { name: 'Your résumés' });
}

function cardFor(title: string) {
  return screen.getByRole('article', { name: title });
}

const SUMMARIES = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    id: `resume-${index + 1}`,
    title: `Resume ${index + 1}`,
    originalFilename: `resume-${index + 1}.pdf`,
    isPublic: false,
    updatedAt: `2026-07-${String(29 - index).padStart(2, '0')}T00:00:00.000Z`,
  }));

describe('ResumesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    Object.defineProperty(window, 'confirm', {
      configurable: true,
      writable: true,
      value: vi.fn(() => true),
    });
    mockAuthState.configured = false;
    mockAuthState.loading = false;
    mockAuthState.profile = { id: 'owner-1' };
    vi.mocked(platformFetchResult).mockResolvedValue({ ok: true, status: 200, data: {} });
    mockAuthState.isAnonymous = false;
    mockCanFeature.mockReturnValue(true);
    mockListGuestResumeSummaries.mockReturnValue([]);
    mockGetGuestResumeAsApi.mockReset();
    mockDeleteGuestResume.mockReturnValue(true);
    mockDeleteGuestResumeFile.mockResolvedValue(true);
    mockListResumesResult.mockReset();
    mockDeleteResume.mockResolvedValue(true);
    mockRestoreResume.mockReset();
    mockListDeletedResumesResult.mockReset();
    mockListDeletedResumesResult.mockResolvedValue({
      ok: true,
      data: { resumes: [], retentionDays: 30 },
    });
    mockUploadResume.mockReset();
    mockListResumesResult.mockResolvedValue({ ok: true, data: SUMMARIES(3) });
    mockGetResumeResult.mockReset();
    mockGetResumeResult.mockImplementation(async (id: string) => ({
      ok: true,
      data: sampleResume(id, `Resume ${id.replace('resume-', '')}`),
    }));
  });

  it('lands on the 4-slot Selection Hub first before entering the editor', async () => {
    renderResumes();

    expect(await screen.findByRole('heading', { level: 1, name: 'Résumé Studio' })).toBeTruthy();
    expect(screen.getByText('3 of 4 used')).toBeTruthy();
    expect(screen.getByRole('article', { name: 'Resume 1' })).toBeTruthy();
    expect(screen.getByRole('article', { name: 'Resume 2' })).toBeTruthy();
    expect(screen.getByRole('article', { name: 'Resume 3' })).toBeTruthy();
    // The slot meter says how many are used; the add row doesn't repeat it.
    expect(await screen.findByRole('heading', { name: 'Add a résumé' })).toBeTruthy();
    expect(screen.getByTestId('search').textContent).toBe('');
    expect(screen.queryByText(/^Editing /)).toBeNull();
  });

  it('enters the editor when clicking Open on a hub slot and returns via Back', async () => {
    renderResumes();
    await screen.findByRole('article', { name: 'Resume 2' });

    fireEvent.click(within(cardFor('Resume 2')).getByRole('button', { name: 'Open' }));

    expect(await screen.findByText('Editing Resume 2')).toBeTruthy();
    expect(screen.getByTestId('search').textContent).toBe('?view=editor&resume=resume-2');

    fireEvent.click(screen.getByRole('button', { name: 'Back to All résumés' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Résumé Studio' })).toBeTruthy();
    expect(screen.getByTestId('search').textContent).toBe('');
  });

  it('opens directly on the Insights panel when clicking Insights on a hub card', async () => {
    renderResumes();
    await screen.findByRole('article', { name: 'Resume 1' });
    fireEvent.click(screen.getByRole('button', { name: 'More actions for Resume 1' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Insights/ }));

    expect(await screen.findByText('Editing Resume 1')).toBeTruthy();
    expect(screen.getByText('Opened on meaning')).toBeTruthy();
  });

  it('filters and pins résumés on the 4-slot Selection Hub', async () => {
    renderResumes();
    await screen.findByRole('article', { name: 'Resume 1' });

    fireEvent.change(screen.getByLabelText('Filter résumés'), { target: { value: 'Resume 3' } });
    expect(screen.getByRole('article', { name: 'Resume 3' })).toBeTruthy();
    expect(screen.queryByRole('article', { name: 'Resume 1' })).toBeNull();

    fireEvent.change(screen.getByLabelText('Filter résumés'), {
      target: { value: 'nothing like it' },
    });
    expect(screen.getByText('No résumés match “nothing like it”.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filter' }));
    expect(screen.getByRole('article', { name: 'Resume 1' })).toBeTruthy();

    // "Main" is the résumé matches, Job Companion, and Home use, shared with the rest of Jobs.
    const slot3 = screen.getByRole('article', { name: 'Resume 3' }).closest('.resume-hub__slot')!;
    fireEvent.click(screen.getByRole('button', { name: 'More actions for Resume 3' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Set as main/ }));
    expect(within(slot3 as HTMLElement).getByText('Main')).toBeTruthy();
    expect(screen.getAllByRole('article')[0]?.getAttribute('aria-labelledby')).toBe(
      within(slot3 as HTMLElement)
        .getByRole('article')
        .getAttribute('aria-labelledby'),
    );
  });

  it('opens the résumé a pinned link names', async () => {
    renderResumes('/resumes?resume=resume-2');

    expect(await screen.findByText('Editing Resume 2')).toBeTruthy();
    expect(screen.getByTestId('search').textContent).toBe('?view=editor&resume=resume-2');
  });

  it('lands a ?panel=matches link on the editor’s Matches panel', async () => {
    renderResumes('/resumes?panel=matches&resume=resume-2');

    expect(await screen.findByText('Editing Resume 2')).toBeTruthy();
    expect(screen.getByText('Opened on matches')).toBeTruthy();
    expect(screen.getByTestId('search').textContent).toBe(
      '?view=editor&resume=resume-2&panel=matches',
    );
  });

  it('lists every résumé as a game card in the editor switcher', async () => {
    renderResumes('/resumes?view=editor&resume=resume-1');
    await screen.findByText('Editing Resume 1');

    const switcher = openSwitcher();
    expect(within(switcher).getByText('3 / 4 slots')).toBeTruthy();
    expect(within(switcher).getAllByRole('article')).toHaveLength(3);
    expect(
      within(within(switcher).getByRole('article', { name: 'Resume 1' })).getByText('Editing'),
    ).toBeTruthy();
    expect(
      await within(within(switcher).getByRole('article', { name: 'Resume 1' })).findByText(
        'Strength',
      ),
    ).toBeTruthy();
    expect(
      within(within(switcher).getByRole('article', { name: 'Resume 1' })).getByText('Tailored'),
    ).toBeTruthy();
  });

  it('disables adding a résumé when four source resumes are stored', async () => {
    mockListResumesResult.mockResolvedValue({ ok: true, data: SUMMARIES(4) });
    renderResumes('/resumes?view=editor&resume=resume-1');
    await screen.findByText('Editing Resume 1');

    const switcher = openSwitcher();
    expect(within(switcher).getByText('4 / 4 slots')).toBeTruthy();
    const note = within(switcher).getByText(/You have 4 résumés — delete one to add another/);
    for (const name of ['Upload', 'Paste text', 'Start blank']) {
      const button = within(switcher).getByRole('button', { name }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      expect(button.getAttribute('aria-describedby')).toBe(note.id);
    }
  });

  it('uses the platform owner’s server quota and preserves all four existing résumés', async () => {
    mockAuthState.profile = { id: 'owner-1', admin_role: 'owner' };
    vi.mocked(platformFetchResult).mockResolvedValue({
      ok: true,
      status: 200,
      data: { limit: 20 },
    });
    mockListResumesResult.mockResolvedValue({ ok: true, data: SUMMARIES(4) });
    renderResumes('/resumes?view=editor&resume=resume-1');
    await screen.findByText('Editing Resume 1');
    const switcher = openSwitcher();
    await within(switcher).findByText('4 / 20 slots');
    expect(
      (within(switcher).getByRole('button', { name: 'Upload' }) as HTMLButtonElement).disabled,
    ).toBe(false);
    expect(platformFetchResult).toHaveBeenCalledWith('/api/resumes/quota', expect.anything());
  });

  it('opens the intake landing when there is no résumé yet', async () => {
    mockListResumesResult.mockResolvedValue({ ok: true, data: [] });
    renderResumes();

    expect(await screen.findByRole('heading', { level: 1, name: 'Résumé Studio' })).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'Drop your résumé here' })).toBeTruthy();
    expect(screen.getByText('0 of 4 used')).toBeTruthy();
    expect(screen.getByTestId('search').textContent).toBe('');
  });

  it('creates a résumé from a Role Blueprint on the Hub', async () => {
    mockCreateResumeFromMapping.mockResolvedValue({
      ok: true,
      resume: sampleResume('resume-bp', 'Staff Software Engineer'),
    });
    mockListResumesResult.mockResolvedValue({ ok: true, data: [] });
    renderResumes();
    await screen.findByRole('heading', { name: 'Drop your résumé here' });

    fireEvent.click(screen.getByRole('button', { name: /Use starter for Staff \/ Principal/ }));

    expect(await screen.findByText('Editing Staff Software Engineer')).toBeTruthy();
    expect(mockCreateResumeFromMapping).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Staff Software Engineer' }),
    );
  });

  it('browses samples with arrow keys and only creates the chosen starter', async () => {
    mockListResumesResult.mockResolvedValue({ ok: true, data: [] });
    mockCreateResumeFromMapping.mockResolvedValue({
      ok: true,
      resume: sampleResume('resume-bp', 'Staff Software Engineer'),
    });
    renderResumes();
    const trigger = await screen.findByRole('button', { name: 'Preview Backend / Systems' });
    trigger.focus();
    fireEvent.click(trigger);
    const preview = screen.getByRole('dialog', { name: 'Backend / Systems' });
    fireEvent.keyDown(within(preview).getByRole('button', { name: 'Next starter' }), {
      key: 'ArrowLeft',
    });
    expect(screen.getByRole('dialog', { name: 'Government IT' })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.activeElement).toBe(trigger);
    expect(mockCreateResumeFromMapping).not.toHaveBeenCalled();
    fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog');
    fireEvent.keyDown(within(dialog).getByRole('button', { name: 'Next starter' }), {
      key: 'ArrowRight',
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use starter' }));
    expect(await screen.findByText('Editing Staff Software Engineer')).toBeTruthy();
    expect(mockCreateResumeFromMapping).toHaveBeenCalledTimes(1);
    expect(mockCreateResumeFromMapping).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Staff Software Engineer' }),
    );
  });

  it('keeps the library filter, layout and sort when returning from the editor', async () => {
    renderResumes();
    const filter = await screen.findByRole('searchbox', { name: 'Filter résumés' });
    fireEvent.change(filter, { target: { value: 'missing' } });
    fireEvent.click(screen.getByRole('button', { name: 'Clear filter' }));
    expect(screen.getAllByRole('article')).toHaveLength(3);
    fireEvent.click(screen.getByRole('radio', { name: 'List' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sort résumés' }));
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'A–Z' }));
    fireEvent.change(filter, { target: { value: 'Resume 2' } });
    expect(screen.getAllByRole('article')).toHaveLength(1);
    fireEvent.click(within(cardFor('Resume 2')).getByRole('button', { name: 'Open' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Back to All résumés' }));
    expect(await screen.findByRole('radio', { name: 'List', checked: true })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sort résumés' }).textContent).toContain('A–Z');
    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(cardFor('Resume 2')).toBeTruthy();
  });

  it('offers retry on a failed library load and hides creation when every slot is used', async () => {
    mockListResumesResult
      .mockResolvedValueOnce({ ok: false, error: 'Offline' })
      .mockResolvedValue({ ok: true, data: SUMMARIES(4) });
    renderResumes();
    const retry = await screen.findByRole('button', { name: 'Retry' });
    expect(screen.queryByRole('button', { name: 'New résumé' })).toBeNull();
    fireEvent.click(retry);
    expect(await screen.findByRole('article', { name: 'Resume 4' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'New résumé' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Role starters' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Compare' })).toBeTruthy();
  });

  it('uses the LLM engineering sample for preview and creation', async () => {
    mockListResumesResult.mockResolvedValue({ ok: true, data: [] });
    mockCreateResumeFromMapping.mockResolvedValue({
      ok: true,
      resume: sampleResume('resume-llm', 'LLM Engineer'),
    });
    renderResumes();
    fireEvent.click(await screen.findByRole('button', { name: 'Preview LLM Engineer' }));
    const dialog = screen.getByRole('dialog', { name: 'LLM Engineer' });
    expect(dialog.textContent).toContain('Tool calling');
    expect(dialog.textContent).not.toMatch(/Machine Learning|PyTorch|\bML\b/i);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use starter' }));
    expect(await screen.findByText('Editing LLM Engineer')).toBeTruthy();
    expect(mockCreateResumeFromMapping).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'LLM Engineer',
        mapping: expect.objectContaining({
          experience: [expect.objectContaining({ role: 'LLM Engineer' })],
        }),
      }),
    );
  });

  it('opens an uploaded résumé and adds it to the switcher', async () => {
    mockListResumesResult.mockResolvedValue({ ok: true, data: [] });
    mockUploadResume.mockResolvedValue({
      ok: true,
      resume: {
        ...sampleResume('resume-uploaded', 'Uploaded Resume'),
        createdAt: '2026-07-28T00:00:00.000Z',
        updatedAt: '2026-07-28T00:00:00.000Z',
      },
    });
    renderResumes();
    await screen.findByRole('heading', { name: 'Drop your résumé here' });

    fireEvent.change(screen.getByLabelText('Upload résumé file'), {
      target: {
        files: [new File(['resume'], 'uploaded.pdf', { type: 'application/pdf' })],
      },
    });

    expect(await screen.findByText('Editing Uploaded Resume')).toBeTruthy();
    openSwitcher();
    expect(screen.getByRole('heading', { name: 'Uploaded Resume' })).toBeTruthy();
    expect(within(cardFor('Uploaded Resume')).getByText('Ready')).toBeTruthy();
  });

  it('switches résumés from the name switcher, with no tab row above the editor', async () => {
    renderResumes('/resumes?view=editor&resume=resume-1');
    await screen.findByText('Editing Resume 1');
    // The old ribbon of résumé tabs duplicated the switcher: it is gone.
    expect(screen.queryByRole('navigation', { name: 'Your résumés' })).toBeNull();
    openSwitcher();
    expect(
      within(cardFor('Resume 1'))
        .getByRole('button', { name: 'Open' })
        .getAttribute('aria-current'),
    ).toBe('true');
    mockGetResumeResult.mockResolvedValue({ ok: true, data: sampleResume('resume-2', 'Resume 2') });
    fireEvent.click(within(cardFor('Resume 2')).getByRole('button', { name: 'Open' }));
    await screen.findByText('Editing Resume 2');
  });

  it('adds another résumé from the switcher without leaving the editor', async () => {
    renderResumes('/resumes?view=editor&resume=resume-1');
    await screen.findByText('Editing Resume 1');

    fireEvent.click(within(openSwitcher()).getByRole('button', { name: 'Paste text' }));

    const dialog = await screen.findByRole('dialog', { name: 'Add a résumé' });
    expect(within(dialog).getByText('Paste panel')).toBeTruthy();
    expect(screen.getByText('Editing Resume 1')).toBeTruthy();
  });

  it('keeps focus inside the delete dialog while deletion is pending', async () => {
    let resolveDelete!: (result: boolean) => void;
    mockDeleteResume.mockReturnValue(
      new Promise<boolean>((resolve) => {
        resolveDelete = resolve;
      }),
    );
    renderResumes('/resumes?view=editor&resume=resume-1');
    await screen.findByText('Editing Resume 1');

    fireEvent.click(within(openSwitcher()).getByRole('button', { name: 'Delete Resume 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    const dialog = screen.getByRole('dialog', { name: 'Delete résumé?' });
    await waitFor(() => expect(dialog.getAttribute('aria-busy')).toBe('true'));
    fireEvent.keyDown(window, { key: 'Tab' });

    expect(document.activeElement).toBe(dialog);
    expect(dialog.contains(document.activeElement)).toBe(true);

    await act(async () => resolveDelete(true));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('focuses the announced deletion status and keeps the open résumé', async () => {
    renderResumes('/resumes?view=editor&resume=resume-1');
    await screen.findByText('Editing Resume 1');

    fireEvent.click(within(openSwitcher()).getByRole('button', { name: 'Delete Resume 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    const status = await screen.findByText('Resume 2 deleted.');
    await waitFor(() => expect(document.activeElement).toBe(status));
    expect(status.getAttribute('role')).toBe('status');
    expect(status.getAttribute('tabindex')).toBe('-1');
    expect(screen.getByText('Editing Resume 1')).toBeTruthy();
    openSwitcher();
    expect(screen.queryByRole('button', { name: 'Delete Resume 2' })).toBeNull();
  });

  it('says a saved résumé can be restored, and Undo brings it back', async () => {
    mockRestoreResume.mockResolvedValue({ ok: true, data: sampleResume('resume-2', 'Resume 2') });
    renderResumes('/resumes?view=editor&resume=resume-1');
    await screen.findByText('Editing Resume 1');

    fireEvent.click(within(openSwitcher()).getByRole('button', { name: 'Delete Resume 2' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete résumé?' });
    expect(dialog.textContent).toContain('moves to Recently deleted');
    expect(dialog.textContent).toContain('restore it for 30 days');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));

    await screen.findByText('Resume 2 deleted.');
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));

    expect(await screen.findByText('Resume 2 restored.')).toBeTruthy();
    expect(mockRestoreResume).toHaveBeenCalledWith('resume-2');
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    openSwitcher();
    expect(screen.getByRole('button', { name: 'Delete Resume 2' })).toBeTruthy();
  });

  it('explains plainly when Undo finds every slot taken', async () => {
    mockRestoreResume.mockResolvedValue({
      ok: false,
      error: 'You already have four résumés.',
      code: 'resume_limit_reached',
      status: 409,
    });
    renderResumes('/resumes?view=editor&resume=resume-1');
    await screen.findByText('Editing Resume 1');

    fireEvent.click(within(openSwitcher()).getByRole('button', { name: 'Delete Resume 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await screen.findByText('Resume 2 deleted.');
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));

    expect(
      await screen.findByText('You already have 4 résumés. Delete one, then restore “Resume 2”.'),
    ).toBeTruthy();
  });

  it('restores from Recently deleted on the hub', async () => {
    mockListDeletedResumesResult.mockResolvedValue({
      ok: true,
      data: {
        retentionDays: 30,
        resumes: [
          {
            id: 'resume-9',
            title: 'Old CV',
            originalFilename: 'old.pdf',
            deletedAt: '2026-11-17T10:00:00.000Z',
            restorableUntil: '2026-12-17T10:00:00.000Z',
            updatedAt: '2026-11-01T10:00:00.000Z',
          },
        ],
      },
    });
    mockRestoreResume.mockResolvedValue({ ok: true, data: sampleResume('resume-9', 'Old CV') });
    renderResumes();

    const toggle = await screen.findByRole('button', { name: /Recently deleted/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(screen.getByText(/Kept for 30 days/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Restore Old CV' }));

    expect(await screen.findByRole('article', { name: 'Old CV' })).toBeTruthy();
    expect(screen.getByText('Old CV restored.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Recently deleted/ })).toBeNull();
  });

  it('says beside Recently deleted why a restore did not fit', async () => {
    mockListResumesResult.mockResolvedValue({ ok: true, data: SUMMARIES(4) });
    mockListDeletedResumesResult.mockResolvedValue({
      ok: true,
      data: {
        retentionDays: 30,
        resumes: [
          {
            id: 'resume-9',
            title: 'Old CV',
            originalFilename: 'old.pdf',
            deletedAt: '2026-11-17T10:00:00.000Z',
            restorableUntil: '2026-12-17T10:00:00.000Z',
            updatedAt: '2026-11-01T10:00:00.000Z',
          },
        ],
      },
    });
    mockRestoreResume.mockResolvedValue({
      ok: false,
      error: 'You already have four résumés.',
      code: 'resume_limit_reached',
      status: 409,
    });
    renderResumes();

    fireEvent.click(await screen.findByRole('button', { name: /Recently deleted/ }));
    expect(screen.getByText(/All 4 slots are in use/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Restore Old CV' }));

    const alert = await screen.findByText(
      'You already have 4 résumés. Delete one, then restore “Old CV”.',
    );
    expect(alert.closest('[role="alert"]')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Restore Old CV' })).toBeTruthy();
  });

  it('returns to the 4-slot Selection Hub when the open résumé is deleted', async () => {
    renderResumes('/resumes?view=editor&resume=resume-1');
    await screen.findByText('Editing Resume 1');

    fireEvent.click(within(openSwitcher()).getByRole('button', { name: 'Delete Resume 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    expect(await screen.findByText('Resume 1 deleted.')).toBeTruthy();
    expect(await screen.findByRole('heading', { level: 1, name: 'Résumé Studio' })).toBeTruthy();
    expect(screen.getByTestId('search').textContent).toBe('');
  });

  it('returns to the landing when the last résumé is deleted', async () => {
    mockListResumesResult.mockResolvedValue({ ok: true, data: SUMMARIES(1) });
    renderResumes('/resumes?view=editor&resume=resume-1');
    await screen.findByText('Editing Resume 1');

    fireEvent.click(within(openSwitcher()).getByRole('button', { name: 'Delete Resume 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    expect(await screen.findByText('Resume 1 deleted.')).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'Drop your résumé here' })).toBeTruthy();
  });

  describe('guest drafts', () => {
    const local = {
      id: 'local-resume-1',
      title: 'Local Resume',
      originalFilename: 'local.pdf',
      isPublic: false,
      updatedAt: '2026-07-21T00:00:00.000Z',
    };

    beforeEach(() => {
      mockAuthState.isAnonymous = true;
      mockCanFeature.mockReturnValue(false);
      mockListGuestResumeSummaries.mockReturnValue([local]);
      mockGetGuestResumeAsApi.mockImplementation((id: string) =>
        id === local.id ? sampleResume(local.id, local.title) : null,
      );
    });

    it('removes the guest resume even when on-device file cleanup fails', async () => {
      mockDeleteGuestResumeFile.mockResolvedValue(false);
      renderResumes('/resumes?view=editor&resume=local-resume-1');
      await screen.findByText('Editing Local Resume');

      fireEvent.click(within(openSwitcher()).getByRole('button', { name: 'Delete Local Resume' }));
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

      expect(
        await screen.findByText(
          'Local Resume deleted. Some stored file data may remain on this device.',
        ),
      ).toBeTruthy();
      expect(mockDeleteGuestResume).toHaveBeenCalledWith('local-resume-1');
      expect(mockDeleteGuestResumeFile).toHaveBeenCalledWith('local-resume-1');
      expect(screen.queryByRole('dialog', { name: 'Delete résumé?' })).toBeNull();
      expect(
        await screen.findByRole('heading', { name: 'Sign in to import a résumé' }),
      ).toBeTruthy();
    });

    it('removes guest resume metadata before its stored file', async () => {
      renderResumes('/resumes?view=editor&resume=local-resume-1');
      await screen.findByText('Editing Local Resume');

      fireEvent.click(within(openSwitcher()).getByRole('button', { name: 'Delete Local Resume' }));
      // A device-only draft has no Recently deleted to wait in.
      expect(screen.getByRole('dialog', { name: 'Delete résumé?' }).textContent).toContain(
        'This permanently deletes',
      );
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
      await screen.findByText('Local Resume deleted.');
      expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
      expect(mockListDeletedResumesResult).not.toHaveBeenCalled();

      expect(mockDeleteGuestResume).toHaveBeenCalledWith('local-resume-1');
      expect(mockDeleteGuestResumeFile).toHaveBeenCalledWith('local-resume-1');
      expect(mockDeleteGuestResume.mock.invocationCallOrder[0]).toBeLessThan(
        mockDeleteGuestResumeFile.mock.invocationCallOrder[0]!,
      );
    });

    it('keeps the guest resume when its record cannot be deleted', async () => {
      mockDeleteGuestResume.mockReturnValue(false);
      renderResumes('/resumes?view=editor&resume=local-resume-1');
      await screen.findByText('Editing Local Resume');

      fireEvent.click(within(openSwitcher()).getByRole('button', { name: 'Delete Local Resume' }));
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

      expect(await screen.findByText('Could not delete — please try again.')).toBeTruthy();
      expect(mockDeleteGuestResume).toHaveBeenCalledWith('local-resume-1');
      expect(mockDeleteGuestResumeFile).not.toHaveBeenCalled();
      expect(screen.getByRole('dialog', { name: 'Delete résumé?' })).toBeTruthy();
    });

    it('picks up a guest import completed after the initial library read', async () => {
      mockListGuestResumeSummaries.mockReturnValueOnce([]).mockReturnValue([local]);
      renderResumes('/resumes?view=editor&resume=local-resume-1');
      await screen.findByText('Editing Local Resume');
      expect(await screen.findByRole('button', { name: 'Your résumés (1)' })).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Back to All résumés' }));
      expect(await screen.findByRole('article', { name: 'Local Resume' })).toBeTruthy();
      expect(screen.getByText('1 of 4 used')).toBeTruthy();
    });

    it('keeps anonymous guests on device drafts', async () => {
      mockAuthState.configured = true;
      mockListGuestResumeSummaries.mockReturnValue([]);

      renderResumes();
      await waitFor(() => expect(mockListGuestResumeSummaries).toHaveBeenCalled());
      expect(
        await screen.findByRole('heading', { name: 'Sign in to import a résumé' }),
      ).toBeTruthy();
      expect(screen.getByText('Saved on this device')).toBeTruthy();
    });

    it('keeps anonymous guests on local storage even when free includes resumes', async () => {
      mockAuthState.configured = true;
      mockCanFeature.mockReturnValue(true);

      renderResumes();

      expect(await screen.findByRole('article', { name: 'Local Resume' })).toBeTruthy();
      expect(mockListGuestResumeSummaries).toHaveBeenCalled();
      expect(mockListResumesResult).not.toHaveBeenCalled();
    });

    it('never bounces between hub and editor when a listed draft cannot be opened', async () => {
      mockGetGuestResumeAsApi.mockReturnValue(null);
      renderResumes('/resumes?view=editor&resume=local-resume-1');

      expect(
        await screen.findByText(
          'Could not open this résumé — it may no longer exist on this device.',
        ),
      ).toBeTruthy();
      expect(await screen.findByRole('heading', { level: 1, name: 'Résumé Studio' })).toBeTruthy();
      expect(screen.getByTestId('search').textContent).toBe('');
      expect(mockGetGuestResumeAsApi).toHaveBeenCalledWith('local-resume-1');
    });
  });

  it('opens the directory when q is present', async () => {
    renderResumes('/resumes?q=java');

    const directory = await screen.findByTestId('directory-page');
    expect(directory.textContent).toContain('Directory:java');
    expect(screen.getAllByRole('heading', { name: 'Public résumés' }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('heading', { level: 1, name: 'Résumé Studio' })).toBeNull();
  });

  it('Browse public résumés sets view=directory in the URL', async () => {
    mockAuthState.configured = true;
    renderResumes();
    await screen.findByRole('heading', { level: 1, name: 'Résumé Studio' });

    fireEvent.click(screen.getByRole('button', { name: 'Browse public résumés' }));

    const directory = await screen.findByTestId('directory-page');
    expect(directory.textContent).toContain('Directory:');
    expect(screen.getAllByRole('heading', { name: 'Public résumés' }).length).toBeGreaterThan(0);
    expect(screen.getByTestId('search').textContent).toBe('?view=directory');
  });

  it('hydrates the editor from the URL', async () => {
    renderResumes('/resumes?view=editor&resume=resume-2');

    expect(await screen.findByText('Editing Resume 2')).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 1, name: 'Résumé Studio' })).toBeNull();
  });

  it('shows a full-page loader while a deep-linked resume resolves', async () => {
    let settle!: (value: { ok: true; data: ReturnType<typeof sampleResume> }) => void;
    const pending = new Promise<{ ok: true; data: ReturnType<typeof sampleResume> }>((resolve) => {
      settle = resolve;
    });
    mockGetResumeResult.mockImplementation((id: string) =>
      id === 'resume-1' ? pending : Promise.resolve({ ok: true, data: sampleResume(id) }),
    );

    renderResumes('/resumes?view=editor&resume=resume-1');

    expect(await screen.findByText('Opening résumé…')).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 1, name: 'Résumé Studio' })).toBeNull();

    await act(async () => settle({ ok: true, data: sampleResume() }));
    expect(await screen.findByText('Editing Resume 1')).toBeTruthy();
  });

  it('opens a card’s Tailor in the studio, not a page of its own', async () => {
    renderResumes();
    await screen.findByRole('article', { name: 'Resume 2' });

    fireEvent.click(within(cardFor('Resume 2')).getByRole('button', { name: 'Tailor' }));

    expect(await screen.findByText('Editing Resume 2')).toBeTruthy();
    expect(screen.getByText('Opened on tailor')).toBeTruthy();
    expect(screen.getByTestId('search').textContent).toBe('?view=editor&resume=resume-2');
  });

  it('tailors from the directory and returns to it', async () => {
    mockAuthState.configured = true;
    renderResumes('/resumes?view=directory&q=java');

    await screen.findByTestId('directory-page');
    fireEvent.click(screen.getByRole('button', { name: 'Customize from directory' }));

    expect(await screen.findByText('Opened on tailor')).toBeTruthy();
    expect(screen.getByTestId('search').textContent).toBe('?view=editor&resume=dir-resume-1');

    fireEvent.click(screen.getByRole('button', { name: 'Back to Public résumés' }));

    expect(await screen.findByTestId('directory-page')).toBeTruthy();
    expect(screen.getByTestId('search').textContent).toBe('?view=directory&q=java');
  });

  it('returns to the 4-slot Hub when a deep-linked résumé cannot be loaded', async () => {
    mockGetResumeResult.mockImplementation(async (id: string) =>
      id === 'missing'
        ? { ok: false, error: 'Could not open this résumé — please try again.' }
        : { ok: true, data: sampleResume(id, `Resume ${id.replace('resume-', '')}`) },
    );

    renderResumes('/resumes?view=editor&resume=missing');

    expect(await screen.findByText('Could not open this résumé — please try again.')).toBeTruthy();
    expect(await screen.findByRole('heading', { level: 1, name: 'Résumé Studio' })).toBeTruthy();
    expect(screen.getByTestId('search').textContent).toBe('');
  });

  it('keeps the open résumé while another loads, and can cancel the switch', async () => {
    let settle: (value: { ok: true; data: ReturnType<typeof sampleResume> }) => void = () => {};
    renderResumes('/resumes?view=editor&resume=resume-1');
    await screen.findByText('Editing Resume 1');
    mockGetResumeResult.mockReturnValue(
      new Promise((resolve) => {
        settle = resolve;
      }),
    );

    openSwitcher();
    fireEvent.click(within(cardFor('Resume 2')).getByRole('button', { name: 'Open' }));
    expect(await screen.findByText('Opening “Resume 2”…')).toBeTruthy();
    expect(screen.getByText('Editing Resume 1')).toBeTruthy();
    expect(screen.getByText('Editing Resume 1').closest('[inert]')).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await act(async () => {
      settle({ ok: true, data: sampleResume('resume-2', 'Resume 2') });
    });

    expect(screen.getByText('Editing Resume 1')).toBeTruthy();
    expect(screen.getByText('Editing Resume 1').closest('[inert]')).toBeNull();
    expect(screen.queryByText('Opening “Resume 2”…')).toBeNull();
    expect(screen.getByTestId('search').textContent).toBe('?view=editor&resume=resume-1');
  });

  it('hands the page to the next résumé once it loads, editable again', async () => {
    let settle: (value: { ok: true; data: ReturnType<typeof sampleResume> }) => void = () => {};
    renderResumes('/resumes?view=editor&resume=resume-1');
    await screen.findByText('Editing Resume 1');
    mockGetResumeResult.mockReturnValue(
      new Promise((resolve) => {
        settle = resolve;
      }),
    );

    openSwitcher();
    fireEvent.click(within(cardFor('Resume 2')).getByRole('button', { name: 'Open' }));
    await screen.findByText('Opening “Resume 2”…');
    await act(async () => {
      settle({ ok: true, data: sampleResume('resume-2', 'Resume 2') });
    });

    expect(await screen.findByText('Editing Resume 2')).toBeTruthy();
    expect(screen.getByText('Editing Resume 2').closest('[inert]')).toBeNull();
  });

  it('refreshes switcher parse status after editor onSaved', async () => {
    mockListResumesResult.mockResolvedValue({
      ok: true,
      data: [
        {
          id: 'resume-1',
          title: 'Resume 1',
          originalFilename: 'resume-1.pdf',
          isPublic: false,
          parseStatus: 'needs_review',
          parseError: 'The source is safe, but the Python parser could not finish.',
          updatedAt: '2026-07-21T00:00:00.000Z',
        },
      ],
    });
    mockGetResumeResult.mockResolvedValue({
      ok: true,
      data: {
        ...sampleResume(),
        parseStatus: 'needs_review',
        parseError: 'The source is safe, but the Python parser could not finish.',
      },
    });

    renderResumes('/resumes?view=editor&resume=resume-1');
    await screen.findByText('Editing Resume 1');
    openSwitcher();
    expect(within(cardFor('Resume 1')).getByText('Needs review')).toBeTruthy();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });

    fireEvent.click(screen.getByRole('button', { name: 'Simulate reprocess save' }));
    openSwitcher();

    expect(within(cardFor('Resume 1')).getByText('Ready')).toBeTruthy();
    expect(within(cardFor('Resume 1')).queryByText('Needs review')).toBeNull();
  });

  it('offers a direct blank start and only shows collection controls when useful', async () => {
    mockListResumesResult.mockResolvedValue({ ok: true, data: [] });
    mockCreateResumeFromMapping.mockResolvedValue({
      ok: true,
      resume: sampleResume('resume-blank', 'Untitled résumé'),
    });
    renderResumes();
    fireEvent.click(await screen.findByRole('button', { name: 'Start blank' }));
    expect(await screen.findByText('Editing Untitled résumé')).toBeTruthy();
    expect(mockCreateResumeFromMapping).toHaveBeenCalledOnce();
  });

  it('keeps saved drafts primary and lets a single-draft library preview other roles', async () => {
    mockListResumesResult.mockResolvedValue({ ok: true, data: SUMMARIES(1) });
    renderResumes();
    await screen.findByRole('article', { name: 'Resume 1' });
    expect(screen.queryByRole('searchbox', { name: 'Filter résumés' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sort résumés' })).toBeNull();
    expect(screen.getByRole('button', { name: 'New résumé' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Preview LLM Engineer' }));
    expect(await screen.findByRole('dialog', { name: 'LLM Engineer' })).toBeTruthy();
    expect(mockCreateResumeFromMapping).not.toHaveBeenCalled();
  });

  it('starts a blank résumé from the New résumé menu', async () => {
    mockCreateResumeFromMapping.mockResolvedValue({
      ok: true,
      resume: sampleResume('resume-blank', 'Untitled résumé'),
    });
    renderResumes();
    fireEvent.click(await screen.findByRole('button', { name: 'New résumé' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Start blank/ }));

    expect(await screen.findByText('Editing Untitled résumé')).toBeTruthy();
    expect(mockCreateResumeFromMapping).toHaveBeenCalledWith({
      title: 'Untitled résumé',
      mapping: expect.objectContaining({ summary: '', experience: [] }),
    });
  });

  it('opens the paste panel from the New résumé menu', async () => {
    renderResumes();
    fireEvent.click(await screen.findByRole('button', { name: 'New résumé' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Paste profile text/ }));

    expect(await screen.findByText('Paste panel')).toBeTruthy();
  });

  it('asks before Browse public résumés drops unsaved edits', async () => {
    mockAuthState.configured = true;
    const confirm = window.confirm as ReturnType<typeof vi.fn>;
    confirm.mockReturnValue(false);
    renderResumes('/resumes?view=editor&resume=resume-1');
    await screen.findByText('Editing Resume 1');
    fireEvent.click(screen.getByRole('button', { name: 'Mark editor dirty' }));

    fireEvent.click(within(openSwitcher()).getByRole('button', { name: 'Browse public résumés' }));

    expect(confirm).toHaveBeenCalledWith('Discard unsaved changes to this résumé?');
    expect(screen.getByText('Editing Resume 1')).toBeTruthy();
    expect(screen.getByTestId('search').textContent).toBe('?view=editor&resume=resume-1');

    await act(async () => {});
    confirm.mockReturnValue(true);
    fireEvent.click(within(openSwitcher()).getByRole('button', { name: 'Browse public résumés' }));
    expect(await screen.findByTestId('directory-page')).toBeTruthy();
  });

  it('asks before another résumé replaces unsaved edits, and stays put when declined', async () => {
    const confirm = window.confirm as ReturnType<typeof vi.fn>;
    confirm.mockReturnValue(false);
    renderResumes('/resumes?view=editor&resume=resume-1');
    await screen.findByText('Editing Resume 1');
    fireEvent.click(screen.getByRole('button', { name: 'Mark editor dirty' }));

    openSwitcher();
    fireEvent.click(within(cardFor('Resume 2')).getByRole('button', { name: 'Open' }));

    expect(confirm).toHaveBeenCalledWith('Discard unsaved changes to this résumé?');
    expect(screen.getByText('Editing Resume 1')).toBeTruthy();
    expect(screen.getByTestId('search').textContent).toBe('?view=editor&resume=resume-1');
    expect(screen.queryByText(/Opening “Resume 2”/)).toBeNull();
  });

  it('still asks before a switch when edits typed during a save are unsaved', async () => {
    const confirm = window.confirm as ReturnType<typeof vi.fn>;
    confirm.mockReturnValue(false);
    renderResumes('/resumes?view=editor&resume=resume-1');
    await screen.findByText('Editing Resume 1');
    fireEvent.click(screen.getByRole('button', { name: 'Mark editor dirty' }));
    fireEvent.click(screen.getByRole('button', { name: 'Simulate reprocess save' }));

    openSwitcher();
    fireEvent.click(within(cardFor('Resume 2')).getByRole('button', { name: 'Open' }));

    expect(confirm).toHaveBeenCalledWith('Discard unsaved changes to this résumé?');
    expect(screen.getByText('Editing Resume 1')).toBeTruthy();
    expect(screen.getByTestId('search').textContent).toBe('?view=editor&resume=resume-1');
  });

  it('returns to the 4-slot Hub when the bare Résumés nav link is clicked', async () => {
    render(
      <MemoryRouter initialEntries={['/resumes?view=editor&resume=resume-1']}>
        <SearchProbe />
        <Link to="/resumes">Résumés nav</Link>
        <ResumesPage />
      </MemoryRouter>,
    );
    await screen.findByText('Editing Resume 1');

    fireEvent.click(screen.getByRole('link', { name: 'Résumés nav' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Résumé Studio' })).toBeTruthy();
    expect(screen.getByTestId('search').textContent).toBe('');
  });

  it('asks before a blank résumé takes a slot over unsaved edits', async () => {
    const confirm = window.confirm as ReturnType<typeof vi.fn>;
    confirm.mockReturnValue(false);
    renderResumes('/resumes?view=editor&resume=resume-1');
    await screen.findByText('Editing Resume 1');
    fireEvent.click(screen.getByRole('button', { name: 'Mark editor dirty' }));

    fireEvent.click(within(openSwitcher()).getByRole('button', { name: 'Start blank' }));

    expect(confirm).toHaveBeenCalledWith('Discard unsaved changes to this résumé?');
    expect(mockCreateResumeFromMapping).not.toHaveBeenCalled();
    expect(screen.getByText('Editing Resume 1')).toBeTruthy();
  });

  it('opens Prepare in place when Practice is picked on the open résumé', async () => {
    renderResumes('/resumes?view=editor&resume=resume-1');
    await screen.findByText('Editing Resume 1');

    openSwitcher();
    fireEvent.click(screen.getByRole('button', { name: 'Practice with LinearBits: Resume 1' }));

    expect(await screen.findByText('Asked for prepare')).toBeTruthy();
    expect(screen.getByText('Editing Resume 1')).toBeTruthy();
    expect(screen.getByTestId('search').textContent).toBe('?view=editor&resume=resume-1');
  });

  it('asks the open studio for Tailor when its own card’s Tailor is picked', async () => {
    renderResumes('/resumes?view=editor&resume=resume-1');
    await screen.findByText('Editing Resume 1');

    openSwitcher();
    fireEvent.click(within(cardFor('Resume 1')).getByRole('button', { name: 'Tailor' }));

    expect(await screen.findByText('Asked for tailor')).toBeTruthy();
    expect(screen.getByTestId('search').textContent).toBe('?view=editor&resume=resume-1');
  });

  it('opens a card straight on Prepare with LinearBits', async () => {
    renderResumes('/resumes?view=editor&resume=resume-1');
    await screen.findByText('Editing Resume 1');

    openSwitcher();
    fireEvent.click(screen.getByRole('button', { name: 'Practice with LinearBits: Resume 2' }));

    expect(await screen.findByText('Opened on prepare')).toBeTruthy();
    expect(screen.getByText('Editing Resume 2')).toBeTruthy();
    expect(screen.getByTestId('search').textContent).toBe('?view=editor&resume=resume-2');
  });

  describe('studio history', () => {
    function renderWithHistory() {
      return render(
        <MemoryRouter initialEntries={['/resumes?view=editor&resume=resume-1']}>
          <SearchProbe />
          <HistoryBack />
          <ResumesPage />
        </MemoryRouter>,
      );
    }

    it('pushes résumé changes so browser Back returns to the previous one', async () => {
      renderWithHistory();
      await screen.findByText('Editing Resume 1');
      openSwitcher();
      fireEvent.click(within(cardFor('Resume 2')).getByRole('button', { name: 'Open' }));
      expect(await screen.findByText('Editing Resume 2')).toBeTruthy();

      fireEvent.click(screen.getByRole('button', { name: 'History back' }));

      expect(await screen.findByText('Editing Resume 1')).toBeTruthy();
      expect(screen.getByTestId('search').textContent).toBe('?view=editor&resume=resume-1');
    });

    it('keeps unsaved edits when browser Back is declined', async () => {
      const confirm = window.confirm as ReturnType<typeof vi.fn>;
      confirm.mockReturnValue(false);
      renderWithHistory();
      await screen.findByText('Editing Resume 1');
      openSwitcher();
      fireEvent.click(within(cardFor('Resume 2')).getByRole('button', { name: 'Open' }));
      await screen.findByText('Editing Resume 2');
      fireEvent.click(screen.getByRole('button', { name: 'Mark editor dirty' }));

      fireEvent.click(screen.getByRole('button', { name: 'History back' }));

      await waitFor(() =>
        expect(confirm).toHaveBeenCalledWith('Discard unsaved changes to this résumé?'),
      );
      await waitFor(() =>
        expect(screen.getByTestId('search').textContent).toBe('?view=editor&resume=resume-2'),
      );
      expect(screen.getByText('Editing Resume 2')).toBeTruthy();
    });
  });
});
