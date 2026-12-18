import { describe, expect, it } from 'vitest';
import { http, HttpResponse, useMswServer } from '@test/msw';

useMswServer(
  http.get('https://msw.linearbits.test/api/jobs/ping', () =>
    HttpResponse.json({ ok: true, suite: 'jobs' }),
  ),
);

describe('MSW test server (Jobs pilot)', () => {
  it('intercepts Jobs API calls cleanly', async () => {
    const res = await fetch('https://msw.linearbits.test/api/jobs/ping');
    expect(res.ok).toBe(true);
    expect(await res.json()).toEqual({ ok: true, suite: 'jobs' });
  });
});
