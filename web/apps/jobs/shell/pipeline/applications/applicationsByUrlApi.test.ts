/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const platformFetchResult = vi.hoisted(() => vi.fn());
vi.mock('@jobs/platform/api/platformClient', () => ({ platformFetchResult }));

import {
  companyFromUrl,
  linearBitsJobId,
  parseHttpUrl,
  upsertApplicationByUrl,
} from './applicationsByUrlApi';

const JOB_ID = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e';

describe('applicationsByUrlApi', () => {
  afterEach(() => platformFetchResult.mockReset());

  it('recognizes our own job links and bare ids, in any legacy form', () => {
    const origin = window.location.origin;
    expect(linearBitsJobId(JOB_ID)).toBe(JOB_ID);
    expect(linearBitsJobId(`${origin}/jobs/search?job=${JOB_ID}`)).toBe(JOB_ID);
    expect(linearBitsJobId(`${origin}/jobs/board?job=${JOB_ID.toUpperCase()}`)).toBe(JOB_ID);
    expect(linearBitsJobId(`${origin}/jobs/${JOB_ID}`)).toBe(JOB_ID);
    expect(linearBitsJobId(`https://boards.greenhouse.io/acme/jobs/${JOB_ID}`)).toBeNull();
    expect(linearBitsJobId('not a link')).toBeNull();

    // The www and bare host of one site are the same site (an export from either imports).
    const { protocol, host } = window.location;
    const twin = host.startsWith('www.') ? host.slice(4) : `www.${host}`;
    expect(linearBitsJobId(`${protocol}//${twin}/jobs/search?job=${JOB_ID}`)).toBe(JOB_ID);
    expect(linearBitsJobId(`${protocol}//other.${host}/jobs/search?job=${JOB_ID}`)).toBeNull();
  });

  it('accepts http(s) links with or without a scheme and rejects everything else', () => {
    expect(parseHttpUrl('jobs.lever.co/acme/123')?.toString()).toBe(
      'https://jobs.lever.co/acme/123',
    );
    expect(parseHttpUrl('javascript:alert(1)')).toBeNull();
    expect(parseHttpUrl('hello')).toBeNull();
  });

  it('guesses the company from the ATS tenant or the host', () => {
    expect(companyFromUrl(new URL('https://boards.greenhouse.io/data-dog/jobs/1'))).toBe(
      'Data Dog',
    );
    expect(companyFromUrl(new URL('https://careers.stripe.com/jobs/1'))).toBe('Stripe');
  });

  it('saves by URL and returns the server application', async () => {
    platformFetchResult.mockResolvedValue({
      ok: true,
      status: 200,
      data: { application: { id: 'app-1' }, created: false },
    });

    const result = await upsertApplicationByUrl({
      url: 'https://jobs.lever.co/acme/1',
      title: ' Staff Engineer ',
      company: 'Acme',
    });

    expect(result).toEqual({ ok: true, data: { id: 'app-1' }, created: false });
    const [path, init] = platformFetchResult.mock.calls[0]!;
    expect(path).toBe('/api/jobs/applications/by-url');
    expect(JSON.parse(String(init.body))).toEqual({
      url: 'https://jobs.lever.co/acme/1',
      title: 'Staff Engineer',
      company: 'Acme',
      status: 'saved',
    });
  });

  it('reports the server’s refusal as it is, not as a missing feature', async () => {
    platformFetchResult.mockResolvedValue({ ok: false, status: 404, error: 'resume not found' });

    const result = await upsertApplicationByUrl({
      url: 'https://x.io/1',
      title: 'A',
      company: 'B',
    });

    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.error).toBe('resume not found');
  });
});
