/**
 * @vitest-environment happy-dom
 */
import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hasUnsavedEdits } from '@jobs/hooks/useUnsavedEdits';
import { ToastProvider } from '@/shell/ToastProvider';
import { ResumeEditor } from './ResumeEditor';
import type { HostedDraftAllowance, Resume } from './data/resumesApi';

const mockCanFeature = vi.hoisted(() => vi.fn());
const mockGetResumeResult = vi.hoisted(() => vi.fn());
const mockProcessResume = vi.hoisted(() => vi.fn());
const mockDownloadResumeExport = vi.hoisted(() => vi.fn());
const mockUpdateResume = vi.hoisted(() => vi.fn());
// A save reports a conflict only when a test says so; otherwise it is the
// plain update.
const mockSaveConflict = vi.hoisted(() => ({ next: false }));
const mockGetResume = vi.hoisted(() => vi.fn());
const mockEditResume = vi.hoisted(() => vi.fn());
const mockCustomizeResume = vi.hoisted(() => vi.fn());
const hostedDraftRoute = vi.hoisted(() => ({ allowance: null as HostedDraftAllowance | null }));
const mockListResumeVariants = vi.hoisted(() => vi.fn().mockResolvedValue([]));
const mockDownloadResumeVariantExport = vi.hoisted(() => vi.fn().mockResolvedValue({ ok: true }));
const mockListResumeSnapshots = vi.hoisted(() => vi.fn().mockResolvedValue({ ok: true, data: [] }));
const mockCreateResumeSnapshot = vi.hoisted(() =>
  vi.fn().mockResolvedValue({ ok: false, error: 'offline' }),
);

vi.mock('@jobs/hooks/useJobsNavigation', () => ({
  useJobsNavigation: () => ({ openSettings: vi.fn(), openStorageSettings: vi.fn() }),
}));

vi.mock('@/hooks/useEntitlements', () => ({
  useEntitlements: () => ({ can: mockCanFeature }),
}));

vi.mock('./useAiResumeAccess', () => ({
  useAiResumeAccess: () => {
    const allowed = Boolean(mockCanFeature('ai_resume'));
    return {
      state: allowed ? 'granted' : 'upgrade',
      allowed,
      message: '',
      startUpgrade: vi.fn(),
      canUpgrade: true,
    };
  },
}));

vi.mock('@jobs/store/guestPersistence', () => ({
  isGuestResumeId: () => false,
}));

vi.mock('./studio/useStudioServices', async (importOriginal) => {
  const original = await importOriginal<typeof import('./studio/useStudioServices')>();
  return {
    ...original,
    useResumeAiRoute: () => {
      const result = original.useResumeAiRoute();
      if (!hostedDraftRoute.allowance) return result;
      return {
        ...result,
        route: {
          available: false,
          source: 'none',
          provider: '',
          model: '',
          staff: false,
          hostedDrafts: hostedDraftRoute.allowance,
        },
      };
    },
  };
});

// The practice bridge reaches into Learn's catalog and stores; its own suite
// covers it, so here it only has to prove the editor mounts it on its tab.
vi.mock('./prepare/PrepareWithLinearBits', () => ({
  PrepareWithLinearBitsPanel: ({ mapping }: { mapping: { contact: { name: string } } }) => (
    <p>Prepare for {mapping.contact.name}</p>
  ),
}));

vi.mock('./data/resumesApi', async (importOriginal) => {
  const original = await importOriginal<typeof import('./data/resumesApi')>();
  return {
    ...original,
    getResumeResult: mockGetResumeResult,
    processResume: mockProcessResume,
    downloadResumeExport: mockDownloadResumeExport,
    listResumeVariantsResult: async (id: string) => ({
      ok: true,
      data: await mockListResumeVariants(id),
    }),
    downloadResumeVariantExport: mockDownloadResumeVariantExport,
    updateResume: mockUpdateResume,
    saveResumeEdits: async (id: string, patch: unknown, expectedVersion?: number) => {
      if (mockSaveConflict.next && expectedVersion !== undefined) {
        mockSaveConflict.next = false;
        return { ok: false, conflict: true };
      }
      const saved = await mockUpdateResume(id, patch, expectedVersion);
      return saved ? { ok: true, resume: saved } : { ok: false, conflict: false };
    },
    getResume: mockGetResume,
    editResume: mockEditResume,
    customizeResume: mockCustomizeResume,
    getResumeAiRoute: vi.fn().mockResolvedValue({
      ok: true,
      data: { available: false, source: 'none', provider: '', model: '', staff: false },
    }),
    getResumeVectorStatus: vi.fn().mockResolvedValue({ ok: false, error: 'offline' }),
    listResumeSnapshots: mockListResumeSnapshots,
    createResumeSnapshot: mockCreateResumeSnapshot,
    updateResumeSnapshotMeta: vi.fn().mockResolvedValue({ ok: false, error: 'offline' }),
    deleteResumeSnapshot: vi.fn().mockResolvedValue(false),
    inferResumeMeanings: vi.fn().mockResolvedValue({ ok: false, error: 'offline' }),
    getResumeSourceLayout: vi.fn().mockResolvedValue({ ok: false, error: 'not found' }),
    downloadResumeSource: vi.fn().mockResolvedValue({ ok: true }),
  };
});

const resume: Resume = {
  id: 'resume-public',
  ownerProfileId: 'another-owner',
  title: 'Public Resume',
  originalFilename: 'public.pdf',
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
  createdAt: '2026-07-21T00:00:00.000Z',
  updatedAt: '2026-07-21T00:00:00.000Z',
};

/** The draft strip folds into the command row's status pill; open its popover. */
function openDraftStatus() {
  fireEvent.click(screen.getByRole('button', { name: /^Draft status:/ }));
}

/** Tailor is a tool on the dock's strip (the command row has no target pill). */
function openTailor() {
  fireEvent.click(screen.getByRole('tab', { name: /^Tailor/ }));
}

/** The save state reads in the status bar. */
function statusSave(container: HTMLElement): HTMLElement {
  return container.querySelector<HTMLElement>('.rstudio-status__save')!;
}

/** The dock panel currently open (Edit, Tailor, Review…). */
function dockPanel() {
  return screen.getByRole('tabpanel');
}

// A wide screen: the Edit panel opens beside the page on its own.
beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { value: 1920, configurable: true, writable: true });
});

