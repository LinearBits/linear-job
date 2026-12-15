/**
 * @vitest-environment happy-dom
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Resume } from './data/resumesApi';
import { uploadResume } from './data/resumesApi';
import { createGuestResumeFromFile } from './guestUpload';
import { PasteProfileImport, pastedProfileTitle } from './PasteProfileImport';

vi.mock('./data/resumesApi', () => ({
  uploadResume: vi.fn(),
}));

vi.mock('./guestUpload', () => ({
  createGuestResumeFromFile: vi.fn(),
}));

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
  parseMode: 'basic',
  createdAt: '2026-07-21T00:00:00.000Z',
  updatedAt: '2026-07-21T00:00:00.000Z',
} satisfies Resume;

const PROFILE_TEXT =
  'Ada Lovelace\nPlatform engineer building reliable distributed systems and developer tools.';

const ensureSignedIn = vi.fn(async () => 'guest-1');

function renderImport(useLocal = false, onImported = vi.fn()) {
  render(
    <PasteProfileImport
      useLocal={useLocal}
      onImported={onImported}
      onOpenSettings={vi.fn()}
      onClose={vi.fn()}
      ensureSignedIn={ensureSignedIn}
    />,
  );
  fireEvent.change(screen.getByRole('textbox', { name: 'Profile text to import' }), {
    target: { value: PROFILE_TEXT },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Import' }));
  return onImported;
}

describe('PasteProfileImport', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('sends guest text through anonymous preview and source persistence', async () => {
    vi.mocked(createGuestResumeFromFile).mockResolvedValue(importedResume);
    const onImported = renderImport(true);

    await waitFor(() => expect(createGuestResumeFromFile).toHaveBeenCalledOnce());
    const [file, options] = vi.mocked(createGuestResumeFromFile).mock.calls[0]!;
    expect(file.name).toBe('linkedin-profile.txt');
    expect(file.type).toBe('text/plain');
    await expect(file.text()).resolves.toBe(PROFILE_TEXT);
    expect(options).toEqual({ title: 'Ada Lovelace' });
    expect(onImported).toHaveBeenCalledWith(importedResume);
    expect(uploadResume).not.toHaveBeenCalled();
    // The guest preview parser needs a session cookie, so one must be minted
    // before the on-device draft is created — otherwise the mapping is silent-empty.
    expect(ensureSignedIn).toHaveBeenCalled();
    expect(ensureSignedIn.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(createGuestResumeFromFile).mock.invocationCallOrder[0]!,
    );
  });

  it('uploads signed-in pasted text without sending Python parser selections', async () => {
    vi.mocked(uploadResume).mockResolvedValue({ ok: true, resume: importedResume });
    const onImported = renderImport(false);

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

  it('counts down to the minimum length before Import enables', () => {
    render(<PasteProfileImport onImported={vi.fn()} onOpenSettings={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByText('40 more characters needed')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Import' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
});
