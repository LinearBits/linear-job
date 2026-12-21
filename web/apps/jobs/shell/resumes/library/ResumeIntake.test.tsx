/**
 * @vitest-environment happy-dom
 */
import { createRef } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetResumeFormatCatalogCacheForTests } from '../useResumeFormats';
import { ResumeIntake } from './ResumeIntake';

const api = vi.hoisted(() => ({
  getResumeAiRoute: vi.fn(),
  listResumeFormats: vi.fn(),
  uploadResume: vi.fn(),
}));

vi.mock('../data/resumesApi', () => api);
vi.mock('@/platform/session/authContext', () => ({
  useAuthOptional: () => ({ userId: 'member', isAnonymous: false }),
}));

const DEGRADED_CATALOG = {
  available: false,
  source: 'go',
  maxUploadBytes: 2 * 1024 * 1024,
  formats: [
    { id: 'pdf', label: 'PDF', extensions: ['.pdf'], mimeTypes: ['application/pdf'], maxBytes: 0 },
    {
      id: 'docx',
      label: 'DOCX',
      extensions: ['.docx'],
      mimeTypes: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
      maxBytes: 0,
    },
    { id: 'txt', label: 'TXT', extensions: ['.txt'], mimeTypes: ['text/plain'], maxBytes: 0 },
    {
      id: 'markdown',
      label: 'Markdown',
      extensions: ['.md', '.markdown'],
      mimeTypes: ['text/markdown'],
      maxBytes: 0,
    },
  ],
};

function renderIntake(overrides: Partial<Parameters<typeof ResumeIntake>[0]> = {}) {
  const props = {
    inputRef: createRef<HTMLInputElement>(),
    onUploaded: vi.fn(),
    onOpenSettings: vi.fn(),
    onPasteText: vi.fn(),
    disabled: false,
    atLimit: false,
    ...overrides,
  };
  render(<ResumeIntake {...props} />);
  return props;
}