describe('ResumeEditor copy recovery', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCanFeature.mockReturnValue(false);
  });

  it('surfaces a rejected copy and restores the action', async () => {
    const onSaveAsCopy = vi.fn().mockRejectedValue(new Error('resume_limit_reached'));
    render(<ResumeEditor resume={resume} readOnly onSaved={vi.fn()} onSaveAsCopy={onSaveAsCopy} />);

    fireEvent.click(screen.getByRole('button', { name: 'Save as my copy' }));

    expect(await screen.findByText('Could not create a copy — please try again.')).toBeTruthy();
    await waitFor(() =>
      expect(
        (screen.getByRole('button', { name: 'Save as my copy' }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
  });
});

describe('ResumeEditor live preview', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCanFeature.mockReturnValue(false);
  });

  it('reflects mapping edits on the page', () => {
    render(<ResumeEditor resume={resume} onSaved={vi.fn()} />);

    const preview = screen.getByRole('region', { name: 'Résumé page' });
    expect(within(preview).getByText('Candidate')).toBeTruthy();

    fireEvent.change(screen.getByDisplayValue('Summary'), {
      target: { value: 'Updated live summary' },
    });

    expect(within(preview).getByText('Updated live summary')).toBeTruthy();
  });

  it('puts the page in the centre with the tools docked beside it', () => {
    render(<ResumeEditor resume={resume} onSaved={vi.fn()} />);
    expect(screen.getByRole('region', { name: 'Résumé page' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /^Edit/ }).getAttribute('aria-selected')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: 'Close panel' }));
    expect(screen.queryByRole('tabpanel')).toBeNull();
    expect(screen.getByRole('region', { name: 'Résumé page' })).toBeTruthy();
  });

  it('opens on the page alone on a laptop-width screen', () => {
    Object.defineProperty(window, 'innerWidth', {
      value: 1280,
      configurable: true,
      writable: true,
    });
    render(<ResumeEditor resume={resume} onSaved={vi.fn()} />);
    expect(screen.queryByRole('tabpanel')).toBeNull();
    expect(screen.getByRole('tab', { name: /^Edit/ }).getAttribute('aria-selected')).toBe('false');
  });

  it('opens phone drafts on editable fields and jumps by section before previewing', async ({
    onTestFinished,
  }) => {
    window.innerWidth = 390;
    const matchMedia = window.matchMedia.bind(window);
    const phone = vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
      const list = matchMedia(query);
      if (query === '(max-width: 1023px)') Object.defineProperty(list, 'matches', { value: true });
      return list;
    });
    onTestFinished(() => phone.mockRestore());
    const { container } = render(<ResumeEditor resume={resume} onSaved={vi.fn()} />);
    const page = container.querySelector('.rstudio-center')!;
    expect(page.hasAttribute('inert')).toBe(true);
    const jump = within(dockPanel()).getByRole('combobox', { name: 'Jump to section' });
    fireEvent.change(jump, { target: { value: 'contact' } });
    await waitFor(() =>
      expect(document.activeElement?.getAttribute('data-rail-section')).toBe('contact'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Preview résumé' }));
    expect(screen.queryByRole('tabpanel')).toBeNull();
    expect(page.hasAttribute('inert')).toBe(false);
    expect(screen.getByRole('button', { name: 'Export' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('switches templates from Design and marks the résumé unsaved', () => {
    const { container } = render(<ResumeEditor resume={resume} onSaved={vi.fn()} />);

    fireEvent.click(screen.getByRole('tab', { name: /^Design/ }));
    fireEvent.click(within(dockPanel()).getByRole('button', { name: 'Modern template' }));

    expect(
      container.querySelector('.resume-template[data-resume-template="modern"]'),
    ).not.toBeNull();
    expect(statusSave(container).getAttribute('data-save')).toBe('dirty');
    expect(statusSave(container).textContent).toMatch(/^Unsaved/);
  });

  it('renders experience/projects when bullets are null from parse', () => {
    const parsedResume: Resume = {
      ...resume,
      mapping: {
        ...resume.mapping,
        experience: [
          {
            company: 'Acme',
            role: 'Engineer',
            start: '2022',
            end: '2024',
            bullets: null as unknown as [],
          },
        ],
        projects: [
          { name: 'Side project', tags: null as unknown as [], bullets: null as unknown as [] },
        ],
      },
    };

    render(<ResumeEditor resume={parsedResume} onSaved={vi.fn()} />);

    expect(screen.getByDisplayValue('Acme')).toBeTruthy();
    expect(screen.getByDisplayValue('Side project')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Add bullet' })[0]!);
    expect(screen.getByPlaceholderText(/^Cut report time/)).toBeTruthy();
  });

  it('adds a bullet from a template, and keeps a written one for next time', async () => {
    const experience = [
      {
        company: 'Acme',
        role: 'Engineer',
        start: '2022',
        end: '2024',
        bullets: [{ text: 'Ran the billing service.', tags: [] }],
      },
    ];
    render(
      <ResumeEditor
        resume={{ ...resume, mapping: { ...resume.mapping, experience } }}
        onSaved={vi.fn()}
      />,
    );
    const section = within(
      document.querySelector<HTMLElement>('[data-resume-section="experience"]')!,
    );
    const bullets = () => section.getAllByRole('textbox', { name: /^Experience bullet/ });

    fireEvent.click(section.getAllByRole('button', { name: 'Add from a template' })[0]!);
    fireEvent.click(await screen.findByRole('button', { name: 'Built it from nothing' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Use template' }));
    const after = bullets().map((box) => (box as HTMLTextAreaElement).value);
    expect(after).toHaveLength(2);
    expect(after[0]).toBe('Ran the billing service.');
    expect(after[1]).toMatch(/^Built \[\[What you built\]\]/);

    fireEvent.click(section.getAllByRole('button', { name: 'Save as template' })[0]!);
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });

  it('labels skill columns and hides trivial lowercase-name tag clones', async () => {
    const skillResume: Resume = {
      ...resume,
      id: 'resume-skills',
      ownerProfileId: 'me',
      mapping: {
        ...resume.mapping,
        skills: [
          { name: 'Go', category: 'parsed', tags: ['go'], weight: 1 },
          { name: 'Machine Learning', category: 'general', tags: ['machinelearning'], weight: 1 },
          { name: 'AWS', category: '', tags: ['aws', 'cloud'], weight: 1 },
        ],
        experience: [
          {
            company: 'Acme',
            role: 'Engineer',
            start: '2022',
            end: '2024',
            bullets: [],
          },
        ],
      },
    };
    mockUpdateResume.mockResolvedValue({ ...skillResume, updatedAt: '2026-07-30T00:00:00.000Z' });
    const onSaved = vi.fn();
    render(<ResumeEditor resume={skillResume} onSaved={onSaved} />);

    expect(screen.getByText('Skill')).toBeTruthy();
    expect(screen.getByText('Match tags')).toBeTruthy();
    expect(screen.getByText('Role')).toBeTruthy();
    expect(screen.getByText('Company')).toBeTruthy();

    const skillInputs = screen.getAllByLabelText('Skill');
    const tagInputs = screen.getAllByLabelText('Match tags');
    expect(skillInputs).toHaveLength(3);
    expect((skillInputs[0] as HTMLInputElement).value).toBe('Go');
    expect((tagInputs[0] as HTMLInputElement).value).toBe('');
    expect((tagInputs[1] as HTMLInputElement).value).toBe('');
    expect((tagInputs[2] as HTMLInputElement).value).toBe('aws, cloud');

    fireEvent.change(tagInputs[0]!, { target: { value: 'golang, backend' } });
    expect((tagInputs[0] as HTMLInputElement).value).toBe('golang, backend');

    fireEvent.change(screen.getByDisplayValue('Summary'), {
      target: { value: 'Touched summary' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Save$/i }));

    await waitFor(() => expect(mockUpdateResume).toHaveBeenCalled());
    const savedMapping = mockUpdateResume.mock.calls[0]![1].mapping;
    expect(savedMapping.skills[0]).toMatchObject({
      name: 'Go',
      tags: ['golang', 'backend'],
    });
    expect(savedMapping.skills[1]).toMatchObject({
      name: 'Machine Learning',
      tags: [],
    });
    expect(savedMapping.skills[2]).toMatchObject({
      name: 'AWS',
      tags: ['aws', 'cloud'],
    });
  });

  it('keeps the comma and space a tag or link is typed with', async () => {
    const skillResume: Resume = {
      ...resume,
      id: 'resume-typed-tags',
      ownerProfileId: 'me',
      mapping: {
        ...resume.mapping,
        skills: [
          { name: 'Go', category: 'parsed', tags: [], weight: 1 },
          { name: 'Rust', category: 'parsed', tags: ['rust'], weight: 1 },
        ],
      },
    };
    mockUpdateResume.mockResolvedValue({ ...skillResume, updatedAt: '2026-07-30T00:00:00.000Z' });
    render(<ResumeEditor resume={skillResume} onSaved={vi.fn()} />);

    const rustTags = screen.getAllByLabelText('Match tags')[1] as HTMLInputElement;
    expect(rustTags.value).toBe('');
    fireEvent.change(screen.getAllByLabelText('Skill')[1]!, { target: { value: 'Rust lang' } });
    expect(rustTags.value).toBe('rust');

    const tags = screen.getAllByLabelText('Match tags')[0] as HTMLInputElement;
    for (const value of [
      'golang',
      'golang,',
      'golang, ',
      'golang, machine ',
      'golang, machine l',
    ]) {
      fireEvent.change(tags, { target: { value } });
      expect(tags.value).toBe(value);
    }
    const links = screen.getByLabelText('Links (comma separated)') as HTMLInputElement;
    fireEvent.change(links, { target: { value: 'https://GitHub.com/Dev,' } });
    expect(links.value).toBe('https://GitHub.com/Dev,');

    fireEvent.click(screen.getByRole('button', { name: /^Save$/i }));
    await waitFor(() => expect(mockUpdateResume).toHaveBeenCalled());
    const savedMapping = mockUpdateResume.mock.calls[0]![1].mapping;
    expect(savedMapping.skills[0].tags).toEqual(['golang', 'machine l']);
    expect(savedMapping.contact.links).toEqual(['https://GitHub.com/Dev']);
  });

  it('resolves parser notes against unsaved edits and focuses the mapped field', () => {
    const parsedResume: Resume = {
      ...resume,
      mapping: {
        ...resume.mapping,
        contact: { ...resume.mapping.contact, phone: '' },
      },
      parseDiagnostics: {
        parserId: 'layout-v1',
        parserName: 'Layout parser',
        engine: 'python',
        producedAt: '2026-07-28T00:00:00Z',
        diagnostics: {
          confidence: 0.82,
          recognizedSections: ['contact'],
          missingFields: ['phone'],
          warnings: [],
          metrics: {},
        },
      },
    };
    render(<ResumeEditor resume={parsedResume} onSaved={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: /A few details need review/ }));
    const phone = screen.getByLabelText('Phone');
    const contactSection = phone.closest('section')!;
    const scrollIntoView = vi.fn();
    Object.defineProperty(contactSection, 'scrollIntoView', {
      value: scrollIntoView,
      configurable: true,
    });

    fireEvent.click(screen.getByRole('button', { name: /Fix.*phone number/i }));
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' });
    expect(document.activeElement).toBe(phone);

    fireEvent.change(phone, { target: { value: '+1 555 0100' } });
    expect(screen.getByText('Original parser notes')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Fix.*phone number/i })).toBeNull();
  });

  it('focuses an empty list section add action from its parser note', () => {
    const parsedResume: Resume = {
      ...resume,
      parseDiagnostics: {
        parserId: 'layout-v1',
        engine: 'python',
        producedAt: '2026-07-28T00:00:00Z',
        diagnostics: {
          confidence: 0.62,
          recognizedSections: ['contact'],
          missingFields: ['experience'],
          warnings: [],
          metrics: {},
        },
      },
    };
    render(<ResumeEditor resume={parsedResume} onSaved={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: /A few details need review/ }));
    const addRole = screen.getByRole('button', { name: 'Add role' });
    const experienceSection = addRole.closest('section')!;
    const scrollIntoView = vi.fn();
    Object.defineProperty(experienceSection, 'scrollIntoView', {
      value: scrollIntoView,
      configurable: true,
    });

    fireEvent.click(screen.getByRole('button', { name: /Fix.*work experience/i }));
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' });
    expect(document.activeElement).toBe(addRole);
  });
});

describe('ResumeEditor processing recovery', () => {
  const failedResume: Resume = {
    ...resume,
    id: 'resume-owned',
    ownerProfileId: 'owner-1',
    isPublic: false,
    parseStatus: 'failed',
    parseError: 'Extraction failed.',
  };
  const processingResume: Resume = { ...failedResume, parseStatus: 'processing', parseError: '' };
  const readyResume: Resume = {
    ...failedResume,
    parseStatus: 'ready',
    parseMode: 'ai',
    parseError: '',
    mapping: { ...failedResume.mapping, summary: 'AI-refreshed summary' },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockCanFeature.mockImplementation((feature: string) => feature === 'ai_resume');
  });

  it('reprocesses an eligible failed resume and refreshes the canonical form', async () => {
    mockProcessResume.mockResolvedValue({ ok: true, resume: readyResume });
    const onSaved = vi.fn();
    render(<ResumeEditor resume={failedResume} onSaved={onSaved} />);

    // A failed read keeps its chip in the command row; Re-parse is in its popover.
    openDraftStatus();
    fireEvent.click(screen.getByRole('button', { name: 'Re-parse' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(readyResume));
    expect(screen.getByDisplayValue('AI-refreshed summary')).toBeTruthy();
  });

  it('lets a ready basic draft reprocess with AI without Python parser selections', async () => {
    const basicResume: Resume = {
      ...failedResume,
      parseStatus: 'ready',
      parseMode: 'basic',
      parseError: '',
    };
    mockProcessResume.mockResolvedValue({ ok: true, resume: readyResume });
    render(<ResumeEditor resume={basicResume} onSaved={vi.fn()} />);
    openDraftStatus();

    expect(screen.queryByRole('button', { name: /Advanced parsing/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Re-parse' }));

    await waitFor(() => expect(mockProcessResume).toHaveBeenCalledWith('resume-owned'));
  });

  it('offers reprocessing for a sparse legacy draft with no parse provenance', async () => {
    const legacyResume: Resume = {
      ...failedResume,
      parseStatus: 'ready',
      parseMode: undefined,
      parseError: '',
    };
    mockProcessResume.mockResolvedValue({ ok: true, resume: readyResume });
    render(<ResumeEditor resume={legacyResume} onSaved={vi.fn()} />);
    openDraftStatus();

    expect(await screen.findByRole('button', { name: 'Re-parse' })).toBeTruthy();
  });

  it('surfaces a reprocess failure and restores the action', async () => {
    mockProcessResume.mockResolvedValue({ ok: false, error: 'AI service unavailable' });
    render(<ResumeEditor resume={failedResume} onSaved={vi.fn()} />);

    openDraftStatus();
    fireEvent.click(screen.getByRole('button', { name: 'Re-parse' }));

    expect(await screen.findByText('AI service unavailable')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Re-parse' }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it('polls processing resumes and applies the completed canonical mapping', async () => {
    vi.useFakeTimers();
    try {
      mockGetResumeResult.mockResolvedValue({ ok: true, data: readyResume });
      const onSaved = vi.fn();
      render(<ResumeEditor resume={processingResume} onSaved={onSaved} />);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_500);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });

      expect(onSaved).toHaveBeenCalledWith(readyResume);
      expect(screen.getByDisplayValue('AI-refreshed summary')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('holds a completed poll result until local edits are reverted', async () => {
    vi.useFakeTimers();
    try {
      mockGetResumeResult.mockResolvedValue({ ok: true, data: readyResume });
      const onSaved = vi.fn();
      render(<ResumeEditor resume={processingResume} onSaved={onSaved} />);
      const summary = screen.getByDisplayValue('Summary');
      fireEvent.change(summary, { target: { value: 'Unsaved local edit' } });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_500);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });

      expect(onSaved).not.toHaveBeenCalled();
      expect(screen.getByDisplayValue('Unsaved local edit')).toBeTruthy();
      openDraftStatus();
      expect(screen.getByText(/your unsaved edits are protected/i)).toBeTruthy();

      fireEvent.change(summary, { target: { value: 'Summary' } });
      await act(async () => {});

      expect(onSaved).toHaveBeenCalledWith(readyResume);
      expect(screen.getByDisplayValue('AI-refreshed summary')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('polls again when a save comes back still processing', async () => {
    vi.useFakeTimers();
    try {
      mockGetResumeResult.mockResolvedValue({ ok: true, data: readyResume });
      mockUpdateResume.mockImplementation(
        async (_id: string, body: { title: string; mapping: Resume['mapping'] }) => ({
          ...processingResume,
          title: body.title,
          mapping: body.mapping,
          updatedAt: '2026-11-16T00:00:00.000Z',
        }),
      );
      const saved = vi.fn();
      function Harness() {
        const [current, setCurrent] = useState(processingResume);
        return (
          <ResumeEditor
            resume={current}
            onSaved={(next) => {
              saved(next);
              setCurrent(next);
            }}
          />
        );
      }
      render(<Harness />);
      fireEvent.change(screen.getByDisplayValue('Summary'), {
        target: { value: 'Typed while it ran' },
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_500);
      });
      // Done while edits were unsaved: held, and that poll stops.
      expect(mockGetResumeResult).toHaveBeenCalledTimes(1);
      expect(saved).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(saved).toHaveBeenCalledTimes(1);
      // The save answered "processing" again (no status change): polling restarts.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_500);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(mockGetResumeResult).toHaveBeenCalledTimes(2);
      expect(saved).toHaveBeenLastCalledWith(readyResume);
    } finally {
      vi.useRealTimers();
      mockUpdateResume.mockReset();
    }
  });

  it('disables reprocess while dirty and explains why', () => {
    render(<ResumeEditor resume={failedResume} onSaved={vi.fn()} />);
    fireEvent.change(screen.getByDisplayValue('Summary'), {
      target: { value: 'Unsaved local edit' },
    });

    openDraftStatus();
    const reprocess = screen.getByRole('button', { name: 'Re-parse' }) as HTMLButtonElement;
    expect(reprocess.disabled).toBe(true);
    expect(reprocess.title).toMatch(/save or discard your edits before re-parsing/i);
    expect(screen.getByText(/save or discard your edits before re-parsing/i)).toBeTruthy();
  });

  it('copies the on-screen résumé as plain text, unsaved edits included', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    render(<ResumeEditor resume={failedResume} onSaved={vi.fn()} />);
    fireEvent.change(screen.getByDisplayValue('Summary'), {
      target: { value: 'Unsaved local edit' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    const copy = screen.getByRole('menuitem', { name: /^Copy as plain text/ }) as HTMLButtonElement;
    expect(copy.disabled).toBe(false);
    fireEvent.click(copy);

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0]![0]).toContain('SUMMARY\nUnsaved local edit');
  });

  it('disables signed-in PDF and DOCX export while dirty', () => {
    render(<ResumeEditor resume={failedResume} onSaved={vi.fn()} />);
    fireEvent.change(screen.getByDisplayValue('Summary'), {
      target: { value: 'Unsaved local edit' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    const pdf = screen.getByRole('menuitem', { name: /^PDF/ }) as HTMLButtonElement;
    const docx = screen.getByRole('menuitem', { name: /^Word \(DOCX\)/ }) as HTMLButtonElement;
    expect(pdf.disabled).toBe(true);
    expect(docx.disabled).toBe(true);
    expect(pdf.title).toMatch(/save your latest changes before exporting pdf/i);
    expect(docx.title).toMatch(/save your latest changes before exporting docx/i);
    expect(mockDownloadResumeExport).not.toHaveBeenCalled();
  });

  it('reprocesses failed uploads with AI without showing a parser picker', async () => {
    mockProcessResume.mockResolvedValue({ ok: true, resume: readyResume });
    const onSaved = vi.fn();
    render(<ResumeEditor resume={failedResume} onSaved={onSaved} />);

    openDraftStatus();
    expect(screen.queryByRole('button', { name: /Advanced parsing/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Re-parse' }));

    await waitFor(() => expect(mockProcessResume).toHaveBeenCalledWith('resume-owned'));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(readyResume));
  });
});

describe('ResumeEditor workspace', () => {
  const ownedResume: Resume = { ...resume, id: 'resume-owned', ownerProfileId: 'owner-1' };

  beforeEach(() => {
    vi.clearAllMocks();
    mockCanFeature.mockReturnValue(false);
    // Draft-status dismissals persist per résumé; keep tests independent.
    window.localStorage.clear();
  });

  it('names the résumé in an editable title and goes back from the action bar', () => {
    const onBack = vi.fn();
    render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} onBack={onBack} />);

    expect((screen.getByLabelText('Résumé title') as HTMLInputElement).value).toBe('Public Resume');
    fireEvent.click(screen.getByRole('button', { name: 'Back to Résumés' }));
    expect(onBack).toHaveBeenCalledOnce();
  });

  it('opens Prepare from the dock and moves between tools by keyboard', async () => {
    render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} />);

    const prepareTab = screen.getByRole('tab', { name: /^Prepare/ });
    fireEvent.click(prepareTab);
    expect(await screen.findByText('Prepare for Candidate')).toBeTruthy();
    expect(prepareTab.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByLabelText('Résumé title')).toBeTruthy();

    prepareTab.focus();
    // Tools sit in groups: Prepare's neighbour is Tailor, its Target-group sibling.
    fireEvent.keyDown(prepareTab, { key: 'ArrowUp' });
    expect(screen.getByRole('tab', { name: /^Tailor/ }).getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(screen.getByRole('tab', { name: /^Tailor/ }), { key: 'End' });
    expect(screen.getByRole('tab', { name: /^History/ }).getAttribute('aria-selected')).toBe(
      'true',
    );
    fireEvent.keyDown(screen.getByRole('tab', { name: /^History/ }), { key: 'Home' });
    expect(screen.getByRole('tab', { name: /^Edit/ }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('region', { name: 'Résumé page' })).toBeTruthy();
  });

  it('can open straight on the Prepare tab', async () => {
    render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} initialTab="prepare" />);
    expect(await screen.findByText('Prepare for Candidate')).toBeTruthy();
  });

  it('offers no practice tab on someone else’s public résumé', () => {
    render(<ResumeEditor resume={resume} onSaved={vi.fn()} readOnly />);
    expect(screen.queryByRole('tab', { name: /^Prepare/ })).toBeNull();
    expect(screen.getByRole('region', { name: 'Résumé page' })).toBeTruthy();
  });

  it('prompts for an AI key from the status chip when the editable version needs one', async () => {
    render(
      <ResumeEditor
        resume={{ ...ownedResume, parseStatus: 'needs_review', parseMode: 'basic' }}
        onSaved={vi.fn()}
      />,
    );

    // One compact chip in the command row, tinted because nothing more can happen without a key.
    const chip = await screen.findByRole('button', { name: 'Draft status: Needs review' });
    await vi.waitFor(() => expect(chip.hasAttribute('data-critical')).toBe(true));
    openDraftStatus();
    expect(
      await screen.findByText(
        'Connect an AI provider key to build your editable version from this file.',
      ),
    ).toBeTruthy();
    const strip = screen.getByRole('region', { name: 'Draft status' });
    expect(strip.querySelector('.resume-parse-strip__badge')?.textContent).toBe('Needs review');
    expect(screen.getByRole('button', { name: 'Connect AI key' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Advanced parsing/ })).toBeNull();
    expect(document.body.textContent).not.toMatch(/python|spacy|spark nlp/i);
    expect(screen.getByRole('button', { name: 'Re-parse' })).toBeTruthy();
  });

  it('keeps the pill and its popover on the same badge for a ready basic draft', async () => {
    render(
      <ResumeEditor
        resume={{ ...ownedResume, parseStatus: 'ready', parseMode: 'basic' }}
        onSaved={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Draft status: Basic draft' })).toBeTruthy();
    openDraftStatus();
    expect(
      await screen.findByText(
        'This is a basic draft — check each section, or re-parse with AI for a stronger read.',
      ),
    ).toBeTruthy();
    const strip = screen.getByRole('region', { name: 'Draft status' });
    expect(strip.querySelector('.resume-parse-strip__badge')?.textContent).toBe('Basic draft');
  });

  it('keeps the draft strip to one dismissible row that never names a Python engine', async () => {
    render(<ResumeEditor resume={{ ...ownedResume, parseMode: 'basic' }} onSaved={vi.fn()} />);
    expect(screen.queryByRole('region', { name: 'Draft status' })).toBeNull();
    openDraftStatus();

    const strip = screen.getByRole('region', { name: 'Draft status' });
    expect(strip.textContent).toContain(
      'This is a basic draft — check each section, or re-parse with AI for a stronger read.',
    );
    expect(screen.queryByRole('button', { name: /Advanced parsing/ })).toBeNull();
    expect(strip.textContent).not.toMatch(/python/i);

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss draft status' }));
    expect(screen.queryByRole('region', { name: 'Draft status' })).toBeNull();
    // Dismissed, the pill stays as a plain status label.
    expect(screen.queryByRole('button', { name: /^Draft status:/ })).toBeNull();
    expect(screen.getByText('Basic draft')).toBeTruthy();
  });

  it('opens the parser notes from Review fields', async () => {
    render(
      <ResumeEditor
        resume={{
          ...ownedResume,
          parseStatus: 'needs_review',
          parseDiagnostics: {
            parserId: 'layout-v1',
            engine: 'python',
            producedAt: '2026-07-28T00:00:00Z',
            diagnostics: {
              confidence: 0.5,
              recognizedSections: ['contact'],
              missingFields: ['phone'],
              warnings: [],
              metrics: {},
            },
          },
        }}
        onSaved={vi.fn()}
      />,
    );

    expect(
      screen
        .getByRole('button', { name: /A few details need review/ })
        .getAttribute('aria-expanded'),
    ).toBe('false');
    // The pill's popover offers Review fields, which opens Edit with the notes.
    openDraftStatus();
    expect(screen.getByRole('button', { name: 'How we read your file' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Review fields (1)' }));
    expect(
      screen
        .getByRole('button', { name: /A few details need review/ })
        .getAttribute('aria-expanded'),
    ).toBe('true');
    expect(screen.getByRole('button', { name: /Fix.*phone number/i })).toBeTruthy();
  });
});

describe('ResumeEditor read-only banner', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCanFeature.mockReturnValue(false);
  });

  it('tells an owner their plan blocks editing, not that the résumé is public', () => {
    render(
      <ResumeEditor resume={{ ...resume, isPublic: false }} readOnly owned onSaved={vi.fn()} />,
    );
    expect(screen.getByText(/Your plan doesn’t include résumé editing/)).toBeTruthy();
    expect(screen.queryByText(/public résumé/)).toBeNull();
  });

  it('tells a visitor they are viewing a public résumé and still offers the job match', () => {
    render(<ResumeEditor resume={resume} readOnly onSaved={vi.fn()} />);
    expect(screen.getByText(/You’re viewing a public résumé/)).toBeTruthy();
    expect(screen.getByRole('tab', { name: /^Tailor/ })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: /^Edit/ })).toBeNull();
  });
});

describe('ResumeEditor coach, history and workspace tools', () => {
  const ownedResume: Resume = {
    ...resume,
    id: 'resume-tools',
    ownerProfileId: 'owner-1',
    mapping: {
      ...resume.mapping,
      summary: 'Responsible for various backend services.',
      experience: [
        {
          company: 'Globex',
          role: 'Engineer',
          start: '2018',
          end: '2021',
          bullets: [{ text: 'Develop internal tools in Python for 30 teams.', tags: [] }],
        },
      ],
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockCanFeature.mockReturnValue(false);
    window.localStorage.clear();
  });

  it('says AI found nothing to change instead of crashing on an empty answer', async () => {
    // Servers before the fix sent `changes: null` when nothing changed.
    mockEditResume.mockResolvedValue({
      ok: true,
      data: {
        resumeId: ownedResume.id,
        original: ownedResume.mapping,
        mapping: ownedResume.mapping,
        changes: null,
        hasPlaceholders: false,
      },
    });
    render(
      <ToastProvider>
        <ResumeEditor resume={ownedResume} onSaved={vi.fn()} initialTab="review" />
      </ToastProvider>,
    );
    const coach = screen.getByRole('region', { name: 'Résumé coach' });
    fireEvent.click(within(coach).getAllByRole('button', { name: /^AI fix:/ })[0]!);

    expect(await screen.findByText(/AI found nothing to change/)).toBeTruthy();
    expect(mockEditResume).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: /^Apply \d+ change/ })).toBeNull();
  });

  it('lists coach findings and jumps to the field they are about', async () => {
    render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} initialTab="review" />);
    const coach = screen.getByRole('region', { name: 'Résumé coach' });
    expect(within(coach).getByText('Present tense in a past role (Engineer)')).toBeTruthy();
    expect(within(coach).getByText(/“responsible for” in Summary/)).toBeTruthy();

    fireEvent.click(within(coach).getByRole('button', { name: /Go to: Present tense/ }));
    await waitFor(() =>
      expect(document.activeElement?.getAttribute('data-resume-field')).toBe(
        'experience.0.bullets.0.text',
      ),
    );
  });

  it('adds skills the bullets use but the Skills list leaves out', () => {
    render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} initialTab="review" />);
    // Skill evidence is a closed section; its summary names how many are missing.
    fireEvent.click(screen.getByRole('button', { name: /^Skill evidence.*not in Skills/ }));
    fireEvent.click(screen.getByRole('button', { name: /Add it to Skills/ }));
    fireEvent.click(screen.getByRole('tab', { name: /^Edit/ }));
    expect(
      (dockPanel().querySelector('[data-resume-field="skills.0.name"]') as HTMLInputElement).value,
    ).toBe('Python');
  });

  it('takes a named snapshot and restores it as unsaved changes', () => {
    render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} initialTab="history" />);
    fireEvent.change(screen.getByLabelText('Snapshot name'), { target: { value: 'Baseline' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save snapshot' }));
    expect(screen.getByText('Baseline')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Résumé title'), { target: { value: 'Changed' } });
    const baseline = screen.getByText('Baseline').closest('li')!;
    fireEvent.click(within(baseline).getByRole('button', { name: 'Restore Baseline' }));
    // Restoring asks first; Cancel leaves the editor as it is.
    fireEvent.click(within(baseline).getByRole('button', { name: 'Cancel' }));
    expect((screen.getByLabelText('Résumé title') as HTMLInputElement).value).toBe('Changed');
    fireEvent.click(within(baseline).getByRole('button', { name: 'Restore Baseline' }));
    fireEvent.click(within(baseline).getByRole('button', { name: 'Restore this version' }));
    expect((screen.getByLabelText('Résumé title') as HTMLInputElement).value).toBe('Public Resume');
    expect(screen.getByText('Before restore')).toBeTruthy();
  });

  it('keeps a created cloud snapshot when the initial list responds late', async () => {
    let fromServer!: () => void;
    mockListResumeSnapshots.mockReturnValueOnce(
      new Promise((resolve) => {
        fromServer = () => resolve({ ok: true, data: [] });
      }),
    );
    mockCreateResumeSnapshot.mockResolvedValueOnce({
      ok: true,
      data: {
        id: 'cloud-new',
        resumeId: ownedResume.id,
        ownerProfileId: ownedResume.ownerProfileId,
        label: 'Cloud confirmed',
        title: ownedResume.title,
        kind: 'manual',
        note: '',
        mapping: ownedResume.mapping,
        createdAt: '2026-12-01T11:00:00Z',
      },
    });
    render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} initialTab="history" />);
    fireEvent.change(screen.getByLabelText('Snapshot name'), {
      target: { value: 'Draft snapshot' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save snapshot' }));
    expect(await screen.findByText('Cloud confirmed')).toBeTruthy();

    await act(async () => fromServer());
    expect(screen.getByText('Cloud confirmed')).toBeTruthy();
    expect(screen.queryByText('Draft snapshot')).toBeNull();
  });

  it('offers back unsaved changes left from an earlier session', () => {
    window.localStorage.setItem(
      'jobs.resume.draft.v1.resume-tools',
      JSON.stringify({
        savedAt: new Date().toISOString(),
        baseUpdatedAt: ownedResume.updatedAt,
        title: 'Recovered title',
        mapping: ownedResume.mapping,
      }),
    );
    render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} />);
    expect(screen.getByText(/You have unsaved changes from/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Restore changes' }));
    expect((screen.getByLabelText('Résumé title') as HTMLInputElement).value).toBe(
      'Recovered title',
    );
    expect(screen.queryByText(/You have unsaved changes from/)).toBeNull();
  });

  it('flushes a resume edit on pagehide before the draft timer fires', () => {
    const key = `jobs.resume.draft.v1.${ownedResume.id}`;
    render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Résumé title'), { target: { value: 'Newest edit' } });
    expect(localStorage.getItem(key)).toBeNull();
    fireEvent(window, new Event('pagehide'));
    expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({ title: 'Newest edit' });
  });

  it('keeps the recovery draft when an older save response lands', async () => {
    vi.useFakeTimers();
    localStorage.setItem('jobs.resume.autosave.v1', 'off');
    try {
      const key = `jobs.resume.draft.v1.${ownedResume.id}`;
      const { rerender } = render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} />);
      fireEvent.change(screen.getByLabelText('Résumé title'), { target: { value: 'Newer edits' } });
      await act(async () => vi.advanceTimersByTimeAsync(750));
      expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({ title: 'Newer edits' });

      rerender(
        <ResumeEditor
          resume={{
            ...ownedResume,
            title: 'Saved earlier text',
            updatedAt: '2026-12-01T11:00:00Z',
          }}
          onSaved={vi.fn()}
        />,
      );
      expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({ title: 'Newer edits' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('restores an unsaved change to private visibility', () => {
    const key = `jobs.resume.draft.v1.${ownedResume.id}`;
    const source = { ...ownedResume, isPublic: true };
    localStorage.setItem(
      key,
      JSON.stringify({
        savedAt: '2026-12-01T11:00:00Z',
        baseUpdatedAt: source.updatedAt,
        title: source.title,
        mapping: source.mapping,
        isPublic: false,
      }),
    );
    render(<ResumeEditor resume={source} onSaved={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Restore changes' }));
    fireEvent.click(screen.getByRole('button', { name: 'More résumé actions' }));
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('false');
  });

  it('finds and replaces across the résumé', () => {
    render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'More résumé actions' }));
    fireEvent.click(screen.getByRole('button', { name: 'Find and replace' }));
    fireEvent.change(screen.getByLabelText('Find'), { target: { value: 'Python' } });
    expect(screen.getByText('1 of 1')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Replace with'), { target: { value: 'Go' } });
    fireEvent.click(screen.getByRole('button', { name: 'Replace all' }));
    expect(
      (
        dockPanel().querySelector(
          '[data-resume-field="experience.0.bullets.0.text"]',
        ) as HTMLTextAreaElement
      ).value,
    ).toBe('Develop internal tools in Go for 30 teams.');
  });

  it('leaves Enter to an IME that is still composing, in the palette and in Replace', async () => {
    render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} />);
    fireEvent.keyDown(window, { key: '/', metaKey: true });
    const search = screen.getByRole('combobox', { name: 'Search résumé actions' });
    fireEvent.change(search, { target: { value: 'review & fixes' } });
    fireEvent.keyDown(search, { key: 'Enter', isComposing: true });
    expect(screen.getByRole('combobox', { name: 'Search résumé actions' })).toBeTruthy();
    fireEvent.keyDown(search, { key: 'Escape' });

    fireEvent.click(screen.getByRole('button', { name: 'More résumé actions' }));
    fireEvent.click(screen.getByRole('button', { name: 'Find and replace' }));
    fireEvent.change(screen.getByLabelText('Find'), { target: { value: 'Python' } });
    const replace = screen.getByLabelText('Replace with');
    fireEvent.change(replace, { target: { value: 'Go' } });
    const bullet = () =>
      (dockPanel().querySelector(
        '[data-resume-field="experience.0.bullets.0.text"]',
      ) as HTMLTextAreaElement | null)!.value;
    fireEvent.keyDown(replace, { key: 'Enter', isComposing: true });
    expect(bullet()).toBe('Develop internal tools in Python for 30 teams.');
    fireEvent.keyDown(replace, { key: 'Enter' });
    expect(bullet()).toBe('Develop internal tools in Go for 30 teams.');
  });

  it('opens the action palette from the keyboard and runs a command', async () => {
    render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} />);
    fireEvent.keyDown(window, { key: '/', metaKey: true });
    const search = screen.getByRole('combobox', { name: 'Search résumé actions' });
    fireEvent.change(search, { target: { value: 'AI polish' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: /^Improve/ }).getAttribute('aria-selected')).toBe(
        'true',
      ),
    );
  });

  it('opens Design and Tailor in the dock and sections from the outline', async () => {
    const { container } = render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} />);
    const outline = screen.getByRole('navigation', { name: 'Résumé sections' });

    fireEvent.click(screen.getByRole('tab', { name: /^Design/ }));
    expect(screen.getByRole('heading', { name: 'Design' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Modern template' }));
    expect(
      container.querySelector('.resume-template[data-resume-template="modern"]'),
    ).not.toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: /^Tailor/ }));
    expect(screen.getByRole('heading', { name: 'Tailor' })).toBeTruthy();

    // Any section brings the fields back.
    fireEvent.click(within(outline).getByRole('button', { name: /^Summary/ }));
    expect(
      await within(dockPanel()).findByDisplayValue('Responsible for various backend services.'),
    ).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Tailor' })).toBeNull();
  });

  it('hides a section from the page without deleting it', () => {
    const { container } = render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} />);
    expect(
      container.querySelector('.rstudio-stage [data-resume-section-id="summary"]'),
    ).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Hide Summary on the page' }));
    expect(container.querySelector('.rstudio-stage [data-resume-section-id="summary"]')).toBeNull();
    const show = screen.getByRole('button', { name: 'Show Summary on the page' });
    // The label names the action; a pressed state on top would contradict it ("Show…, pressed").
    expect(show.hasAttribute('aria-pressed')).toBe(false);
  });

  it('moves a section from the outline and the page follows', () => {
    const { container } = render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} />);
    const order = () =>
      Array.from(container.querySelectorAll('.rstudio-stage [data-resume-section-id]')).map(
        (node) => node.getAttribute('data-resume-section-id'),
      );
    expect(order().indexOf('summary')).toBeLessThan(order().indexOf('experience'));
    const outline = screen.getByRole('navigation', { name: 'Résumé sections' });
    fireEvent.click(within(outline).getByRole('button', { name: 'Move Summary down on the page' }));
    expect(order().indexOf('summary')).toBeGreaterThan(order().indexOf('experience'));
  });

  it('turns spelling marks off on the page and remembers it', () => {
    const { container } = render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} />);
    const canvas = container.querySelector('.rstudio-stage__canvas')!;
    expect(canvas.getAttribute('spellcheck')).toBe('true');
    // Set-once toggles live in the status bar's settings popover.
    expect(screen.queryByRole('switch', { name: /^Spelling/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Studio settings/ }));
    fireEvent.click(screen.getByRole('switch', { name: /^Spelling/ }));
    expect(canvas.getAttribute('spellcheck')).toBe('false');
    expect(window.localStorage.getItem('jobs.resume.spellcheck.v1')).toBe('off');
  });

  it('spotlights the section picked in the outline', async () => {
    const { container } = render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} />);
    // Everyday lenses sit on the status bar; Spotlight is in the Lenses menu.
    fireEvent.click(screen.getByRole('button', { name: 'More lenses' }));
    fireEvent.click(screen.getByRole('button', { name: /^Spotlight/ }));
    expect(screen.getByRole('button', { name: 'Lenses: Spotlight' })).toBeTruthy();
    const outline = screen.getByRole('navigation', { name: 'Résumé sections' });
    fireEvent.click(within(outline).getByRole('button', { name: /^Experience\b/ }));
    await waitFor(() =>
      expect(
        container
          .querySelector('.rstudio-stage [data-resume-section-id="experience"]')
          ?.hasAttribute('data-spotlit'),
      ).toBe(true),
    );
    expect(
      container
        .querySelector('.rstudio-stage [data-resume-section-id="summary"]')
        ?.hasAttribute('data-spotlit'),
    ).toBe(false);
  });

  it('marks each outline section with its coach notes', () => {
    render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} />);
    const outline = screen.getByRole('navigation', { name: 'Résumé sections' });
    expect(within(outline).getByRole('button', { name: /^Experience.*coach note/ })).toBeTruthy();
    expect(within(outline).getByRole('button', { name: /fix(es)? to review/ })).toBeTruthy();
  });

  it('opens Improve from the dock: score, AI polish, quick fixes and coach together', () => {
    render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} />);
    fireEvent.click(screen.getByRole('tab', { name: /^Improve/ }));
    expect(screen.getByRole('tab', { name: /^Improve/ }).getAttribute('aria-selected')).toBe(
      'true',
    );
    const panel = dockPanel();
    for (const title of ['Scores', 'Polish with AI', 'Quick fixes']) {
      expect(within(panel).getByRole('heading', { name: new RegExp(`^${title}`) })).toBeTruthy();
    }
    expect(within(panel).getByRole('region', { name: 'Résumé coach' })).toBeTruthy();
    fireEvent.click(within(panel).getByRole('button', { name: /strength checks/ }));
    expect(within(panel).getAllByRole('listitem').length).toBeGreaterThan(0);
  });

  it('keeps visibility and focus mode in More', () => {
    render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'More résumé actions' }));
    const more = screen.getByRole('dialog', { name: 'More résumé actions' });
    const visibility = within(more).getByRole('switch');
    expect((visibility as HTMLInputElement).checked).toBe(true);
    fireEvent.click(visibility);
    expect((visibility as HTMLInputElement).checked).toBe(false);

    fireEvent.click(within(more).getByRole('button', { name: /Focus mode/ }));
    expect(screen.queryByRole('navigation', { name: 'Résumé sections' })).toBeNull();
    expect(screen.queryByRole('tablist', { name: 'Studio tools' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Résumé page' })).toBeTruthy();
    fireEvent.keyDown(window, { key: '1', code: 'Digit1', altKey: true });
    expect(screen.getByRole('navigation', { name: 'Résumé sections' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /^Edit/ }).getAttribute('aria-selected')).toBe('true');
  });

  it('opens a side panel asked of it after mount, never one asked before', async () => {
    const { rerender } = render(
      <ResumeEditor
        resume={ownedResume}
        onSaved={vi.fn()}
        initialTab="review"
        panelRequest={{ tab: 'prepare', nonce: 1 }}
      />,
    );
    // A request from before mount belonged to another résumé.
    expect(screen.getByRole('tab', { name: /^Improve/ }).getAttribute('aria-selected')).toBe(
      'true',
    );

    rerender(
      <ResumeEditor
        resume={ownedResume}
        onSaved={vi.fn()}
        initialTab="review"
        panelRequest={{ tab: 'prepare', nonce: 2 }}
      />,
    );
    expect(await screen.findByText('Prepare for Candidate')).toBeTruthy();
  });

  it('lets Option+digit type its character in a field instead of switching panels', () => {
    render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} />);
    const title = screen.getByLabelText('Résumé title');

    // Mac: Option+2 types "™".
    const typed = fireEvent.keyDown(title, { key: '™', code: 'Digit2', altKey: true });
    expect(typed).toBe(true);
    expect(screen.getByRole('tab', { name: /^Edit/ }).getAttribute('aria-selected')).toBe('true');

    // Elsewhere Alt+2 reports the digit itself, and still switches.
    fireEvent.keyDown(title, { key: '2', code: 'Digit2', altKey: true });
    expect(screen.getByRole('tab', { name: /^Improve/ }).getAttribute('aria-selected')).toBe(
      'true',
    );
  });

  it('tailors on the same page: Tailor scores the posting and its tool shows the match', () => {
    render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} />);
    openTailor();
    expect(screen.getByRole('tab', { name: /^Tailor/ }).getAttribute('aria-selected')).toBe('true');

    fireEvent.change(within(dockPanel()).getByLabelText('Role'), {
      target: { value: 'Backend Engineer' },
    });
    fireEvent.change(within(dockPanel()).getByLabelText('Job description'), {
      target: { value: 'Requirements: Python and Kubernetes. Must know Python well.' },
    });
    expect(within(dockPanel()).getByText('Kubernetes')).toBeTruthy();
    expect(within(dockPanel()).queryByRole('button', { name: /Generate hosted draft/ })).toBeNull();
    expect(within(dockPanel()).getByTestId('tailor-hosted-pro-preview').textContent).toContain(
      'Your own AI key is free',
    );
    // The match reads once, on the Tailor tool (no separate pill in the command row).
    expect(screen.getByRole('tab', { name: /^Tailor\s*\d+%/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Target job/ })).toBeNull();

    // The instant reorder previews as a draft on the page, never touching the résumé.
    fireEvent.click(within(dockPanel()).getByRole('button', { name: /Instant reorder/ }));
    const ribbon = screen.getByRole('region', { name: 'Tailored draft' });
    expect(within(ribbon).getByText('Backend Engineer')).toBeTruthy();
    fireEvent.click(within(ribbon).getByRole('button', { name: 'Discard draft' }));
    expect(screen.queryByRole('region', { name: 'Tailored draft' })).toBeNull();
  });

  it('uses the explicitly offered hosted quota to preview a job-specific draft', async () => {
    hostedDraftRoute.allowance = { limit: 20, remaining: 20 };
    mockCustomizeResume.mockResolvedValueOnce({
      ok: true,
      result: {
        mapping: { ...ownedResume.mapping, summary: 'Hosted review draft' },
        hostedDrafts: { limit: 20, remaining: 19 },
      },
    });
    try {
      render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} />);
      openTailor();
      const hostedButton = within(dockPanel()).getByRole('button', {
        name: /Generate hosted draft/,
      });
      expect((hostedButton as HTMLButtonElement).disabled).toBe(true);
      fireEvent.change(within(dockPanel()).getByLabelText('Job description'), {
        target: { value: 'Build and maintain Go backend services.' },
      });
      expect(mockCustomizeResume).not.toHaveBeenCalled();
      fireEvent.click(hostedButton);
      expect(await screen.findByRole('region', { name: 'Tailored draft' })).toBeTruthy();
      expect(mockCustomizeResume).toHaveBeenCalledWith(
        ownedResume.id,
        expect.objectContaining({
          jobDescription: 'Build and maintain Go backend services.',
          mode: 'ai',
          hosted: true,
        }),
      );
      expect(mockUpdateResume).not.toHaveBeenCalled();
    } finally {
      hostedDraftRoute.allowance = null;
    }
  });

  it('adds a keyword to the draft on the page, and applying the draft keeps it', () => {
    render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} />);
    openTailor();
    fireEvent.change(within(dockPanel()).getByLabelText('Job description'), {
      target: { value: 'Requirements: Python and Kubernetes. Must know Kubernetes well.' },
    });
    fireEvent.click(within(dockPanel()).getByRole('button', { name: /Instant reorder/ }));
    expect(screen.getByRole('region', { name: 'Tailored draft' })).toBeTruthy();

    // The missing chip writes the draft that is on the page, so its match moves.
    fireEvent.click(within(dockPanel()).getByRole('button', { name: 'Kubernetes' }));
    expect(within(dockPanel()).queryByRole('button', { name: 'Kubernetes' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Apply to résumé' }));
    fireEvent.click(screen.getByRole('tab', { name: /^Edit/ }));
    expect(within(dockPanel()).getByDisplayValue('Kubernetes')).toBeTruthy();
  });

  it('restyles the draft on the page from Design, never the hidden résumé under it', () => {
    const { container } = render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} />);
    openTailor();
    fireEvent.change(within(dockPanel()).getByLabelText('Job description'), {
      target: { value: 'Requirements: Python and Kubernetes.' },
    });
    fireEvent.click(within(dockPanel()).getByRole('button', { name: /Instant reorder/ }));
    expect(screen.getByRole('region', { name: 'Tailored draft' })).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: /^Design/ }));
    // Colour is a closed section until asked for.
    fireEvent.click(within(dockPanel()).getByRole('button', { name: /^Colour & alignment/ }));
    fireEvent.click(within(dockPanel()).getByRole('button', { name: 'Creative plum' }));

    expect(
      within(dockPanel())
        .getByRole('button', { name: 'Creative plum' })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    expect(statusSave(container).getAttribute('data-save')).toBe('clean');
  });

  it('follows a rename made elsewhere instead of reading it as unsaved', () => {
    const { rerender } = render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} />);
    const title = screen.getByLabelText('Résumé title') as HTMLInputElement;

    rerender(<ResumeEditor resume={{ ...ownedResume, title: 'Renamed' }} onSaved={vi.fn()} />);
    expect(title.value).toBe('Renamed');
    expect(screen.queryByText('Unsaved changes')).toBeNull();

    // A title being edited here is the user's, not overwritten by the next rename.
    fireEvent.change(title, { target: { value: 'Mine' } });
    rerender(<ResumeEditor resume={{ ...ownedResume, title: 'Server' }} onSaved={vi.fn()} />);
    expect(title.value).toBe('Mine');
  });

  it('recovers from a save that throws: says Not saved, keeps the edit, and retries', async () => {
    localStorage.setItem('jobs.resume.autosave.v1', 'off');
    mockUpdateResume.mockRejectedValueOnce(new Error('quota'));
    mockUpdateResume.mockResolvedValueOnce({ ...ownedResume, title: 'Kept' });
    render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} />);
    const title = screen.getByLabelText('Résumé title') as HTMLInputElement;
    fireEvent.change(title, { target: { value: 'Kept' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText(/Could not save — your edits are still here/)).toBeTruthy();
    expect(screen.getAllByText('Not saved').length).toBeGreaterThan(0);
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(
      false,
    );
    expect(title.value).toBe('Kept');

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(mockUpdateResume).toHaveBeenCalledTimes(2));
    localStorage.removeItem('jobs.resume.autosave.v1');
  });

  it('stops on a save from a stale copy and offers Reload or Keep mine', async () => {
    localStorage.setItem('jobs.resume.autosave.v1', 'off');
    mockSaveConflict.next = true;
    mockUpdateResume.mockResolvedValueOnce({ ...ownedResume, title: 'Mine', mappingVersion: 4 });
    render(<ResumeEditor resume={{ ...ownedResume, mappingVersion: 3 }} onSaved={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Résumé title'), { target: { value: 'Mine' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText(/saved somewhere else since you opened it/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
    expect(mockUpdateResume).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Keep mine' }));
    await waitFor(() => expect(mockUpdateResume).toHaveBeenCalledTimes(1));
    expect(mockUpdateResume.mock.calls[0]![2]).toBeUndefined();
    await waitFor(() => expect(screen.queryByText(/saved somewhere else/)).toBeNull());
    localStorage.removeItem('jobs.resume.autosave.v1');
  });

  it('reloads the server copy after a conflict', async () => {
    localStorage.setItem('jobs.resume.autosave.v1', 'off');
    mockSaveConflict.next = true;
    mockGetResume.mockResolvedValueOnce({
      ...ownedResume,
      title: 'From the other tab',
      mappingVersion: 9,
    });
    render(<ResumeEditor resume={{ ...ownedResume, mappingVersion: 3 }} onSaved={vi.fn()} />);
    const title = screen.getByLabelText('Résumé title') as HTMLInputElement;
    fireEvent.change(title, { target: { value: 'Mine' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Reload' }));

    await waitFor(() => expect(title.value).toBe('From the other tab'));
    expect(screen.queryByText(/saved somewhere else/)).toBeNull();
    localStorage.removeItem('jobs.resume.autosave.v1');
  });

  it('makes a palette jump, a header link and a reload ask while edits are unsaved', () => {
    localStorage.setItem('jobs.resume.autosave.v1', 'off');
    const reloadAsks = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    const { unmount } = render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} />);
    expect(hasUnsavedEdits()).toBe(false);
    expect(reloadAsks()).toBe(false);

    fireEvent.change(screen.getByLabelText('Résumé title'), { target: { value: 'Unsaved' } });
    expect(hasUnsavedEdits()).toBe(true);
    expect(reloadAsks()).toBe(true);

    unmount();
    expect(hasUnsavedEdits()).toBe(false);
    localStorage.removeItem('jobs.resume.autosave.v1');
  });

  it('reverts an edited title with Escape', () => {
    render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} />);
    const title = screen.getByLabelText('Résumé title') as HTMLInputElement;
    fireEvent.change(title, { target: { value: 'Typo' } });
    fireEvent.keyDown(title, { key: 'Escape' });
    expect(title.value).toBe(ownedResume.title);
  });

  it('never autosaves a résumé the page is switching away from', async () => {
    vi.useFakeTimers();
    try {
      const { rerender } = render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} />);
      fireEvent.click(screen.getByRole('tab', { name: /^Design/ }));
      fireEvent.click(within(dockPanel()).getByRole('button', { name: 'Modern template' }));
      // The user discarded these edits at the switch prompt; the next résumé is loading.
      rerender(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} leaving />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_000);
      });
      expect(mockUpdateResume).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps autosaving title edits, and a title the server tidies reads as saved', async () => {
    vi.useFakeTimers();
    try {
      mockUpdateResume.mockImplementation(async (_id: string, body: { title: string }) => ({
        ...ownedResume,
        title: body.title.trim() || 'My Resume',
        updatedAt: '2026-11-15T00:00:00.000Z',
      }));
      function Harness() {
        const [current, setCurrent] = useState(ownedResume);
        return <ResumeEditor resume={current} onSaved={setCurrent} />;
      }
      render(<Harness />);
      const title = screen.getByLabelText('Résumé title') as HTMLInputElement;
      for (const [i, next] of ['Senior ', 'Senior B', 'Senior C', 'Senior D'].entries()) {
        fireEvent.change(title, { target: { value: next } });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(2_000);
        });
        expect(mockUpdateResume).toHaveBeenCalledTimes(i + 1);
        // The trailing space the server trimmed stays under the caret, saved.
        expect(title.value).toBe(next);
        expect(screen.queryByText('Unsaved changes')).toBeNull();
      }
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_000);
      });
      expect(mockUpdateResume).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it('counts an edited tailored draft as unsaved work, and keeps AI off it', () => {
    const onDirtyChange = vi.fn();
    render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} onDirtyChange={onDirtyChange} />);
    openTailor();
    fireEvent.change(within(dockPanel()).getByLabelText('Job description'), {
      target: { value: 'Requirements: Python and Kubernetes. Must know Kubernetes well.' },
    });
    fireEvent.click(within(dockPanel()).getByRole('button', { name: /Instant reorder/ }));
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);

    fireEvent.click(within(dockPanel()).getByRole('button', { name: 'Kubernetes' }));
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    // AI rewrites the saved résumé, so the Improve panel's AI tools explain themselves.
    fireEvent.click(screen.getByRole('tab', { name: /^Improve/ }));
    const ai = within(dockPanel()).getByRole('group', { name: 'AI résumé tools' });
    expect(ai.getAttribute('aria-disabled')).toBe('true');
    expect(ai.textContent).toMatch(/apply the tailored draft/);
  });

  it('never exports the saved résumé while a tailored draft is on the page', () => {
    render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} />);
    openTailor();
    fireEvent.change(within(dockPanel()).getByLabelText('Job description'), {
      target: { value: 'Requirements: Python and Kubernetes.' },
    });
    fireEvent.click(within(dockPanel()).getByRole('button', { name: /Instant reorder/ }));
    expect(screen.getByRole('region', { name: 'Tailored draft' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    const pdf = screen.getByRole('menuitem', { name: /^PDF/ }) as HTMLButtonElement;
    const docx = screen.getByRole('menuitem', { name: /^Word \(DOCX\)/ }) as HTMLButtonElement;
    expect(pdf.disabled).toBe(true);
    expect(docx.disabled).toBe(true);
    expect(pdf.title).toMatch(/apply the tailored draft or save it as a variant/i);
    fireEvent.click(screen.getByRole('menuitem', { name: /^Preview and export/ }));
    const dialog = screen.getByRole('dialog', { name: /export/i });
    expect(within(dialog).getByRole('note').textContent).toMatch(/apply the tailored draft/i);
    expect(
      (within(dialog).getByRole('button', { name: /Selectable PDF/ }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(mockDownloadResumeExport).not.toHaveBeenCalled();
  });

  it('keeps a newly saved variant when the initial variant list finishes late', async () => {
    let finishList!: (variants: []) => void;
    mockListResumeVariants.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishList = resolve;
        }),
    );
    mockCustomizeResume.mockResolvedValueOnce({
      ok: true,
      result: {
        variant: {
          id: 'new-variant',
          resumeId: ownedResume.id,
          label: 'Backend Engineer',
          targetRole: 'Backend Engineer',
          focus: 'backend',
          mode: 'rules',
          mapping: ownedResume.mapping,
          createdAt: '2026-11-15T00:00:00.000Z',
        },
      },
    });
    render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} initialTab="tailor" />);
    fireEvent.change(within(dockPanel()).getByLabelText('Role'), {
      target: { value: 'Backend Engineer' },
    });
    fireEvent.change(within(dockPanel()).getByLabelText('Job description'), {
      target: { value: 'Requirements: PostgreSQL, Kubernetes and Go.' },
    });
    fireEvent.click(within(dockPanel()).getByRole('button', { name: /Instant reorder/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save as variant' }));
    expect(
      await within(dockPanel()).findByRole('button', { name: /^Backend Engineer/ }),
    ).toBeTruthy();
    await act(async () => finishList([]));
    expect(within(dockPanel()).getByRole('button', { name: /^Backend Engineer/ })).toBeTruthy();
  });

  it('exports a saved variant that is open on the page as itself', async () => {
    mockListResumeVariants.mockResolvedValueOnce([
      {
        id: 'variant-1',
        resumeId: ownedResume.id,
        ownerProfileId: 'owner-1',
        label: 'Acme backend',
        focus: 'backend',
        targetRole: 'Backend Engineer',
        mode: 'rules',
        mapping: { ...ownedResume.mapping, summary: 'Tailored for Acme.' },
        createdAt: '2026-11-15T00:00:00.000Z',
      },
    ]);
    render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} initialTab="tailor" />);
    fireEvent.click(await within(dockPanel()).findByRole('button', { name: /^Acme backend/ }));
    expect(screen.getByRole('region', { name: 'Tailored draft' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    const pdf = screen.getByRole('menuitem', { name: /^PDF/ }) as HTMLButtonElement;
    expect(pdf.disabled).toBe(false);
    fireEvent.click(pdf);
    await waitFor(() =>
      expect(mockDownloadResumeVariantExport).toHaveBeenCalledWith(
        ownedResume.id,
        'variant-1',
        'pdf',
        expect.any(String),
      ),
    );
    expect(mockDownloadResumeExport).not.toHaveBeenCalled();

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /^Copy as plain text/ }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Tailored for Acme.')),
    );
  });

  it('turns off History restore and Update from file while a draft is on the page', () => {
    render(<ResumeEditor resume={ownedResume} onSaved={vi.fn()} initialTab="history" />);
    fireEvent.change(screen.getByLabelText('Snapshot name'), { target: { value: 'Baseline' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save snapshot' }));
    openTailor();
    fireEvent.change(within(dockPanel()).getByLabelText('Job description'), {
      target: { value: 'Requirements: Python and Kubernetes.' },
    });
    fireEvent.click(within(dockPanel()).getByRole('button', { name: /Instant reorder/ }));

    fireEvent.click(screen.getByRole('tab', { name: /^History/ }));
    fireEvent.change(screen.getByLabelText('Résumé title'), { target: { value: 'Changed' } });
    const baseline = screen.getByText('Baseline').closest('li')!;
    const restore = within(baseline).getByRole('button', {
      name: 'Restore Baseline',
    }) as HTMLButtonElement;
    expect(restore.disabled).toBe(true);
    expect(restore.title).toMatch(/apply or close the tailored draft first/i);

    fireEvent.click(screen.getByRole('button', { name: 'More résumé actions' }));
    const more = screen.getByRole('dialog', { name: 'More résumé actions' });
    const update = within(more).getByRole('button', {
      name: /Update from file/,
    }) as HTMLButtonElement;
    expect(update.disabled).toBe(true);
    expect(update.title).toMatch(/apply or close the tailored draft first/i);
  });

  it('autosaves once even when the server hands the résumé back with its keys reordered', async () => {
    vi.useFakeTimers();
    try {
      const reorder = (value: unknown): unknown =>
        Array.isArray(value)
          ? value.map(reorder)
          : value && typeof value === 'object'
            ? Object.fromEntries(
                Object.entries(value as Record<string, unknown>)
                  .reverse()
                  .map(([k, v]) => [k, reorder(v)]),
              )
            : value;
      mockUpdateResume.mockImplementation(
        async (_id: string, body: { mapping: Resume['mapping'] }) => ({
          ...ownedResume,
          mapping: reorder(body.mapping) as Resume['mapping'],
          updatedAt: '2026-11-15T00:00:00.000Z',
        }),
      );
      function Harness() {
        const [current, setCurrent] = useState(ownedResume);
        return <ResumeEditor resume={current} onSaved={setCurrent} />;
      }
      render(<Harness />);
      fireEvent.click(screen.getByRole('tab', { name: /^Design/ }));
      fireEvent.click(within(dockPanel()).getByRole('button', { name: 'Modern template' }));

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });
      expect(mockUpdateResume).toHaveBeenCalledTimes(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_000);
      });
      expect(mockUpdateResume).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('ResumeEditor privacy on someone else’s résumé', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCanFeature.mockReturnValue(false);
    window.localStorage.clear();
  });

  it('keeps contact findings, the pitch kit and history out of a read-only résumé', () => {
    render(<ResumeEditor resume={resume} readOnly onSaved={vi.fn()} initialTab="review" />);
    const coach = screen.getByRole('region', { name: 'Résumé coach' });
    expect(within(coach).queryByText('No email')).toBeNull();
    expect(within(coach).queryByText('Pitch kit')).toBeNull();
    expect(screen.queryByRole('tab', { name: 'History' })).toBeNull();
  });
});

