/** @vitest-environment happy-dom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/shell/ToastProvider';
import type { ResumeMapping } from './data/resumesApi';
import { ResumeExportDialog } from './export/ResumeExportDialog';
import { ResumeSnapshotDiffDialog } from './history/ResumeSnapshotDiffDialog';
import { ResumeUpdateDialog } from './library/ResumeUpdateDialog';
import { MeaningPanel } from './meaning/MeaningPanel';
import { ReviewPanel } from './studio/ReviewPanel';
import { StudioStage } from './studio/StudioStage';
import { ResumeDesignPanel } from './workspace/ResumeStudioPanels';

vi.mock('@/platform/session/authContext', () => ({
  useAuthOptional: () => ({ userId: 'member', isAnonymous: false }),
}));

// The update dialog reads the intake's accepted formats; keep it off the network.
vi.mock('./data/resumesApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./data/resumesApi')>();
  return {
    ...actual,
    getResumeAiRoute: vi
      .fn()
      .mockResolvedValue({ ok: true, data: { available: true, source: 'byok' } }),
    previewResumeFile: vi.fn(),
    listResumeFormats: vi.fn(
      async () => (await import('./data/resumeFormats')).FALLBACK_RESUME_FORMAT_CATALOG,
    ),
    inferResumeMeanings: vi.fn(),
  };
});

const BASE_MAPPING: ResumeMapping = {
  contact: {
    name: 'Ada Lovelace',
    headline: 'Staff Distributed Systems Engineer',
    email: 'ada@example.com',
    phone: '',
    location: 'London',
    links: ['https://github.com/ada'],
  },
  summary: 'Staff engineer building low-latency data pipelines.',
  skills: [{ name: 'Go', category: 'Languages', tags: [], weight: 1 }],
  experience: [
    {
      company: 'LinearBits',
      role: 'Staff Software Engineer',
      start: 'Jan 2023',
      end: 'Present',
      bullets: [
        {
          text: 'Architected event-driven Kafka sharding layer reducing p99 latency by 42% across 180k RPS.',
          tags: [],
        },
        {
          text: 'Helped with CI/CD pipeline alerts and on-call SLO reviews.',
          tags: [],
        },
      ],
    },
  ],
  projects: [],
  education: [],
  certifications: [],
};

describe('Résumé Studio Redesign components', () => {
  it('MeaningPanel saves pending edits before the AI read and stops for an open draft', async () => {
    const { inferResumeMeanings } = await import('./data/resumesApi');
    const onToast = vi.fn();
    const beforeRun = vi.fn(async () => false);
    const panel = (blockedReason: string) => (
      <MeaningPanel
        resumeId="r1"
        mapping={BASE_MAPPING}
        readOnly={false}
        isGuest={false}
        onChangeMapping={vi.fn()}
        onJump={vi.fn()}
        onAiNotConfigured={vi.fn()}
        onToast={onToast}
        beforeRun={beforeRun}
        blockedReason={blockedReason}
      />
    );
    const { rerender } = render(panel('Apply the tailored draft first.'));
    fireEvent.click(screen.getByRole('button', { name: /Deeper read with AI/ }));
    expect(onToast).toHaveBeenCalledWith('Apply the tailored draft first.');
    expect(beforeRun).not.toHaveBeenCalled();

    rerender(panel(''));
    fireEvent.click(screen.getByRole('button', { name: /Deeper read with AI/ }));
    await waitFor(() => expect(beforeRun).toHaveBeenCalledTimes(1));
    expect(inferResumeMeanings).not.toHaveBeenCalled();
  });

  it('MeaningPanel surfaces implicit skills, 4-layer bullet stack, and 1-click skill surfacing', () => {
    const onAddSkill = vi.fn();
    const onChangeMapping = vi.fn();
    const onJump = vi.fn();
    render(
      <MeaningPanel
        resumeId="r1"
        mapping={BASE_MAPPING}
        readOnly={false}
        isGuest={false}
        onChangeMapping={onChangeMapping}
        onAddSkill={onAddSkill}
        onJump={onJump}
        onAiNotConfigured={vi.fn()}
        onToast={vi.fn()}
      />,
    );

    expect(screen.getByText('Distributed Systems')).toBeTruthy();
    expect(screen.getByText('Performance Optimization')).toBeTruthy();
    const surfaceButtons = screen.getAllByRole('button', { name: 'Surface' });
    fireEvent.click(surfaceButtons[0]!);
    expect(onAddSkill).toHaveBeenCalledWith('Performance Optimization');

    // Risk bullet expands by default showing the 4 semantic layers and dot-notation field jump.
    expect(screen.getByText('1. Literal surface')).toBeTruthy();
    expect(screen.getByText('2. Inferred capability')).toBeTruthy();
    expect(screen.getByText('3. Reader subtext')).toBeTruthy();
    expect(screen.getByText('4. Unspoken question / risk')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Locate/ }));
    expect(onJump).toHaveBeenCalledWith('experience.0.bullets.1.text');
  });

  it('ResumeDesignPanel shows the twelve public templates, and all twenty to staff', () => {
    const onTemplateChange = vi.fn();
    const { container } = render(
      <ResumeDesignPanel
        mapping={BASE_MAPPING}
        pageTarget={1}
        pages={1}
        onPageTargetChange={vi.fn()}
        onTemplateChange={onTemplateChange}
        onPresentationChange={vi.fn()}
      />,
    );

    expect(container.querySelectorAll('.resume-template-tile__thumb')).toHaveLength(12);
    expect(screen.queryByRole('button', { name: /Swiss Grid/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Ivy League/ }));
    expect(onTemplateChange).toHaveBeenCalledWith('ivy');
  });

  it('ResumeDesignPanel offers staff the templates not yet released, marked as a preview', () => {
    const onTemplateChange = vi.fn();
    const { container } = render(
      <ResumeDesignPanel
        mapping={BASE_MAPPING}
        pageTarget={1}
        pages={1}
        onPageTargetChange={vi.fn()}
        onTemplateChange={onTemplateChange}
        onPresentationChange={vi.fn()}
        staff
      />,
    );
    expect(container.querySelectorAll('.resume-template-tile__thumb')).toHaveLength(20);
    expect(container.querySelectorAll('.resume-template-tile__staff-dot')).toHaveLength(8);
    fireEvent.click(screen.getByRole('button', { name: /Swiss Grid/ }));
    expect(onTemplateChange).toHaveBeenCalledWith('swiss');
  });

  it('ResumeExportDialog runs ATS pre-flight checks and toggles blind contact redaction', () => {
    render(
      <ToastProvider>
        <ResumeExportDialog
          open
          onClose={vi.fn()}
          title="Ada Systems CV"
          mapping={BASE_MAPPING}
          pages={1}
          pageTarget={1}
          isDirty={false}
          isGuest={false}
          readOnly={false}
          exporting={false}
          exportingDocx={false}
          storageExporting={false}
          onSave={vi.fn()}
          onExportPdf={vi.fn()}
          onExportDocx={vi.fn()}
          onExportStorage={vi.fn()}
        />
      </ToastProvider>,
    );

    expect(screen.getByText(/ATS check: 5\/5 checks passed/)).toBeTruthy();
    expect(screen.getByText(/ada@example\.com/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Hide contact details' }));
    expect(screen.queryByText(/ada@example\.com/)).toBeNull();
    expect(screen.getAllByText('Redacts your contact details')).toHaveLength(2);
  });

  it('ResumeExportDialog exports PDF under the chosen filename, and not at all when the save fails', async () => {
    const onExportPdf = vi.fn();
    const onSave = vi.fn(async () => false);
    const props = {
      open: true,
      onClose: vi.fn(),
      title: 'Ada Systems CV',
      mapping: BASE_MAPPING,
      pages: 1,
      pageTarget: 1,
      isGuest: false,
      readOnly: false,
      exporting: false,
      exportingDocx: false,
      storageExporting: false,
      onSave,
      onExportPdf,
      onExportDocx: vi.fn(),
      onExportStorage: vi.fn(),
    };
    const { rerender } = render(
      <ToastProvider>
        <ResumeExportDialog {...props} isDirty={false} />
      </ToastProvider>,
    );
    fireEvent.change(screen.getByLabelText('Export filename'), {
      target: { value: 'Ada Peña — Stripe' },
    });
    expect(screen.getByText('Saves as Ada-Peña-Stripe.pdf / .docx')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Selectable PDF/ }));
    await waitFor(() =>
      expect(onExportPdf).toHaveBeenCalledWith('Ada-Peña-Stripe', { redactContact: false }),
    );

    onExportPdf.mockClear();
    rerender(
      <ToastProvider>
        <ResumeExportDialog {...props} isDirty />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Selectable PDF/ }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(await screen.findByText(/nothing was exported/)).toBeTruthy();
    expect(onExportPdf).not.toHaveBeenCalled();
  });

  it('does not preview a dropped file until a key is available', async () => {
    const { getResumeAiRoute, previewResumeFile } = await import('./data/resumesApi');
    vi.mocked(getResumeAiRoute).mockResolvedValueOnce({
      ok: true,
      data: { available: false, source: 'none', provider: '', model: '', staff: false },
    });
    const openSettings = vi.fn();
    render(
      <ResumeUpdateDialog
        open
        onClose={vi.fn()}
        onOpenSettings={openSettings}
        currentTitle="CV"
        initialFile={new File(['cv'], 'resume.pdf')}
        currentMapping={BASE_MAPPING}
        onApplyMerge={vi.fn()}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Connect AI key' }));
    expect(openSettings).toHaveBeenCalledOnce();
    expect(previewResumeFile).not.toHaveBeenCalled();
    expect(document.querySelector('input[type="file"]')).toBeNull();
  });

  it('does not offer to merge an incomplete AI preview', async () => {
    const { previewResumeFile } = await import('./data/resumesApi');
    vi.mocked(previewResumeFile).mockResolvedValueOnce({
      ok: true,
      data: {
        title: 'CV',
        originalFilename: 'resume.pdf',
        contentType: 'application/pdf',
        parseMode: 'basic',
        parseError: 'Could not parse experience',
        mapping: BASE_MAPPING,
      },
    });
    render(
      <ResumeUpdateDialog
        open
        onClose={vi.fn()}
        onOpenSettings={vi.fn()}
        currentTitle="CV"
        initialFile={new File(['cv'], 'resume.pdf')}
        currentMapping={BASE_MAPPING}
        onApplyMerge={vi.fn()}
      />,
    );
    expect(await screen.findByText('Could not parse experience')).toBeTruthy();
    expect(screen.queryByText(/Detected changes/)).toBeNull();
  });

  it('ResumeUpdateDialog parses incoming JSON Resume and merges selected sections', async () => {
    const onApplyMerge = vi.fn();
    render(
      <ResumeUpdateDialog
        open
        onClose={vi.fn()}
        currentTitle="Ada Systems CV"
        currentMapping={BASE_MAPPING}
        onOpenSettings={vi.fn()}
        onApplyMerge={onApplyMerge}
      />,
    );

    await screen.findByRole('button', { name: 'Choose updated résumé file' });
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const jsonFile = new File(
      [
        JSON.stringify({
          basics: {
            name: 'Ada Lovelace',
            label: 'Principal Architect',
            summary: 'Updated principal summary.',
          },
          skills: [{ name: 'Backend', keywords: ['Go', 'Rust'] }],
        }),
      ],
      'updated.resume.json',
      { type: 'application/json' },
    );
    Object.defineProperty(jsonFile, 'text', {
      value: async () =>
        JSON.stringify({
          basics: {
            name: 'Ada Lovelace',
            label: 'Principal Architect',
            summary: 'Updated principal summary.',
          },
          skills: [{ name: 'Backend', keywords: ['Go', 'Rust'] }],
        }),
    });

    fireEvent.change(fileInput, { target: { files: [jsonFile] } });
    await waitFor(() => expect(screen.getByText(/Detected changes/)).toBeTruthy());

    // A section the file lacks is offered as "Not in file" and never wipes the résumé's own.
    expect(screen.getAllByText('Not in file').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Merge selected sections' }));
    expect(onApplyMerge).toHaveBeenCalledWith(
      expect.objectContaining({
        summary: 'Updated principal summary.',
        experience: BASE_MAPPING.experience,
      }),
      'updated.resume.json',
    );
  });

  it('ResumeSnapshotDiffDialog shows section changes and supports branching to a new slot', () => {
    const onBranchToSlot = vi.fn();
    const snap = {
      id: 's1',
      label: 'Before edit',
      kind: 'manual' as const,
      createdAt: '2026-11-15T12:00:00.000Z',
      title: 'Ada CV',
      mapping: { ...BASE_MAPPING, summary: 'Older summary' },
    };

    render(
      <ResumeSnapshotDiffDialog
        open
        onClose={vi.fn()}
        snapshot={snap}
        currentTitle="Ada CV"
        currentMapping={BASE_MAPPING}
        readOnly={false}
        canBranch
        onRestore={vi.fn()}
        onBranchToSlot={onBranchToSlot}
      />,
    );

    expect(screen.getByText('Section changes (1)')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Branch to new slot' }));
    expect(onBranchToSlot).toHaveBeenCalledWith(snap);
  });

  it('ReviewPanel Impact Quantifier Workbench detects unquantified bullets and applies user metrics', () => {
    const setMapping = vi.fn();
    render(
      <ReviewPanel
        mapping={BASE_MAPPING}
        readOnly={false}
        setMapping={setMapping}
        onJump={vi.fn()}
        onToast={vi.fn()}
      />,
    );

    // The quantifier is a closed section: its summary counts the bullets without numbers.
    fireEvent.click(screen.getByRole('button', { name: /^Impact quantifier/ }));
    expect(screen.getByTestId('impact-quantifier-workbench')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '6 hrs/wk per engineer' }));
    fireEvent.click(screen.getByRole('button', { name: /Apply metric/ }));
    expect(setMapping).toHaveBeenCalledWith(
      expect.objectContaining({
        experience: [
          expect.objectContaining({
            bullets: [
              expect.anything(),
              expect.objectContaining({
                text: expect.stringContaining('saving 6 hrs/wk per engineer'),
              }),
            ],
          }),
        ],
      }),
    );
  });

  it('StudioStage toggles Compare changes diff view when a tailored draft is open', () => {
    render(
      <ToastProvider>
        <StudioStage
          mapping={BASE_MAPPING}
          title="Ada CV"
          readOnly={false}
          resetKey="r1"
          draft={{
            label: 'Tailored for Stripe',
            origin: 'ai',
            session: 1,
            edited: false,
            mapping: {
              ...BASE_MAPPING,
              summary: 'Tailored principal summary for Stripe payments.',
            },
          }}
          draftBusy={false}
          canSaveDraft
          keywords={['Go', 'Kafka']}
          onLensChange={vi.fn()}
          onChange={vi.fn()}
          onDraftChange={vi.fn()}
          onApplyDraft={vi.fn()}
          onSaveDraft={vi.fn()}
          onDiscardDraft={vi.fn()}
          onOpenPanel={vi.fn()}
          onOpenFind={vi.fn()}
          onSelectSection={vi.fn()}
          onPagesChange={vi.fn()}
        />
      </ToastProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Compare changes/ }));
    expect(screen.getByTestId('studio-stage-diff')).toBeTruthy();
    expect(screen.getByText('Base summary')).toBeTruthy();
    expect(screen.getByText('Staff engineer building low-latency data pipelines.')).toBeTruthy();
  });
});