describe('ResumeIntake', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    resetResumeFormatCatalogCacheForTests();
    api.getResumeAiRoute.mockResolvedValue({ ok: true, data: { available: true, source: 'byok' } });
    api.listResumeFormats.mockResolvedValue(DEGRADED_CATALOG);
  });

  it('keeps structured import available while prompting to connect a key for PDF uploads', async () => {
    api.getResumeAiRoute.mockResolvedValueOnce({
      ok: true,
      data: { available: false, source: 'none' },
    });
    const props = renderIntake();
    const connect = await screen.findByRole('button', { name: 'Connect AI key' });
    const fileInput = screen.getByLabelText('Upload résumé file') as HTMLInputElement;
    fireEvent.change(fileInput, {
      target: { files: [new File(['cv'], 'cv.pdf', { type: 'application/pdf' })] },
    });
    expect(props.onOpenSettings).toHaveBeenCalled();
    fireEvent.click(connect);
    expect(props.onOpenSettings).toHaveBeenCalledTimes(2);
    expect(api.uploadResume).not.toHaveBeenCalled();
  });

  it('fails closed on a route error and retries for an eligible platform key', async () => {
    api.getResumeAiRoute
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ ok: true, data: { available: true, source: 'platform' } });
    renderIntake();
    const retry = await screen.findByRole('button', { name: 'Try again' });
    fireEvent.click(retry);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull());
    expect(await screen.findByLabelText('Upload résumé file')).toBeTruthy();
  });

  it('states the honest size limit and offers paste as the secondary path', async () => {
    const props = renderIntake();

    expect(
      await screen.findByText(
        'PDF, DOCX, TXT, Markdown, JSON · up to 2MB · private by default · parsed with your AI provider',
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Paste text instead' }));
    expect(props.onPasteText).toHaveBeenCalledOnce();
  });

  it('does not render Python parser selection UI', async () => {
    renderIntake();

    await screen.findByText(
      'PDF, DOCX, TXT, Markdown, JSON · up to 2MB · private by default · parsed with your AI provider',
    );
    expect(screen.queryByRole('button', { name: /Advanced parsing/ })).toBeNull();
    expect(document.body.textContent).not.toMatch(/python|spacy|spark nlp|document reader/i);
  });

  it('uploads a chosen file and hands the résumé back', async () => {
    const resume = { id: 'resume-1', title: 'Uploaded' };
    api.uploadResume.mockResolvedValue({ ok: true, resume });
    const props = renderIntake();
    await screen.findByText(
      'PDF, DOCX, TXT, Markdown, JSON · up to 2MB · private by default · parsed with your AI provider',
    );
    await waitFor(() =>
      expect(screen.queryByText('Checking your AI provider…')).toBeNull(),
    );

    fireEvent.change(screen.getByLabelText('Upload résumé file'), {
      target: { files: [new File(['%PDF'], 'cv.pdf', { type: 'application/pdf' })] },
    });

    await waitFor(() => expect(props.onUploaded).toHaveBeenCalledWith(resume));
    expect(api.uploadResume).toHaveBeenCalledWith(expect.any(File));
  });

  it('names the failure and gives the scanned-PDF next step when a PDF has no text', async () => {
    api.uploadResume.mockResolvedValue({ ok: false, error: 'no text', code: 'no_text' });
    const props = renderIntake();
    await screen.findByText(
      'PDF, DOCX, TXT, Markdown, JSON · up to 2MB · private by default · parsed with your AI provider',
    );
    await waitFor(() =>
      expect(screen.queryByText('Checking your AI provider…')).toBeNull(),
    );

    fireEvent.change(screen.getByLabelText('Upload résumé file'), {
      target: { files: [new File(['%PDF'], 'scan.pdf', { type: 'application/pdf' })] },
    });

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('No readable text found.');
    expect(alert.textContent).toContain('scanned PDF');
    expect(props.onUploaded).not.toHaveBeenCalled();
  });

  it('size-checks JSON imports too, and says how big the file is', async () => {
    renderIntake();
    await screen.findByText(
      'PDF, DOCX, TXT, Markdown, JSON · up to 2MB · private by default · parsed with your AI provider',
    );
    const big = new File(['{}'], 'cv.json', { type: 'application/json' });
    Object.defineProperty(big, 'size', { value: 3 * 1024 * 1024 });

    fireEvent.change(screen.getByLabelText('Upload résumé file'), { target: { files: [big] } });

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('This file is 3MB. Résumé files must be 2MB or smaller');
    expect(api.uploadResume).not.toHaveBeenCalled();
  });

  it('names every type it really takes when a file is refused', async () => {
    renderIntake();
    await screen.findByText(
      'PDF, DOCX, TXT, Markdown, JSON · up to 2MB · private by default · parsed with your AI provider',
    );
    const input = screen.getByLabelText('Upload résumé file') as HTMLInputElement;
    expect(input.accept.split(',')).toEqual(
      expect.arrayContaining(['.pdf', '.docx', '.txt', '.md', '.markdown', '.json']),
    );

    fireEvent.change(input, {
      target: { files: [new File(['x'], 'photo.png', { type: 'image/png' })] },
    });

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Choose a PDF, DOCX, TXT, Markdown, or JSON résumé.');
    expect(api.uploadResume).not.toHaveBeenCalled();
  });

  it('sends a Markdown résumé to the reader like any other file', async () => {
    api.uploadResume.mockResolvedValue({ ok: true, resume: { id: 'r1' } });
    const props = renderIntake();
    await screen.findByText(/parsed with your AI provider/);
    fireEvent.change(screen.getByLabelText('Upload résumé file'), {
      target: { files: [new File(['# Ada'], 'ada.md', { type: 'text/markdown' })] },
    });
    await waitFor(() => expect(props.onUploaded).toHaveBeenCalledWith({ id: 'r1' }));
    expect(api.uploadResume).toHaveBeenCalledTimes(1);
  });

  it('explains the limit instead of offering an upload when four résumés are saved', () => {
    renderIntake({ atLimit: true });

    expect(screen.getByText('4 of 4 résumés saved')).toBeTruthy();
    expect((screen.getByLabelText('Upload résumé file') as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Choose a file' })).toBeNull();
  });
});
