import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Resume } from '../data/resumesApi';
import {
  blankSource,
  copySourceOf,
  createOwnedResume,
  LIMIT_REACHED_COPY,
} from './createOwnedResume';

const guest = vi.hoisted(() => ({
  createGuestResume: vi.fn(),
  localResumeToApi: vi.fn(),
  emptyResumeMapping: () => ({
    contact: { name: '', email: '', phone: '', location: '', links: [] },
    summary: '',
    skills: [],
    experience: [],
    projects: [],
    education: [],
    certifications: [],
  }),
}));
const api = vi.hoisted(() => ({ createResumeFromMapping: vi.fn() }));

vi.mock('@jobs/store/guestPersistence', () => guest);
vi.mock('../data/resumesApi', () => api);

const resume = {
  id: 'resume-1',
  title: 'Platform engineer',
  originalFilename: 'cv.pdf',
  contentType: '',
  mapping: guest.emptyResumeMapping(),
} as unknown as Resume;

describe('createOwnedResume', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keeps a guest copy on this device', async () => {
    guest.createGuestResume.mockReturnValue({ id: 'local-1' });
    guest.localResumeToApi.mockReturnValue({ id: 'local-1', title: 'copy' });

    const res = await createOwnedResume(copySourceOf(resume), true, 'failed');

    expect(res).toEqual({ ok: true, resume: { id: 'local-1', title: 'copy' } });
    expect(guest.createGuestResume).toHaveBeenCalledWith({
      title: 'Platform engineer (my copy)',
      originalFilename: 'cv.pdf',
      contentType: 'application/octet-stream',
      mapping: resume.mapping,
      isPublic: false,
    });
    expect(api.createResumeFromMapping).not.toHaveBeenCalled();
  });

  it('creates a signed-in blank résumé in the account', async () => {
    api.createResumeFromMapping.mockResolvedValue({ ok: true, resume });

    await expect(createOwnedResume(blankSource(), false, 'failed')).resolves.toEqual({
      ok: true,
      resume,
    });
    expect(api.createResumeFromMapping).toHaveBeenCalledWith({
      title: 'Untitled résumé',
      mapping: expect.objectContaining({ summary: '', experience: [], templateId: 'modern' }),
    });
  });

  it('explains the source limit and falls back to the caller’s message otherwise', async () => {
    guest.createGuestResume.mockImplementationOnce(() => {
      throw new Error('resume_limit_reached');
    });
    await expect(createOwnedResume(blankSource(), true, 'failed')).resolves.toEqual({
      ok: false,
      error: LIMIT_REACHED_COPY,
    });

    guest.createGuestResume.mockImplementationOnce(() => {
      throw new Error('quota');
    });
    await expect(createOwnedResume(blankSource(), true, 'failed')).resolves.toEqual({
      ok: false,
      error: 'failed',
    });
  });
});
