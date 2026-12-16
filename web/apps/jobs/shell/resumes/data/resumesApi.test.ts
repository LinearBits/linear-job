import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isOpenAIKeyError } from '../formatResumeAiError';

vi.mock('@linearbits/shared/api/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@linearbits/shared/api/config')>()),
  apiServerHttpBase: () => 'https://api.example.test',
}));

const download = vi.hoisted(() => ({ triggerDownload: vi.fn() }));
vi.mock('@jobs/shell/hub/resume-lab/applicantKitExport', () => download);

import {
  acceptParseProposal,
  createResumeFromMapping,
  uploadResume,
  customizeResume,
  deleteResume,
  dismissParseProposal,
  downloadResumeExport,
  exportFileStem,
  exportResumeToStorage,
  exportResumeVariantToStorage,
  getResumeVectorStatus,
  listDeletedResumesResult,
  polishResume,
  processResume,
  RESUME_NETWORK_ERROR,
  RESUME_TIMEOUT_ERROR,
  restoreResume,
  type ResumeMapping,
} from './resumesApi';

describe('resume request failures in plain words', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('rejects basic, failed, or still-processing responses as unfinished imports', async () => {
    const request = vi.spyOn(globalThis, 'fetch');
    const file = new File(['sample'], 'resume.txt');
    for (const partial of [
      { parseMode: 'basic' },
      { parseStatus: 'processing' },
      { parseError: 'Provider refused' },
      { mapping: null },
    ]) {
      request.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'r1',
            parseMode: 'ai',
            parseStatus: 'ready',
            mapping: { summary: 'sample' },
            ...partial,
          }),
          { status: 201 },
        ),
      );
      await expect(uploadResume(file)).resolves.toMatchObject({
        ok: false,
        code: 'resume_ai_parse_failed',
      });
    }
  });

  it('passes through a rejected key and saves manual drafts without a multipart request', async () => {
    const request = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Connect a key', code: 'resume_ai_key_required' }), {
          status: 403,
        }),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'draft' }), { status: 201 }));
    await expect(uploadResume(new File(['sample'], 'cv.txt'))).resolves.toMatchObject({
      ok: false,
      code: 'resume_ai_key_required',
    });
    const mapping = { summary: 'Manual draft' } as ResumeMapping;
    await expect(createResumeFromMapping({ title: 'Manual', mapping })).resolves.toMatchObject({
      ok: true,
      resume: { id: 'draft' },
    });
    expect(request).toHaveBeenLastCalledWith(
      'https://api.example.test/api/resumes/drafts',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ title: 'Manual', mapping, isPublic: false }),
      }),
    );
  });

  it('says the server could not be reached instead of "Network error"', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(getResumeVectorStatus('r1')).resolves.toMatchObject({
      ok: false,
      error: RESUME_NETWORK_ERROR,
    });
  });

  it('says an AI call timed out instead of blaming the network', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(
      new DOMException('The operation timed out.', 'TimeoutError'),
    );
    await expect(polishResume('r1')).resolves.toMatchObject({
      ok: false,
      error: RESUME_TIMEOUT_ERROR,
    });
  });

  it('passes a 503 through so a missing AI key still opens the connect-AI dialog', async () => {
    const notConfigured =
      'AI is not configured. Add your own AI provider key in Settings → AI to use AI résumé tools.';
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: notConfigured }), { status: 503 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'resume processing is busy; retry shortly' }), {
          status: 503,
        }),
      )
      .mockResolvedValueOnce(new Response('<html>Bad gateway</html>', { status: 502 }));
    const ai = await polishResume('r1');
    expect(ai).toMatchObject({ ok: false, error: notConfigured, status: 503 });
    expect(isOpenAIKeyError(ai.ok ? '' : ai.error)).toBe(true);
    await expect(polishResume('r1')).resolves.toMatchObject({
      error: 'resume processing is busy; retry shortly',
    });
    const proxy = await polishResume('r1');
    expect(proxy.ok ? '' : proxy.error).not.toMatch(/html|502/i);
  });

  it('hides internal 5xx notes but keeps 4xx messages and the status', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'query failed' }), { status: 500 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Add your AI key first.' }), { status: 403 }),
      );
    const server = await polishResume('r1');
    expect(server).toMatchObject({ ok: false, status: 500 });
    expect(server.ok ? '' : server.error).not.toContain('query failed');
    await expect(polishResume('r1')).resolves.toMatchObject({
      ok: false,
      error: 'Add your AI key first.',
      status: 403,
    });
  });
});

