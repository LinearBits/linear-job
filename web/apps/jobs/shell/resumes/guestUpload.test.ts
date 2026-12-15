/**
 * @vitest-environment happy-dom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createGuestResumeFromFile } from './guestUpload';

const mockPreviewResumeMapping = vi.hoisted(() => vi.fn());
const mockCreateGuestResume = vi.hoisted(() => vi.fn());
const mockDeleteGuestResume = vi.hoisted(() => vi.fn());
const mockSaveGuestResumeFile = vi.hoisted(() => vi.fn());
const mockLocalResumeToApi = vi.hoisted(() => vi.fn());
const mockEmptyResumeMapping = vi.hoisted(() =>
  vi.fn(() => ({
    contact: { name: '', email: '', phone: '', location: '', links: [] },
    summary: '',
    skills: [],
    experience: [],
    projects: [],
    education: [],
    certifications: [],
  })),
);

vi.mock('./data/resumesApi', () => ({
  previewResumeMapping: (...args: unknown[]) => mockPreviewResumeMapping(...args),
}));

vi.mock('@jobs/store/guestPersistence', () => ({
  createGuestResume: (...args: unknown[]) => mockCreateGuestResume(...args),
  deleteGuestResume: (...args: unknown[]) => mockDeleteGuestResume(...args),
  emptyResumeMapping: () => mockEmptyResumeMapping(),
  localResumeToApi: (...args: unknown[]) => mockLocalResumeToApi(...args),
  saveGuestResumeFile: (...args: unknown[]) => mockSaveGuestResumeFile(...args),
}));

describe('createGuestResumeFromFile', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCreateGuestResume.mockReturnValue({
      id: 'local-1',
      title: 'Ahmed_Abdelmaaboud_Go',
      originalFilename: 'Ahmed_Abdelmaaboud_Go.pdf',
      contentType: 'application/pdf',
      mapping: { summary: 'Platform engineer', skills: [{ name: 'Go' }] },
      isPublic: false,
      createdAt: '2026-07-28T00:00:00.000Z',
      updatedAt: '2026-07-28T00:00:00.000Z',
    });
    mockLocalResumeToApi.mockImplementation((resume) => ({
      ...resume,
      ownerProfileId: '',
    }));
    mockSaveGuestResumeFile.mockResolvedValue(undefined);
  });

  it('seeds the local mapping from preview parse', async () => {
    mockPreviewResumeMapping.mockResolvedValue({
      ok: true,
      preview: {
        title: 'Ahmed_Abdelmaaboud_Go',
        originalFilename: 'Ahmed_Abdelmaaboud_Go.pdf',
        contentType: 'application/pdf',
        mapping: {
          contact: { name: 'Ahmed', email: 'a@example.com', phone: '', location: '', links: [] },
          summary: 'Go engineer',
          skills: [{ name: 'Go', category: '', tags: [], weight: 1 }],
          experience: [],
          projects: [],
          education: [],
          certifications: [],
        },
        parseMode: 'basic',
      },
    });

    const file = new File(['%PDF'], 'Ahmed_Abdelmaaboud_Go.pdf', { type: 'application/pdf' });
    const resume = await createGuestResumeFromFile(file);

    expect(mockPreviewResumeMapping).toHaveBeenCalledWith(file, {
      title: 'Ahmed_Abdelmaaboud_Go',
    });
    expect(mockCreateGuestResume).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Ahmed_Abdelmaaboud_Go',
        mapping: expect.objectContaining({ summary: 'Go engineer' }),
        parseMode: 'basic',
        parseStatus: 'ready',
      }),
    );
    expect(mockSaveGuestResumeFile).toHaveBeenCalledWith('local-1', file);
    expect(resume.parseMode).toBe('basic');
    expect(resume.parseStatus).toBe('ready');
  });

  it('keeps an empty mapping when preview fails but still stores the file', async () => {
    mockPreviewResumeMapping.mockResolvedValue({ ok: false, error: 'Network error' });
    const empty = mockEmptyResumeMapping();
    mockCreateGuestResume.mockReturnValue({
      id: 'local-2',
      title: 'resume',
      originalFilename: 'resume.pdf',
      contentType: 'application/pdf',
      mapping: empty,
      isPublic: false,
      createdAt: '2026-07-28T00:00:00.000Z',
      updatedAt: '2026-07-28T00:00:00.000Z',
    });

    const file = new File(['%PDF'], 'resume.pdf', { type: 'application/pdf' });
    const resume = await createGuestResumeFromFile(file);

    expect(mockCreateGuestResume).toHaveBeenCalledWith(expect.objectContaining({ mapping: empty }));
    expect(mockSaveGuestResumeFile).toHaveBeenCalled();
    expect(resume.parseMode).toBeUndefined();
  });

  it('uses an explicit title for pasted-text guest imports', async () => {
    mockPreviewResumeMapping.mockResolvedValue({
      ok: true,
      preview: {
        title: 'Imported profile',
        originalFilename: 'linkedin-profile.txt',
        contentType: 'text/plain',
        mapping: mockEmptyResumeMapping(),
        parseMode: 'basic',
      },
    });

    await createGuestResumeFromFile(
      new File(['Profile text'], 'linkedin-profile.txt', { type: 'text/plain' }),
      { title: 'Imported profile' },
    );

    expect(mockPreviewResumeMapping).toHaveBeenCalledWith(expect.any(File), {
      title: 'Imported profile',
    });
    expect(mockCreateGuestResume).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Imported profile',
        originalFilename: 'linkedin-profile.txt',
      }),
    );
  });

  it('persists actionable parser failure metadata with the local draft', async () => {
    mockPreviewResumeMapping.mockResolvedValue({
      ok: true,
      preview: {
        title: 'resume',
        originalFilename: 'resume.pdf',
        contentType: 'application/pdf',
        mapping: mockEmptyResumeMapping(),
        parseMode: 'basic',
        parseError: 'encrypted',
        parseErrorCode: 'encrypted_file',
      },
    });

    const resume = await createGuestResumeFromFile(
      new File(['%PDF'], 'resume.pdf', { type: 'application/pdf' }),
    );

    expect(mockCreateGuestResume).toHaveBeenCalledWith(
      expect.objectContaining({
        parseMode: 'basic',
        parseStatus: 'failed',
        parseError: 'Remove the password or export an unprotected copy, then upload it again.',
      }),
    );
    expect(resume.parseStatus).toBe('failed');
    expect(resume.parseError).toMatch(/Remove the password/);
  });
});
