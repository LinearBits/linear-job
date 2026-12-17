import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  decideEmployerVerification,
  fetchJobsKpis,
  listExtensionTokens,
  listOutbox,
  resolveEmailApply,
  retryOutboxItem,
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
  candidates: { applications: 42, applications7d: 6, resumes: 19, activeExtensionTokens: 4 },
  employers: {
    organizations: 3,
    verified: 2,
    manualPending: 1,
    publishedPostings: 5,
    submissions7d: 2,
  },
  credits: { spent30d: 10, granted30d: 30 },
  outbox: {
    notificationPending: 0,
    notificationDead: 0,
    forwardPending: 0,
    forwardStuck: 0,
    emailApplyNeedsReview: 0,
  },
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('jobs admin API', () => {
  it('reads the KPI document', async () => {
    const calls = serve(200, KPIS);
    const res = await fetchJobsKpis();
    expect(calls[0]!.url).toMatch(/\/api\/jobs\/admin\/kpis$/);
    expect(res.ok && res.data.candidates.applications).toBe(42);
  });

  it('refuses a KPI body missing a section instead of rendering zeros', async () => {
    serve(200, { candidates: KPIS.candidates });
    const res = await fetchJobsKpis();
    expect(res.ok).toBe(false);
  });

  it('passes the admin-required error through', async () => {
    serve(403, { error: 'admin required' });
    expect(await fetchJobsKpis()).toEqual({ ok: false, status: 403, error: 'admin required' });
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
});