describe('server résumé exports', () => {
  // The shared helper holds the object URL long enough for a large PDF to save.
  it('saves the file through the shared download helper', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('%PDF-1.7', { status: 200 }));
    await expect(downloadResumeExport('r1', 'pdf', 'Ada Lovelace.pdf')).resolves.toEqual({
      ok: true,
    });
    expect(download.triggerDownload).toHaveBeenCalledWith(expect.any(Blob), 'Ada-Lovelace.pdf');
  });
});

describe('exportFileStem', () => {
  it('keeps letters in any script and joins words with hyphens like the Markdown export', () => {
    expect(exportFileStem('Zoë Ångström — Backend', 'pdf')).toBe('Zoë-Ångström-Backend');
    expect(exportFileStem('Zoe\u0308 CV.pdf', 'pdf')).toBe('Zoë-CV');
    expect(exportFileStem('  ***  ', 'docx')).toBe('resume');
  });
});

describe('resume storage exports', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('uses credentialed POST requests and returns a credential-free receipt', async () => {
    const receipt = {
      provider: 's3',
      filename: 'Senior_Engineer_abc123.docx',
      contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      size: 4096,
      remoteId: 'etag',
      path: 'private-resumes/Senior_Engineer_abc123.docx',
      uploadedAt: '2026-07-21T12:00:00Z',
    };
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            ...receipt,
            credentials: { refreshToken: 'must-not-reach-callers' },
            secretAccessKey: 'must-not-reach-callers',
          }),
          { status: 201 },
        ),
      ),
    );

    await expect(exportResumeToStorage('resume/id', 'docx')).resolves.toEqual({
      ok: true,
      data: receipt,
    });
    await expect(exportResumeVariantToStorage('resume/id', 'variant/id', 'pdf')).resolves.toEqual({
      ok: true,
      data: receipt,
    });

    expect(fetchMock.mock.calls).toEqual([
      [
        'https://api.example.test/api/resumes/resume%2Fid/export-to-storage',
        expect.objectContaining({
          method: 'POST',
          credentials: 'include',
          body: JSON.stringify({ format: 'docx' }),
          signal: expect.any(AbortSignal),
        }),
      ],
      [
        'https://api.example.test/api/resumes/resume%2Fid/variants/variant%2Fid/export-to-storage',
        expect.objectContaining({
          method: 'POST',
          credentials: 'include',
          body: JSON.stringify({ format: 'pdf' }),
          signal: expect.any(AbortSignal),
        }),
      ],
    ]);
  });

  it('preserves the safe server error for a missing active destination', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: 'active storage connection required' }), {
        status: 409,
      }),
    );

    await expect(exportResumeToStorage('resume-id')).resolves.toEqual({
      ok: false,
      error: 'active storage connection required',
      status: 409,
    });
  });
});

describe('resume processing', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('starts owner-scoped processing with a credentialed POST', async () => {
    const processing = { id: 'resume/id', parseStatus: 'processing' };
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify(processing), { status: 202 }));

    await expect(processResume('resume/id')).resolves.toEqual({ ok: true, resume: processing });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.example.test/api/resumes/resume%2Fid/process',
      expect.objectContaining({ method: 'POST', credentials: 'include' }),
    );
  });
});

