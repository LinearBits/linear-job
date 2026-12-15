import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  companyLogoSrc,
  decideEmployerVerification,
  deleteCompanyBoard,
  fetchJobsKpis,
  fetchWorkerStatus,
  hideModeratedJob,
  listCompanyBoards,
  listExtensionTokens,
  listModeratedJobs,
  listOutbox,
  resolveEmailApply,
  restoreModeratedJob,
  retryOutboxItem,
  addCompanyBoard,
  setCompanyPolling,
  startJobsPoll,
  updateIngestSource,
  getIngestSettings,
  getSourceStats,
  updateIngestSettings,
} from './jobsAdminApi';

type Call = { url: string; method: string; body: unknown };

function serve(status: number, body: unknown) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      });
      if (status === 204) return new Response(null, { status });
      return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });
    }),
  );
  return calls;
}

const KPIS = {
  generatedAt: '2026-11-10T12:00:00Z',
  catalog: {
    boards: 3,
    pollEnabledBoards: 2,
    pollFailedBoards: 0,
    visibleJobs: 40,
    newJobs24h: 4,
    hiddenNotIT: 2,
    hiddenByOperator: 0,
    keptByOperator: 1,
    unclassified: 0,
    pollStaleMinutes: null,
  },
  byRole: { ai: 10 },
  candidates: {},
  employers: {},
  credits: {},
  outbox: {},
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('jobs admin API', () => {
  it('reads the KPI document and keeps a null poll age as "never polled"', async () => {
    const calls = serve(200, KPIS);
    const res = await fetchJobsKpis();
    expect(calls[0]!.url).toMatch(/\/api\/jobs\/admin\/kpis$/);
    expect(res.ok && res.data.catalog.pollStaleMinutes).toBeNull();
    expect(res.ok && res.data.byRole).toEqual({ ai: 10 });
  });

  it('refuses a KPI body missing a section instead of rendering zeros', async () => {
    serve(200, { catalog: KPIS.catalog });
    const res = await fetchJobsKpis();
    expect(res.ok).toBe(false);
  });

  it('passes the admin-required error through', async () => {
    serve(403, { error: 'admin required' });
    expect(await fetchJobsKpis()).toEqual({ ok: false, status: 403, error: 'admin required' });
  });

  it('reads worker loops, an empty registry included', async () => {
    serve(200, { loops: null });
    expect(await fetchWorkerStatus()).toMatchObject({ ok: true, data: [] });
  });

  it('pages the moderation queue with the reason, search and window in the query', async () => {
    const calls = serve(200, { jobs: [{ id: 'j1' }], total: 51, limit: 50, offset: 50 });
    const res = await listModeratedJobs({ reason: 'all', q: ' acme ', limit: 50, offset: 50 });
    const url = new URL(calls[0]!.url);
    expect(url.pathname).toBe('/api/jobs/admin/moderation');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      reason: 'all',
      q: 'acme',
      limit: '50',
      offset: '50',
    });
    expect(res).toMatchObject({ ok: true, data: { items: [{ id: 'j1' }], total: 51, offset: 50 } });
  });

  it('refuses a page body without its rows array', async () => {
    serve(200, { total: 3 });
    expect(
      (await listModeratedJobs({ reason: 'not_it_role', q: '', limit: 50, offset: 0 })).ok,
    ).toBe(false);
  });

  it('restores under the chosen category and hides with no body', async () => {
    const calls = serve(200, { ok: true });
    expect((await restoreModeratedJob('job/1', 'backend')).ok).toBe(true);
    expect(calls[0]).toMatchObject({ method: 'POST', body: { roleCategory: 'backend' } });
    expect(calls[0]!.url).toMatch(/\/api\/jobs\/admin\/moderation\/job%2F1\/restore$/);
    await hideModeratedJob('job-2');
    expect(calls[1]).toMatchObject({ method: 'POST', body: undefined });
    expect(calls[1]!.url).toMatch(/\/moderation\/job-2\/hide$/);
  });

  it('treats a write without ok:true as a failed write', async () => {
    serve(200, {});
    expect((await hideModeratedJob('job-2')).ok).toBe(false);
  });

  it('lists one outbox kind and retries through its kind-scoped route', async () => {
    const calls = serve(200, { kind: 'forward', items: [], total: 0, limit: 50, offset: 0 });
    await listOutbox({ kind: 'forward', limit: 50, offset: 0 });
    expect(new URL(calls[0]!.url).searchParams.get('kind')).toBe('forward');
    const retry = serve(200, { ok: true });
    await retryOutboxItem('notification', '42');
    expect(retry[0]!.url).toMatch(/\/api\/jobs\/admin\/outbox\/notification\/42\/retry$/);
  });

  it('resolves an email application with a trimmed note and only a real provider id', async () => {
    const calls = serve(200, {
      operationId: 'op-1',
      applicationId: 'a-1',
      resolution: 'confirmed_not_sent',
      applicationState: 'saved',
      creditsBalance: 3,
      alreadyResolved: false,
    });
    const res = await resolveEmailApply('op-1', {
      resolution: 'confirmed_not_sent',
      providerId: '  ',
      note: '  bounced at the provider ',
    });
    expect(calls[0]!.url).toMatch(/\/api\/jobs\/email-apply-operations\/op-1\/resolve$/);
    expect(calls[0]!.body).toEqual({
      resolution: 'confirmed_not_sent',
      note: 'bounced at the provider',
    });
    expect(res).toMatchObject({ ok: true, data: { applicationState: 'saved', creditsBalance: 3 } });
  });

  it('asks for every key, revoked ones included, only when told to', async () => {
    const calls = serve(200, { tokens: [], total: 0, limit: 50, offset: 0 });
    await listExtensionTokens({ profileId: '', active: true, limit: 50, offset: 0 });
    await listExtensionTokens({ profileId: 'p-1', active: false, limit: 50, offset: 0 });
    expect(new URL(calls[0]!.url).searchParams.has('active')).toBe(false);
    expect(Object.fromEntries(new URL(calls[1]!.url).searchParams)).toMatchObject({
      active: 'false',
      profileId: 'p-1',
    });
  });

  it('approves or rejects a manual verification through the employer route', async () => {
    const calls = serve(200, { status: 'rejected' });
    const res = await decideEmployerVerification('org-1', false);
    expect(calls[0]).toMatchObject({ method: 'POST', body: { approved: false } });
    expect(calls[0]!.url).toMatch(
      /\/api\/employer\/organizations\/org-1\/manual-verification\/approve$/,
    );
    expect(res).toMatchObject({ ok: true, data: { status: 'rejected' } });
  });

  it('adds a board through the upsert and unwraps the company', async () => {
    const calls = serve(201, { company: { id: 'c-1', name: 'Acme' } });
    const res = await addCompanyBoard({
      name: ' Acme ',
      atsProvider: 'lever',
      boardToken: ' acme ',
      careersUrl: '',
    });
    expect(calls[0]!.body).toEqual({
      name: 'Acme',
      atsProvider: 'lever',
      boardToken: 'acme',
      careersUrl: '',
    });
    expect(res).toMatchObject({ ok: true, data: { id: 'c-1' } });
  });

  it('patches polling, deletes with a 204, and refuses a company list that is not an array', async () => {
    const patch = serve(200, { company: { id: 'c-1', pollEnabled: false } });
    expect((await setCompanyPolling('c-1', false)).ok).toBe(true);
    expect(patch[0]).toMatchObject({ method: 'PATCH', body: { pollEnabled: false } });
    serve(204, null);
    expect((await deleteCompanyBoard('c-1')).ok).toBe(true);
    serve(200, { companies: [] });
    expect(await listCompanyBoards()).toMatchObject({ ok: false });
    serve(200, [{ id: 'c-1' }]);
    expect(await listCompanyBoards()).toMatchObject({ ok: true, data: [{ id: 'c-1' }] });
  });

  it('reports a running poll as a 409 the caller can word', async () => {
    serve(409, { error: 'a poll is already running' });
    expect(await startJobsPoll()).toEqual({
      ok: false,
      status: 409,
      error: 'a poll is already running',
    });
  });

  it('sends only the source fields being changed', async () => {
    const calls = serve(200, { updated: true });
    await updateIngestSource('remoteok', { fetchCap: 80 });
    expect(calls[0]).toMatchObject({ method: 'PATCH', body: { fetchCap: 80 } });
  });

  it('sends a feed interval change', async () => {
    const calls = serve(200, { updated: true });
    await updateIngestSource('remotive', { pollIntervalMinutes: 360 });
    expect(calls[0]).toMatchObject({ method: 'PATCH', body: { pollIntervalMinutes: 360 } });
  });

  it('reads source stats defensively', async () => {
    serve(200, {
      sources: [
        {
          source: 'greenhouse',
          boards: 3,
          activeJobs: 12,
          new24h: 'x',
          lastNewAt: '2026-11-10T00:00:00Z',
        },
        { boards: 1 },
      ],
      discoveredBy: { simplify_newgrad: 4, bad: 'x' },
      categories: [{ category: 'backend', activeJobs: 9 }, { nope: true }],
      totals: { source: 'all', activeJobs: 12 },
      generatedAt: '2026-11-10T12:00:00Z',
    });
    const res = await getSourceStats();
    expect(res).toMatchObject({
      ok: true,
      data: {
        sources: [{ source: 'greenhouse', boards: 3, activeJobs: 12, new24h: 0 }],
        discoveredBy: { simplify_newgrad: 4, bad: 0 },
        categories: [{ category: 'backend', activeJobs: 9 }],
        totals: { source: 'all', activeJobs: 12, boards: 0, lastNewAt: null },
      },
    });
    serve(200, { sources: 'nope' });
    expect(await getSourceStats()).toMatchObject({ ok: false });
  });

  it('reads and writes the ingest policy', async () => {
    serve(200, {
      market: 'global',
      roleCategories: ['backend', 'nope', 'ai'],
      autoDiscoverBoards: true,
      techOnly: true,
      ingestEnabled: false,
    });
    expect(await getIngestSettings()).toMatchObject({
      ok: true,
      data: { market: 'global', roleCategories: ['backend', 'ai'], ingestEnabled: false },
    });
    const calls = serve(200, { market: 'us', roleCategories: ['data'], autoDiscoverBoards: false });
    const res = await updateIngestSettings({ market: 'us', roleCategories: ['data'] });
    expect(calls[0]).toMatchObject({
      method: 'PUT',
      body: { market: 'us', roleCategories: ['data'] },
    });
    expect(calls[0]!.url).toMatch(/\/api\/jobs\/admin\/ingest-settings$/);
    expect(res).toMatchObject({ ok: true, data: { market: 'us', autoDiscoverBoards: false } });
    serve(200, { market: 'mars' });
    expect(await getIngestSettings()).toMatchObject({ ok: false });
  });

  it('resolves self-hosted logos against the API and drops anything else', () => {
    expect(companyLogoSrc('https://cdn.example.com/a.png')).toBe('https://cdn.example.com/a.png');
    expect(companyLogoSrc('/api/jobs/companies/c-1/logo')).toMatch(
      /^https?:\/\/.+\/api\/jobs\/companies\/c-1\/logo$/,
    );
    expect(companyLogoSrc('data:image/svg+xml,<svg/>')).toBeUndefined();
    expect(companyLogoSrc('')).toBeUndefined();
  });
});