describe('ResumeEditor draft status strip', () => {
  const draft: Resume = {
    ...resume,
    id: 'resume-strip',
    ownerProfileId: 'owner-1',
    parseStatus: 'needs_review',
    parsedAt: '2026-07-28T00:00:00Z',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockCanFeature.mockReturnValue(false);
    window.localStorage.clear();
  });

  it('opens the Coach when the parser left no field notes', async () => {
    render(<ResumeEditor resume={draft} onSaved={vi.fn()} />);
    openDraftStatus();
    fireEvent.click(await screen.findByRole('button', { name: 'Check with Coach' }));
    expect(screen.getByRole('tab', { name: /^Improve/ }).getAttribute('aria-selected')).toBe(
      'true',
    );
  });

  it('keeps focus in the command row when the status is dismissed', async () => {
    render(<ResumeEditor resume={draft} onSaved={vi.fn()} />);
    openDraftStatus();
    fireEvent.click(await screen.findByRole('button', { name: 'Dismiss draft status' }));
    expect(screen.queryByRole('button', { name: /^Draft status:/ })).toBeNull();
    await waitFor(() => expect(document.activeElement?.closest('.resume-cmd')).not.toBeNull());
  });

  it('opens the File panel from the status popover, as a panel of its own', async () => {
    render(<ResumeEditor resume={draft} onSaved={vi.fn()} />);
    openDraftStatus();
    fireEvent.click(await screen.findByRole('button', { name: 'How we read your file' }));
    // File has no tool on the strip: its panel is a named region with one heading.
    expect(screen.getByRole('region', { name: 'File' })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: /^File/ })).toBeNull();
  });

  it('stays dismissed for this parse, and returns after a re-parse', async () => {
    const { unmount } = render(<ResumeEditor resume={draft} onSaved={vi.fn()} />);
    openDraftStatus();
    fireEvent.click(await screen.findByRole('button', { name: 'Dismiss draft status' }));
    unmount();

    const again = render(<ResumeEditor resume={draft} onSaved={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /^Draft status:/ })).toBeNull();
    again.unmount();

    render(
      <ResumeEditor resume={{ ...draft, parsedAt: '2026-07-29T00:00:00Z' }} onSaved={vi.fn()} />,
    );
    openDraftStatus();
    expect(await screen.findByRole('region', { name: 'Draft status' })).toBeTruthy();
  });

  it('never hides a failed read', async () => {
    window.localStorage.setItem(
      'jobs.resume.parseNoticeDismissed.v1',
      JSON.stringify(['resume-strip:2026-07-28T00:00:00Z']),
    );
    render(<ResumeEditor resume={{ ...draft, parseStatus: 'failed' }} onSaved={vi.fn()} />);
    // Critical: dismissed or not, the chip stays, tinted, and opens the full status.
    const chip = await screen.findByRole('button', { name: /^Draft status: Couldn.t read file/ });
    expect(chip.hasAttribute('data-critical')).toBe(true);
    openDraftStatus();
    expect(await screen.findByRole('region', { name: 'Draft status' })).toBeTruthy();
  });

  it('mounts cleanly without marking dirty when a stored mapping omits contact and sections', () => {
    const onDirtyChange = vi.fn();
    const sparse = {
      ...resume,
      id: 'resume-sparse',
      isPublic: false,
      mapping: {} as Resume['mapping'],
    };

    const { container } = render(
      <ToastProvider>
        <ResumeEditor
          resume={sparse}
          owned
          initialTab="edit"
          onSaved={vi.fn()}
          onDirtyChange={onDirtyChange}
        />
      </ToastProvider>,
    );

    expect(container.querySelector('.rstudio')).not.toBeNull();
    expect(statusSave(container).getAttribute('data-save')).toBe('clean');
    expect(onDirtyChange).not.toHaveBeenCalledWith(true);
  });
});
