/**
 * @vitest-environment happy-dom
 *
 * The uploaded file shown as itself, and a finished reading of it reviewed
 * before it replaces anything.
 */
import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/shell/ToastProvider';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { ResumeEditor, type ResumeEditorTab } from './ResumeEditor';
import type { Resume, ResumeMapping, ResumeParseProposal } from './data/resumesApi';

const mockGetResumeResult = vi.hoisted(() => vi.fn());
const mockUpdateResume = vi.hoisted(() => vi.fn());
const mockAccept = vi.hoisted(() => vi.fn());
const mockDismiss = vi.hoisted(() => vi.fn());
const mockFetchSource = vi.hoisted(() => vi.fn());
const mockDownloadSource = vi.hoisted(() => vi.fn());
const mockSourceLayout = vi.hoisted(() => vi.fn());
const mockGetDocument = vi.hoisted(() => vi.fn());
const mockProcessResume = vi.hoisted(() => vi.fn());

vi.mock('@jobs/hooks/useJobsNavigation', () => ({
  useJobsNavigation: () => ({ openSettings: vi.fn(), openStorageSettings: vi.fn() }),
}));
vi.mock('@/hooks/useEntitlements', () => ({
  useEntitlements: () => ({ can: () => false }),
}));
vi.mock('./useAiResumeAccess', () => ({
  useAiResumeAccess: () => ({
    state: 'upgrade',
    allowed: false,
    message: '',
    startUpgrade: vi.fn(),
    canUpgrade: false,
  }),
}));
vi.mock('@jobs/store/guestPersistence', () => ({ isGuestResumeId: () => false }));
vi.mock('./intel/intelApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./intel/intelApi')>()),
  batchResumeIntel: async () => null,
}));
vi.mock('./prepare/PrepareWithLinearBits', () => ({
  PrepareWithLinearBitsPanel: () => <p>Prepare</p>,
}));
// pdf.js itself needs a real canvas and worker; the studio only needs its API shape.
vi.mock('./source/pdfjsLoader', () => ({
  loadPdfJs: () => Promise.resolve({ getDocument: mockGetDocument }),
}));
vi.mock('./data/resumesApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./data/resumesApi')>()),
  getResumeResult: mockGetResumeResult,
  updateResume: mockUpdateResume,
  saveResumeEdits: async (id: string, patch: unknown) => {
    const saved = await mockUpdateResume(id, patch);
    return saved ? { ok: true, resume: saved } : { ok: false, conflict: false };
  },
  acceptParseProposal: mockAccept,
  dismissParseProposal: mockDismiss,
  fetchResumeSource: mockFetchSource,
  downloadResumeSource: mockDownloadSource,
  getResumeSourceLayout: mockSourceLayout,
  processResume: mockProcessResume,
  listResumeVariantsResult: vi.fn().mockResolvedValue({ ok: true, data: [] }),
  getResumeAiRoute: vi.fn().mockResolvedValue({
    ok: true,
    data: { available: false, source: 'none', provider: '', model: '', staff: false },
  }),
  getResumeVectorStatus: vi.fn().mockResolvedValue({ ok: false, error: 'offline' }),
  listResumeSnapshots: vi.fn().mockResolvedValue({ ok: true, data: [] }),
  createResumeSnapshot: vi.fn().mockResolvedValue({ ok: false, error: 'offline' }),
  inferResumeMeanings: vi.fn().mockResolvedValue({ ok: false, error: 'offline' }),
}));

const currentMapping: ResumeMapping = {
  contact: { name: 'Ada Lovelace', email: 'ada@example.com', phone: '', location: '', links: [] },
  summary: 'Current summary',
  skills: [{ name: 'Go', category: '', tags: [], weight: 1 }],
  experience: [
    {
      company: 'Analytical Engines',
      role: 'Engineer',
      start: '2020',
      end: 'Present',
      bullets: [{ text: 'Built the engine', tags: [] }],
    },
  ],
  projects: [],
  education: [],
  certifications: [],
  templateId: 'modern',
};

