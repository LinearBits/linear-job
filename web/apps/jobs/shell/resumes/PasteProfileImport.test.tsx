/**
 * @vitest-environment happy-dom
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Resume } from './data/resumesApi';
import { getResumeAiRoute, uploadResume } from './data/resumesApi';
import { PasteProfileImport, pastedProfileTitle } from './PasteProfileImport';

vi.mock('./data/resumesApi', () => ({
  uploadResume: vi.fn(),
  getResumeAiRoute: vi.fn(),
}));

const auth = vi.hoisted(() => ({ userId: 'member', isAnonymous: false }));
vi.mock('@/platform/session/authContext', () => ({ useAuthOptional: () => auth }));

const importedResume = {
  id: 'local-resume-1',
  ownerProfileId: '',
  title: 'Imported profile',
  originalFilename: 'linkedin-profile.txt',
  contentType: 'text/plain',
  mapping: {
    contact: { name: 'Ada', email: '', phone: '', location: '', links: [] },
    summary: 'Platform engineer',
    skills: [],
    experience: [],
    projects: [],
    education: [],
    certifications: [],
  },
  isPublic: false,
  parseStatus: 'ready',
  parseMode: 'ai',
  createdAt: '2026-07-21T00:00:00.000Z',
  updatedAt: '2026-07-21T00:00:00.000Z',
} satisfies Resume;

const PROFILE_TEXT =
  'Ada Lovelace\nPlatform engineer building reliable distributed systems and developer tools.';

function renderImport() {
  const onImported = vi.fn();
  render(<PasteProfileImport onImported={onImported} onOpenSettings={vi.fn()} onClose={vi.fn()} />);
  return onImported;
}

describe('PasteProfileImport', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.isAnonymous = false;
    vi.mocked(getResumeAiRoute).mockResolvedValue({
      ok: true,
      data: { available: true, source: 'byok', provider: 'openai', model: 'test', staff: false },
    });
  });

  it('requires sign-in before accepting pasted text', () => {
    auth.isAnonymous = true;
    renderImport();
    expect(screen.getByRole('heading', { name: 'Sign in to import a résumé' })).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(uploadResume).not.toHaveBeenCalled();
    expect(getResumeAiRoute).not.toHaveBeenCalled();
  });

  it('uploads signed-in pasted text without sending Python parser selections', async () => {
    vi.mocked(uploadResume).mockResolvedValue({ ok: true, resume: importedResume });
    const onImported = renderImport();
    fireEvent.change(await screen.findByRole('textbox', { name: 'Profile text to import' }), {
      target: { value: PROFILE_TEXT },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));

    await waitFor(() => expect(uploadResume).toHaveBeenCalledOnce());
    const [file, options] = vi.mocked(uploadResume).mock.calls[0]!;
    expect(file.name).toBe('linkedin-profile.txt');
    expect(options).toEqual({ title: 'Ada Lovelace' });
    expect(onImported).toHaveBeenCalledWith(importedResume);
  });

  it('titles the import after a short opening line and falls back otherwise', () => {
    expect(pastedProfileTitle('\n  Jordan Rivera  \nBackend engineer')).toBe('Jordan Rivera');
    expect(pastedProfileTitle('jordan@example.com\nBackend engineer')).toBe('Pasted profile');
    expect(pastedProfileTitle('x'.repeat(80))).toBe('Pasted profile');
  });

  it('counts down to the minimum length before Import enables', async () => {
    render(<PasteProfileImport onImported={vi.fn()} onOpenSettings={vi.fn()} onClose={vi.fn()} />);
    expect(await screen.findByText('40 more characters needed')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Import' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
});