describe('parse proposals', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  const mapping = {
    contact: { name: 'Ada', email: '', phone: '', location: '', links: [] },
    summary: '',
    skills: [],
    experience: [],
    projects: [],
    education: [],
    certifications: [],
  } satisfies ResumeMapping;

  const createdAt = '2026-11-17T10:00:00.123456Z';

  it('accepts with the reviewed mapping, the expected version and the reviewed reading', async () => {
    const accepted = { id: 'resume/id', mappingVersion: 8 };
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify(accepted), { status: 200 }));

    await expect(acceptParseProposal('resume/id', mapping, 7, createdAt)).resolves.toEqual({
      ok: true,
      data: accepted,
    });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.example.test/api/resumes/resume%2Fid/parse-proposal/accept',
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        body: JSON.stringify({ mapping, expectedVersion: 7, proposalCreatedAt: createdAt }),
      }),
    );
  });

  it('reports a stale version as a 409', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: 'résumé changed' }), { status: 409 }),
    );
    await expect(acceptParseProposal('resume/id', mapping, 7, createdAt)).resolves.toMatchObject({
      ok: false,
      error: 'résumé changed',
      status: 409,
    });
  });

  it('dismisses the reviewed reading with a credentialed POST', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ id: 'resume/id' }), { status: 200 }));
    await expect(dismissParseProposal('resume/id', createdAt)).resolves.toEqual({
      ok: true,
      data: { id: 'resume/id' },
    });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.example.test/api/resumes/resume%2Fid/parse-proposal/dismiss',
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        body: JSON.stringify({ proposalCreatedAt: createdAt }),
      }),
    );
  });

  it('never calls the server for a guest draft', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    await expect(acceptParseProposal('local-abc', mapping, 1, createdAt)).resolves.toMatchObject({
      ok: false,
    });
    await expect(dismissParseProposal('local-abc', createdAt)).resolves.toMatchObject({
      ok: false,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('resume customization drafts', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('sends the exact edited mapping when saving a draft variant', async () => {
    const mapping: ResumeMapping = {
      contact: { name: 'Ada', email: '', phone: '', location: '', links: [] },
      summary: 'Edited directly on the canvas',
      skills: [],
      experience: [],
      projects: [],
      education: [],
      certifications: [],
      presentation: { accentColor: '#dc2626', headerAlignment: 'right' },
    };
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          resumeId: 'resume/id',
          focus: 'go',
          targetRole: '',
          mode: 'rules',
          mapping,
        }),
        { status: 200 },
      ),
    );

    await expect(
      customizeResume('resume/id', { focus: 'go', mode: 'rules', save: true, mapping }),
    ).resolves.toEqual({
      ok: true,
      result: expect.objectContaining({ mapping }),
    });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.example.test/api/resumes/resume/id/customize',
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        body: JSON.stringify({ focus: 'go', mode: 'rules', save: true, mapping }),
      }),
    );
  });
});

describe('deleting and restoring a résumé', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('deletes, lists and restores with credentialed requests', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, restorableUntil: '2026-12-18T00:00:00Z' })),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ resumes: null })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'r 1', title: 'CV' })));

    await expect(deleteResume('r 1')).resolves.toBe(true);
    await expect(listDeletedResumesResult()).resolves.toEqual({
      ok: true,
      data: { resumes: [], retentionDays: 30 },
    });
    await expect(restoreResume('r 1')).resolves.toMatchObject({ ok: true, data: { id: 'r 1' } });

    const calls = fetchMock.mock.calls.map(([url, init]) => [String(url), init?.method ?? 'GET']);
    expect(calls).toEqual([
      ['https://api.example.test/api/resumes/r%201', 'DELETE'],
      ['https://api.example.test/api/resumes/deleted', 'GET'],
      ['https://api.example.test/api/resumes/r%201/restore', 'POST'],
    ]);
    for (const [, init] of fetchMock.mock.calls) expect(init?.credentials).toBe('include');
  });

  it('keeps the limit code so the page can say why a restore did not fit', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({ error: 'You already have four résumés.', code: 'resume_limit_reached' }),
        { status: 409 },
      ),
    );
    await expect(restoreResume('r1')).resolves.toMatchObject({
      ok: false,
      code: 'resume_limit_reached',
      status: 409,
    });
  });

  it('never calls the server for a guest draft', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    await expect(restoreResume('local-1')).resolves.toMatchObject({ ok: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