const readingMapping: ResumeMapping = {
  ...currentMapping,
  summary: 'Summary from the file',
  skills: [
    { name: 'Go', category: '', tags: [], weight: 1 },
    { name: 'Rust', category: '', tags: [], weight: 1 },
  ],
  experience: [
    {
      company: 'Analytical Engines',
      role: 'Engineer',
      start: '2020',
      end: 'Present',
      bullets: [
        { text: 'Built the engine', tags: [] },
        { text: 'Invented a language', tags: [] },
        { text: 'Mentored engineers', tags: [] },
      ],
    },
  ],
};

function proposal(ungrounded: { path: string; text: string }[]): ResumeParseProposal {
  return {
    mapping: readingMapping,
    parseMode: 'ai',
    basedOnVersion: 7,
    createdAt: '2026-11-17T10:00:00Z',
    diagnostics: {
      parserId: 'p',
      engine: 'byok-ai',
      producedAt: '2026-11-17T10:00:00Z',
      diagnostics: {
        confidence: 0.8,
        recognizedSections: [],
        missingFields: [],
        warnings: [],
        metrics: {},
        ungrounded,
      },
    },
  };
}

const base: Resume = {
  id: 'resume-1',
  ownerProfileId: 'me',
  title: 'Ada CV',
  originalFilename: 'ada.pdf',
  contentType: 'application/pdf',
  mapping: currentMapping,
  isPublic: false,
  parseStatus: 'ready',
  mappingVersion: 7,
  createdAt: '2026-11-01T00:00:00Z',
  updatedAt: '2026-11-01T00:00:00Z',
};

function Studio({
  initial,
  onSaved,
  readOnly = false,
  initialTab,
}: {
  initial: Resume;
  onSaved?: (r: Resume) => void;
  readOnly?: boolean;
  initialTab?: ResumeEditorTab;
}) {
  const [resume, setResume] = useState(initial);
  const [runtime] = useState(() => createTestRuntime());
  return (
    <RuntimeProvider runtime={runtime}>
      <ToastProvider>
        <div className="jobs-app">
          <ResumeEditor
            resume={resume}
            readOnly={readOnly}
            owned
            {...(initialTab ? { initialTab } : {})}
            onSaved={(next) => {
              onSaved?.(next);
              setResume(next);
            }}
          />
        </div>
      </ToastProvider>
    </RuntimeProvider>
  );
}

/** The status bar's save state ("saved", "dirty", …); the bar announces it once. */
function saveState(container: HTMLElement): string | null {
  return container.querySelector('[data-save]')?.getAttribute('data-save') ?? null;
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true, writable: true });
  mockFetchSource.mockResolvedValue({
    ok: true,
    data: new Blob(['%PDF-1.7'], { type: 'application/pdf' }),
  });
  mockSourceLayout.mockResolvedValue({ ok: false, error: 'not found' });
  mockDownloadSource.mockResolvedValue({ ok: true });
});

