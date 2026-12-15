/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  getResumeShare: vi.fn(),
  setResumeShare: vi.fn(),
  translateResume: vi.fn(),
  fetchSharedResume: vi.fn(),
  shareUrl: (slug: string) => `https://app.test/jobs/r/${slug}`,
  TRANSLATE_LANGUAGES: [
    { code: 'es', label: 'Spanish' },
    { code: 'fr', label: 'French' },
  ],
}));
vi.mock('./resumeShareApi', () => api);
const exportApi = vi.hoisted(() => ({
  downloadResumeVariantExport: vi.fn(async () => ({ ok: true })),
}));
vi.mock('../data/resumesApi', () => exportApi);
vi.mock('../ResumeTemplate', () => ({
  ResumeTemplate: ({ mapping }: { mapping: { summary: string } }) => (
    <article>{mapping.summary}</article>
  ),
}));

import { onResumeVariantSaved } from '../data/resumeVariantSaved';
import { ResumeShareDialog } from './ResumeShareDialog';
import { ResumeTranslateDialog } from './ResumeTranslateDialog';
import { PublicResumeView } from './PublicResumePage';

describe('résumé share and translate', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  it('turns the share link on and shows it with its views', async () => {
    api.getResumeShare.mockResolvedValue({ enabled: false, views: 0 });
    api.setResumeShare.mockResolvedValue({
      enabled: true,
      slug: 'abc123def4',
      path: '/jobs/r/abc123def4',
      views: 3,
    });
    render(<ResumeShareDialog resumeId="r1" onClose={vi.fn()} />);
    const toggle = await screen.findByRole('switch', { name: 'Anyone with the link can view' });
    fireEvent.click(toggle);
    await waitFor(() => expect(api.setResumeShare).toHaveBeenCalledWith('r1', true, false));
    expect((screen.getByLabelText('Link to your résumé') as HTMLInputElement).value).toBe(
      'https://app.test/jobs/r/abc123def4',
    );
    expect(screen.getByText(/Opened 3 times/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open' }).getAttribute('href')).toBe(
      'https://app.test/jobs/r/abc123def4?preview=1',
    );
    fireEvent.click(screen.getByRole('button', { name: /Make a new link/ }));
    expect(api.setResumeShare).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Make the new link' }));
    await waitFor(() => expect(api.setResumeShare).toHaveBeenLastCalledWith('r1', true, true));
    expect(await screen.findByText('New link ready. The old one no longer works.')).toBeTruthy();
  });

  it('retries a link that failed to load, and announces a copy', async () => {
    api.getResumeShare.mockRejectedValueOnce(new Error('Network error'));
    api.getResumeShare.mockResolvedValueOnce({ enabled: true, slug: 'abc123def4', views: 0 });
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<ResumeShareDialog resumeId="r1" onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Copy' }));
    expect(await screen.findByText('Link copied.')).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith('https://app.test/jobs/r/abc123def4');
  });

  it('translates into a saved copy and offers downloads', async () => {
    api.translateResume.mockResolvedValue({ variant: { id: 'v9' }, language: 'French' });
    const saved = vi.fn();
    const stop = onResumeVariantSaved(saved);
    render(<ResumeTranslateDialog resumeId="r1" resumeTitle="Main" onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'fr' } });
    fireEvent.click(screen.getByRole('button', { name: 'Translate' }));
    expect(await screen.findByText(/“French translation”/)).toBeTruthy();
    // The studio's Tailor panel lists the copy without a reload.
    expect(saved).toHaveBeenCalledWith('r1', { id: 'v9' });
    stop();
    fireEvent.click(screen.getByRole('button', { name: 'Download PDF' }));
    await waitFor(() =>
      expect(exportApi.downloadResumeVariantExport).toHaveBeenCalledWith(
        'r1',
        'v9',
        'pdf',
        'Main (French)',
      ),
    );
  });

  it('keeps accented résumé titles in the translated file name', async () => {
    api.translateResume.mockResolvedValue({ variant: { id: 'v9' }, language: 'Spanish' });
    render(
      <ResumeTranslateDialog resumeId="r1" resumeTitle="Résumé — Ana Peña!" onClose={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Translate' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Download Word' }));
    await waitFor(() =>
      expect(exportApi.downloadResumeVariantExport).toHaveBeenCalledWith(
        'r1',
        'v9',
        'docx',
        'Résumé Ana Peña (Spanish)',
      ),
    );
  });

  it('renders a shared résumé, and a plain notice for a dead link', async () => {
    api.fetchSharedResume.mockResolvedValueOnce({
      title: 'Main',
      mapping: { contact: { name: 'Ada King' }, summary: 'Backend engineer.' },
      updatedAt: '2026-11-15T00:00:00Z',
    });
    const view = (slug: string, preview = false) =>
      render(<PublicResumeView slug={slug} preview={preview} />);
    view('abc123def4');
    expect(await screen.findByText('Backend engineer.')).toBeTruthy();
    expect(api.fetchSharedResume).toHaveBeenCalledWith(
      'abc123def4',
      false,
      expect.any(AbortSignal),
    );
    cleanup();
    api.fetchSharedResume.mockResolvedValueOnce(null);
    view('zzzzzzzzzz', true);
    expect(await screen.findByText('This link is not active')).toBeTruthy();
    expect(api.fetchSharedResume).toHaveBeenLastCalledWith(
      'zzzzzzzzzz',
      true,
      expect.any(AbortSignal),
    );
  });

  it.each([
    ['a new link', 'zzzzzzzzzz', true],
    ['the same link without preview', 'abc123def4', false],
  ] as const)('clears the previous résumé immediately for %s', async (_label, slug, preview) => {
    api.fetchSharedResume.mockResolvedValueOnce({
      title: 'Main',
      mapping: { contact: { name: 'Ada King' }, summary: 'Backend engineer.' },
      updatedAt: '2026-11-15T00:00:00Z',
    });
    api.fetchSharedResume.mockImplementationOnce(() => new Promise(() => {}));
    const { rerender } = render(
      <main>
        <PublicResumeView slug="abc123def4" preview />
      </main>,
    );

    expect(await screen.findByRole('heading', { name: 'Ada King' })).toBeTruthy();
    // The title follows the heading in an effect; under load it can land a tick later.
    await waitFor(() => expect(document.title).toContain('Ada King'));
    rerender(
      <main>
        <PublicResumeView slug={slug} preview={preview} />
      </main>,
    );

    expect(screen.queryByText('Backend engineer.')).toBeNull();
    expect(document.title).not.toContain('Ada King');
    expect(screen.getByText('Loading résumé…')).toBeTruthy();
    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(api.fetchSharedResume).toHaveBeenLastCalledWith(slug, preview, expect.any(AbortSignal));
  });
});
