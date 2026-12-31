/**
 * @vitest-environment happy-dom
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StandaloneRoot } from './StandaloneRoot';

describe('StandaloneRoot (Linear Jobs)', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('mounts the /jobs shell cleanly on standalone origins without host imports', async () => {
    window.history.replaceState(null, '', '/jobs/search');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/api/config')) {
        return new Response(
          JSON.stringify({
            featureFlags: { jobs: true, jobs_resumes: true, tech: true },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/auth/me')) {
        return new Response(JSON.stringify({ user: null }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    render(<StandaloneRoot />);
    expect(document.getElementById('root') ?? document.body).toBeTruthy();
    expect(
      await screen.findByRole('navigation', { name: 'Jobs' }, { timeout: 15_000 }),
    ).toBeTruthy();
    expect(fetchSpy).toHaveBeenCalled();
  }, 20_000);
});