describe('a reading waiting for review', () => {
  it('shows a banner with what was read, and none while the file is still being read', () => {
    const waiting = { ...base, parseProposal: proposal([{ path: 'skills.1', text: 'Rust' }]) };
    const { unmount } = render(<Studio initial={waiting} />);
    const banner = screen.getByRole('region', { name: 'New reading of your file' });
    expect(banner.textContent).toContain(
      'We finished reading your file — 1 role, 3 bullets, 2 skills; 1 line not found word-for-word in your file.',
    );
    unmount();
    render(<Studio initial={{ ...waiting, parseStatus: 'processing' }} />);
    expect(screen.queryByRole('region', { name: 'New reading of your file' })).toBeNull();
  });

  it('shows the review reason of a basic draft', () => {
    render(
      <Studio
        initial={{
          ...base,
          parseProposal: {
            ...proposal([]),
            parseMode: 'basic',
            reviewReason: 'No reader was available, so this is a basic draft.',
          },
        }}
      />,
    );
    expect(screen.getByRole('region', { name: 'New reading of your file' }).textContent).toContain(
      'No reader was available, so this is a basic draft.',
    );
  });

  it('uses the reading without the flagged lines removed, and adopts the answer without an autosave', async () => {
    const accepted: Resume = {
      ...base,
      mapping: {
        ...readingMapping,
        experience: [{ ...readingMapping.experience[0]!, bullets: [] }],
      },
      mappingVersion: 8,
      updatedAt: '2026-11-17T11:00:00Z',
      parseProposal: null,
    };
    mockAccept.mockResolvedValue({ ok: true, data: accepted });
    const { container } = render(
      <Studio
        initial={{
          ...base,
          parseProposal: proposal([
            { path: 'experience.0.bullets.0', text: 'Built the engine' },
            { path: 'experience.0.bullets.2', text: 'Mentored engineers' },
          ]),
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    const dialog = await screen.findByRole('dialog', { name: 'Review the new reading' });
    expect(within(dialog).getAllByText('Not in your file')).toHaveLength(2);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove all flagged' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use this reading' }));

    await waitFor(() => expect(mockAccept).toHaveBeenCalledTimes(1));
    const [id, sent, version, reviewed] = mockAccept.mock.calls[0]!;
    expect(id).toBe('resume-1');
    expect(version).toBe(7);
    expect(reviewed).toBe('2026-11-17T10:00:00Z');
    expect((sent as ResumeMapping).experience[0]!.bullets).toEqual([
      { text: 'Invented a language', tags: [] },
    ]);
    expect((sent as ResumeMapping).summary).toBe('Summary from the file');

    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'New reading of your file' })).toBeNull(),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(saveState(container)).not.toBeNull();
    expect(saveState(container)).not.toBe('dirty');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1700));
    });
    expect(mockUpdateResume).not.toHaveBeenCalled();
  });

  it('removes one flagged line by its toggle and keeps the others', async () => {
    mockAccept.mockResolvedValue({ ok: true, data: { ...base, parseProposal: null } });
    render(
      <Studio
        initial={{
          ...base,
          parseProposal: proposal([
            { path: 'skills.1', text: 'Rust' },
            { path: 'experience.0.bullets.1', text: 'Invented a language' },
          ]),
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    const dialog = await screen.findByRole('dialog', { name: 'Review the new reading' });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /Remove Skill: Rust/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use this reading' }));
    await waitFor(() => expect(mockAccept).toHaveBeenCalled());
    const sent = mockAccept.mock.calls[0]![1] as ResumeMapping;
    expect(sent.skills.map((skill) => skill.name)).toEqual(['Go']);
    expect(sent.experience[0]!.bullets).toHaveLength(3);
  });

  it('saves pending edits first and sends the version that save produced', async () => {
    mockUpdateResume.mockImplementation(async (_id: string, patch: { mapping: ResumeMapping }) => ({
      ...base,
      mapping: patch.mapping,
      mappingVersion: 9,
      updatedAt: '2026-11-17T10:30:00Z',
      parseProposal: proposal([]),
    }));
    mockAccept.mockResolvedValue({ ok: true, data: { ...base, mappingVersion: 10 } });
    render(<Studio initial={{ ...base, parseProposal: proposal([]) }} />);

    fireEvent.click(screen.getByRole('tab', { name: /^Edit/ }));
    fireEvent.change(screen.getByDisplayValue('Current summary'), {
      target: { value: 'Edited summary' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    const dialog = await screen.findByRole('dialog', { name: 'Review the new reading' });
    expect(within(dialog).getByText(/Your unsaved edits are saved first/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use this reading' }));

    await waitFor(() => expect(mockAccept).toHaveBeenCalled());
    expect(mockUpdateResume).toHaveBeenCalledTimes(1);
    expect(mockAccept.mock.calls[0]![2]).toBe(9);
  });

  it('keeps the current version on dismiss', async () => {
    mockDismiss.mockResolvedValue({ ok: true, data: { ...base, parseProposal: null } });
    render(<Studio initial={{ ...base, parseProposal: proposal([]) }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    const dialog = await screen.findByRole('dialog', { name: 'Review the new reading' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep my current version' }));
    await waitFor(() =>
      expect(mockDismiss).toHaveBeenCalledWith('resume-1', '2026-11-17T10:00:00Z'),
    );
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'New reading of your file' })).toBeNull(),
    );
    expect(mockAccept).not.toHaveBeenCalled();
    expect(await screen.findByText('Kept your current version.')).toBeTruthy();
  });

  it('asks for a fresh review when the résumé changed underneath (409)', async () => {
    mockAccept.mockResolvedValue({ ok: false, error: 'stale', status: 409 });
    mockGetResumeResult.mockResolvedValue({
      ok: true,
      data: { ...base, mappingVersion: 8, parseProposal: proposal([]) },
    });
    render(<Studio initial={{ ...base, parseProposal: proposal([]) }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    const dialog = await screen.findByRole('dialog', { name: 'Review the new reading' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use this reading' }));
    expect(await screen.findByText('Your résumé changed — reload and review again.')).toBeTruthy();
    await waitFor(() => expect(mockGetResumeResult).toHaveBeenCalledWith('resume-1'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('asks for a fresh review when another reading replaced the one dismissed (409)', async () => {
    mockDismiss.mockResolvedValue({ ok: false, error: 'another reading', status: 409 });
    mockGetResumeResult.mockResolvedValue({
      ok: true,
      data: { ...base, parseProposal: { ...proposal([]), createdAt: '2026-11-17T12:00:00Z' } },
    });
    render(<Studio initial={{ ...base, parseProposal: proposal([]) }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    const dialog = await screen.findByRole('dialog', { name: 'Review the new reading' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep my current version' }));
    expect(await screen.findByText('Your résumé changed — reload and review again.')).toBeTruthy();
    await waitFor(() => expect(mockGetResumeResult).toHaveBeenCalledWith('resume-1'));
    expect(screen.getByRole('region', { name: 'New reading of your file' })).toBeTruthy();
  });

  it('points the draft status at the reading instead of a re-parse, and confirms a re-parse', async () => {
    const confirm = vi.fn(() => false);
    Object.defineProperty(window, 'confirm', { value: confirm, configurable: true });
    mockProcessResume.mockResolvedValue({ ok: false, error: 'offline' });
    try {
      render(<Studio initial={{ ...base, parseMode: 'basic', parseProposal: proposal([]) }} />);
      fireEvent.click(screen.getByRole('button', { name: 'Draft status: Reading ready' }));
      expect(screen.getByText(/A new reading of your file is waiting/)).toBeTruthy();
      expect(screen.queryByText(/stronger read/)).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: 'Re-parse' }));
      expect(confirm).toHaveBeenCalledWith(
        'A new reading is waiting for review — read the file again anyway?',
      );
      expect(mockProcessResume).not.toHaveBeenCalled();

      confirm.mockReturnValue(true);
      fireEvent.click(screen.getByRole('button', { name: 'Re-parse' }));
      await waitFor(() => expect(mockProcessResume).toHaveBeenCalledTimes(1));
    } finally {
      Reflect.deleteProperty(window, 'confirm');
    }
  });

  it('keeps polling after a save during a reading, and shows the reading when it lands', async () => {
    vi.useFakeTimers();
    try {
      const reading: Resume = { ...base, parseStatus: 'processing' };
      const typed = { ...currentMapping, summary: 'Typed while it read' };
      mockUpdateResume.mockImplementation(
        async (_id: string, patch: { title: string; mapping: ResumeMapping }) => ({
          ...reading,
          title: patch.title,
          mapping: patch.mapping,
          mappingVersion: 8,
          updatedAt: '2026-11-17T10:05:00Z',
        }),
      );
      mockGetResumeResult
        .mockResolvedValueOnce({
          ok: true,
          data: { ...reading, mapping: typed, mappingVersion: 8 },
        })
        .mockResolvedValue({
          ok: true,
          data: { ...base, mapping: typed, mappingVersion: 8, parseProposal: proposal([]) },
        });
      render(<Studio initial={reading} />);
      fireEvent.click(screen.getByRole('tab', { name: /^Edit/ }));
      fireEvent.change(screen.getByDisplayValue('Current summary'), {
        target: { value: 'Typed while it read' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(mockUpdateResume).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('region', { name: 'New reading of your file' })).toBeNull();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_500);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_500);
      });
      expect(mockGetResumeResult).toHaveBeenCalledTimes(2);
      expect(screen.getByRole('region', { name: 'New reading of your file' })).toBeTruthy();
      expect(screen.getByDisplayValue('Typed while it read')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the uploaded file as the page', () => {
  const uploaded: Resume = { ...base, fileSizeBytes: 48_000, fileSha256: 'abc' };
  const createObjectURL = vi.fn(() => 'blob:resume-file');
  const revokeObjectURL = vi.fn();

  beforeEach(() => {
    // happy-dom would fetch the blob: URL into the frame (it still logs that it skipped it).
    const happy = (
      window as unknown as { happyDOM?: { settings: { disableIframePageLoading: boolean } } }
    ).happyDOM;
    if (happy) happy.settings.disableIframePageLoading = true;
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true });
  });
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'pdfViewerEnabled');
  });

  const fakePdf = (numPages: number) => ({
    numPages,
    getPage: (pageNumber: number) =>
      Promise.resolve({
        getViewport: ({ scale }: { scale: number }) => ({
          width: 612 * scale,
          height: 792 * scale,
        }),
        render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }),
        getTextContent: () =>
          Promise.resolve({
            items: [
              { str: `Ada Lovelace ${pageNumber}`, hasEOL: true },
              { type: 'beginMarkedContent' },
              { str: 'Engineer', hasEOL: false },
            ],
          }),
      }),
  });
  const opens = (doc: unknown) =>
    mockGetDocument.mockImplementation(() => ({ promise: Promise.resolve(doc), destroy: vi.fn() }));
  const fails = (name: string) => {
    const error = new Error('cannot open');
    error.name = name;
    mockGetDocument.mockImplementation(() => ({
      promise: Promise.reject(error),
      destroy: vi.fn(),
    }));
  };

  it('opens on the file itself, drawn page by page', async () => {
    opens(fakePdf(2));
    const { unmount } = render(<Studio initial={uploaded} />);
    const group = screen.getByRole('group', { name: 'Page view' });
    expect(
      within(group).getByRole('button', { name: 'Your file' }).getAttribute('aria-pressed'),
    ).toBe('true');
    expect(await screen.findByRole('img', { name: 'Page 1 of 2 of ada.pdf' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Page 2 of 2 of ada.pdf' })).toBeTruthy();
    expect(mockFetchSource).toHaveBeenCalledWith('resume-1', expect.any(AbortSignal));
    expect(mockGetDocument).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.any(Uint8Array) }),
    );
    expect(screen.getByRole('link', { name: 'Open in a new tab' }).getAttribute('href')).toBe(
      'blob:resume-file',
    );
    expect(screen.queryByTitle('Your file: ada.pdf')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Résumé page' })).toBeNull();
    unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:resume-file');
  });

  it('falls back to the browser’s PDF viewer when pdf.js cannot open the file', async () => {
    fails('InvalidPDFException');
    const container = document.createElement('div');
    render(<Studio initial={uploaded} />, { container });
    const frame = await within(container).findByTitle('Your file: ada.pdf');
    expect(frame.getAttribute('src')).toBe('blob:resume-file#view=FitH');
  });

  it('says so for a password-protected PDF', async () => {
    fails('PasswordException');
    render(<Studio initial={uploaded} />);
    expect(await screen.findByText(/password-protected/)).toBeTruthy();
    expect(screen.queryByTitle('Your file: ada.pdf')).toBeNull();
  });

  it('remembers the editable version per résumé', async () => {
    const { unmount } = render(<Studio initial={uploaded} />);
    fireEvent.click(screen.getByRole('button', { name: 'Editable version' }));
    expect(screen.getByRole('region', { name: 'Résumé page' })).toBeTruthy();
    expect(localStorage.getItem('jobs.resume.view.v1.resume-1')).toBe('edit');
    unmount();
    render(<Studio initial={uploaded} />);
    expect(screen.getByRole('region', { name: 'Résumé page' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Editable version' }).getAttribute('aria-pressed'),
    ).toBe('true');
  });

  it('moves to the editable version for Edit', async () => {
    render(<Studio initial={uploaded} />);
    // The Edit tool brings the editable page (the file view has no toolbar of its own).
    fireEvent.click(screen.getByRole('tab', { name: /^Edit/ }));
    expect(screen.getByRole('region', { name: 'Résumé page' })).toBeTruthy();
    expect(localStorage.getItem('jobs.resume.view.v1.resume-1')).toBe('edit');
  });

  it('offers Open file and Download when neither pdf.js nor the browser can show it', async () => {
    fails('InvalidPDFException');
    Object.defineProperty(navigator, 'pdfViewerEnabled', { value: false, configurable: true });
    render(<Studio initial={uploaded} />);
    const open = await screen.findByRole('link', { name: 'Open file' });
    expect(open.getAttribute('href')).toBe('blob:resume-file');
    expect(screen.queryByTitle('Your file: ada.pdf')).toBeNull();
    fireEvent.click(
      within(screen.getByRole('region', { name: 'Your uploaded file' })).getByRole('button', {
        name: 'Download',
      }),
    );
    await waitFor(() => expect(mockDownloadSource).toHaveBeenCalledWith('resume-1', 'ada.pdf'));
  });

  it('previews a Word file from its measured lines', async () => {
    mockSourceLayout.mockResolvedValue({
      ok: true,
      data: {
        format: 'docx',
        pageCount: 1,
        pages: [
          {
            width: 612,
            height: 792,
            flow: true,
            lines: [
              {
                text: 'Ada Lovelace',
                x: 0,
                y: 0,
                w: 0,
                size: 18,
                font: 'Calibri',
                family: 'sans',
                role: 'name',
                section: 'header',
              },
            ],
          },
        ],
        fonts: [],
        colors: [],
        sections: [],
        style: {},
        templateId: 'original',
        notes: [],
      },
    });
    render(
      <Studio
        initial={{
          ...uploaded,
          id: 'resume-word',
          originalFilename: 'ada.docx',
          contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        }}
      />,
    );
    expect(await screen.findByText(/A preview of your Word file/)).toBeTruthy();
    const file = screen.getByRole('region', { name: 'Your uploaded file' });
    expect(within(file).getByText('Ada Lovelace')).toBeTruthy();
    expect(mockFetchSource).not.toHaveBeenCalled();
  });

  it('gives screen readers each drawn page’s words', async () => {
    opens(fakePdf(2));
    render(<Studio initial={uploaded} />);
    await screen.findByRole('img', { name: 'Page 2 of 2 of ada.pdf' });
    await waitFor(() =>
      expect(document.querySelector('[data-pdf-page-text="2"]')?.textContent).toBe(
        'Ada Lovelace 2\nEngineer',
      ),
    );
    expect(document.querySelector('[data-pdf-page-text="1"]')?.className).toBe('sr-only');
  });

  it('downloads the file once while switching views, and again for a new file', async () => {
    opens(fakePdf(1));
    const cached: Resume = { ...uploaded, fileSha256: 'cache-1' };
    const { unmount } = render(<Studio initial={cached} />);
    await screen.findByRole('img', { name: 'Page 1 of 1 of ada.pdf' });
    fireEvent.click(screen.getByRole('button', { name: 'Editable version' }));
    fireEvent.click(screen.getByRole('button', { name: 'Your file' }));
    await screen.findByRole('img', { name: 'Page 1 of 1 of ada.pdf' });
    expect(mockFetchSource).toHaveBeenCalledTimes(1);
    unmount();

    localStorage.clear();
    render(<Studio initial={{ ...cached, fileSha256: 'cache-2' }} />);
    await screen.findByRole('img', { name: 'Page 1 of 1 of ada.pdf' });
    expect(mockFetchSource).toHaveBeenCalledTimes(2);
  });

  describe('jumps from Your file', () => {
    const scrolled = vi.fn();
    /** The elements scrolled to on the résumé page (the Edit dock scrolls its own fields too). */
    const pageTargets = () =>
      scrolled.mock.calls
        .map(([node]) => node as HTMLElement)
        .filter((node) => node.closest('[aria-label="Résumé page"]'));
    beforeEach(() => {
      opens(fakePdf(1));
      scrolled.mockClear();
      HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
        scrolled(this);
      };
    });
    afterEach(() => {
      Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
    });

    it('switches to the editable page and then scrolls to the field', async () => {
      render(<Studio initial={uploaded} initialTab="review" />);
      const coach = screen.getByRole('region', { name: 'Résumé coach' });
      fireEvent.click(within(coach).getAllByRole('button', { name: /^Go to:/ })[0]!);
      expect(screen.getByRole('region', { name: 'Résumé page' })).toBeTruthy();
      await waitFor(() => expect(pageTargets().length).toBeGreaterThan(0));
    });

    it('lets a read-only owner jump on the rebuilt page', async () => {
      mockSourceLayout.mockResolvedValue({
        ok: true,
        data: {
          format: 'pdf',
          pageCount: 1,
          pages: [
            {
              width: 612,
              height: 792,
              lines: [
                {
                  text: 'Current summary',
                  x: 72,
                  y: 100,
                  w: 200,
                  size: 10,
                  font: 'Calibri',
                  family: 'sans',
                  role: 'body',
                  section: 'summary',
                },
              ],
            },
          ],
          fonts: [],
          colors: [],
          sections: [],
          style: {},
          templateId: 'original',
          notes: [],
        },
      });
      render(
        <Studio initial={{ ...uploaded, fileSha256: 'xray-1' }} readOnly initialTab="source" />,
      );
      expect(screen.getByRole('button', { name: 'Rebuilt version' })).toBeTruthy();
      fireEvent.click(await screen.findByRole('button', { name: /^Current summary — / }));
      expect(screen.getByRole('region', { name: 'Résumé page' })).toBeTruthy();
      expect(
        screen.getByRole('button', { name: 'Rebuilt version' }).getAttribute('aria-pressed'),
      ).toBe('true');
      await waitFor(() =>
        expect(pageTargets().map((node) => node.getAttribute('data-resume-section-id'))).toContain(
          'summary',
        ),
      );
    });
  });

  it('keeps the plain studio for a résumé without an uploaded file', () => {
    render(<Studio initial={base} />);
    expect(screen.queryByRole('group', { name: 'Page view' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Résumé page' })).toBeTruthy();
  });

  it.each(['resume.txt', 'seed.txt', ' SEED.TXT '])(
    'opens the full résumé for %s without offering the stub',
    async (originalFilename) => {
      localStorage.setItem('jobs.resume.view.v1.resume-1', 'file');
      render(
        <Studio
          initial={{ ...base, originalFilename, contentType: 'text/plain', fileSizeBytes: 48 }}
        />,
      );
      expect(screen.queryByRole('group', { name: 'Page view' })).toBeNull();
      expect(screen.getByRole('region', { name: 'Résumé page' })).toBeTruthy();
      expect(mockFetchSource).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: /^Export/ }));
      expect(screen.queryByRole('menuitem', { name: /Original file/ })).toBeNull();
    },
  );

  it('downloads the original file from the Export menu', async () => {
    render(<Studio initial={{ ...base, fileSizeBytes: 48_000 }} />);
    fireEvent.click(screen.getByRole('button', { name: /^Export/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Original file \(as uploaded\)/ }));
    await waitFor(() => expect(mockDownloadSource).toHaveBeenCalledWith('resume-1', 'ada.pdf'));
  });
});
