/**
 * @vitest-environment happy-dom
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastProvider } from '@linearbits/shell-kit/chrome/ToastProvider';
import { StandaloneSiteConfigProvider as SiteConfigProvider } from '@linearbits/shell-kit/config/siteConfigContext';
import { createAppRuntime } from '@linearbits/shell-kit/runtime/createAppRuntime';
import { RuntimeProvider } from '@linearbits/shell-kit/runtime/RuntimeContext';
import { useAuth } from '@linearbits/shell-kit/session/authContext';
import { closeAuthDialog } from '@linearbits/shell-kit/session/authDialogStore';
import { readSignedInHint, writeSignedInHint } from '@linearbits/shell-kit/session/signedInHint';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { BrowserRouter, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SITE_CONFIG } from './lib/siteConfig';
import { sanitizeNavigationTarget } from './lib/navigation/appRoute';
import { StandaloneAuthProvider, StandaloneRoot, WorkspaceContextBridge } from './StandaloneRoot';
import { useWorkspaceNavigation } from './store/workspace/useWorkspace';

function renderWithStandaloneAuth(fetchImpl: typeof fetch, initialPath = '/jobs/search') {
  window.history.replaceState(null, '', initialPath);
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(fetchImpl);
  const runtime = createAppRuntime();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  function Probe() {
    const auth = useAuth();
    const nav = useWorkspaceNavigation();
    const loc = useLocation();
    const [ensured, setEnsured] = useState<string>('unset');
    const [googleErr, setGoogleErr] = useState<string>('none');
    const [githubErr, setGithubErr] = useState<string>('none');
    const [navResults, setNavResults] = useState<string>('');

    useEffect(() => {
      if (typeof window !== 'undefined') {
        (
          window as unknown as {
            __triggerEnsureSignedIn?: () => void;
            __triggerOAuth?: () => void;
            __triggerNavChecks?: () => void;
          }
        ).__triggerEnsureSignedIn = () => {
          void auth.ensureSignedInAccount().then((id) => setEnsured(String(id)));
        };
        (
          window as unknown as {
            __triggerOAuth?: () => void;
          }
        ).__triggerOAuth = () => {
          setGoogleErr(auth.startGoogleSignIn().error ?? 'ok');
          setGithubErr(auth.startGitHubSignIn().error ?? 'ok');
        };
        (
          window as unknown as {
            __triggerNavChecks?: () => void;
          }
        ).__triggerNavChecks = () => {
          const jsOk = Boolean(nav.navigateToAppUrl('javascript:alert(1)'));
          const protoRelOk = Boolean(nav.navigateToAppUrl('//evil.example/steal'));
          const jobsOk = Boolean(nav.navigateToAppUrl('/jobs/applications'));
          setNavResults(`js=${jsOk};proto=${protoRelOk};jobs=${jobsOk}`);
        };
      }
    }, [auth, nav]);

    return (
      <div>
        <div data-testid="auth-state">
          {JSON.stringify({
            loading: auth.loading,
            userId: auth.userId,
            email: auth.profile?.email ?? null,
            isAnonymous: auth.isAnonymous,
            impersonating: auth.impersonating,
            impersonatorEmail: auth.impersonatorEmail,
            providersLoading: auth.providersLoading,
            googleStart: auth.providers.google.start_url,
            githubStart: auth.providers.github.start_url,
            googleEnabled: auth.providers.google.enabled,
            githubEnabled: auth.providers.github.enabled,
          })}
        </div>
        <div data-testid="ensured">{ensured}</div>
        <div data-testid="oauth-results">{`google=${googleErr};github=${githubErr}`}</div>
        <div data-testid="nav-results">{navResults}</div>
        <div data-testid="pathname">{loc.pathname}</div>
      </div>
    );
  }

  render(
    <RuntimeProvider runtime={runtime}>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <SiteConfigProvider scope="jobs" defaults={DEFAULT_SITE_CONFIG}>
            <StandaloneAuthProvider>
              <BrowserRouter>
                <WorkspaceContextBridge>
                  <Probe />
                </WorkspaceContextBridge>
              </BrowserRouter>
            </StandaloneAuthProvider>
          </SiteConfigProvider>
        </ToastProvider>
      </QueryClientProvider>
    </RuntimeProvider>,
  );

  return { fetchSpy };
}

describe('StandaloneRoot (Linear Jobs)', () => {
  afterEach(() => {
    closeAuthDialog({ signedIn: false });
    cleanup();
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('mounts the /jobs shell cleanly on standalone origins without host imports', async () => {
    window.history.replaceState(null, '', '/jobs/search');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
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

  it('hydrates flat Core /api/auth/me profile payloads including impersonation metadata', async () => {
    renderWithStandaloneAuth(async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/api/auth/me')) {
        return new Response(
          JSON.stringify({
            id: 'prof-42',
            email: 'ada@example.com',
            is_anonymous: false,
            impersonating: true,
            impersonator_email: 'ops@linearbits.com',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/auth/providers')) {
        return new Response(
          JSON.stringify({
            google: { enabled: true, start_url: '/api/auth/google/start' },
            github: { enabled: true, start_url: '/api/auth/github/start' },
            phone: { enabled: false, channels: [] },
            wallet: { enabled: false },
            signup: { enabled: true },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    await waitFor(() => {
      const state = JSON.parse(screen.getByTestId('auth-state').textContent ?? '{}');
      expect(state.loading).toBe(false);
      expect(state.userId).toBe('prof-42');
      expect(state.email).toBe('ada@example.com');
      expect(state.isAnonymous).toBe(false);
      expect(state.impersonating).toBe(true);
      expect(state.impersonatorEmail).toBe('ops@linearbits.com');
    });
    expect(readSignedInHint()).toBe(false);
  });

  it('treats 204 No Content from /api/auth/me as signed out and clears stale hints', async () => {
    writeSignedInHint(true, 'stale-user');
    expect(readSignedInHint()).toBe(true);

    renderWithStandaloneAuth(async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/api/auth/me')) {
        return new Response(null, { status: 204 });
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    await waitFor(() => {
      const state = JSON.parse(screen.getByTestId('auth-state').textContent ?? '{}');
      expect(state.loading).toBe(false);
      expect(state.userId).toBeNull();
      expect(state.isAnonymous).toBe(true);
    });
    expect(readSignedInHint()).toBe(false);
  });

  it('routes OAuth start URLs through Core /api/auth/{google,github}/start and opens sign-in dialog on ensureSignedInAccount', async () => {
    let signedIn = false;
    const assignSpy = vi.spyOn(window.location, 'assign').mockImplementation(() => {});

    renderWithStandaloneAuth(async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/api/auth/me')) {
        if (!signedIn) {
          return new Response(null, { status: 204 });
        }
        return new Response(
          JSON.stringify({ id: 'user-77', email: 'grace@example.com', is_anonymous: false }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/auth/login')) {
        signedIn = true;
        return new Response(JSON.stringify({ profile_id: 'user-77' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/auth/providers')) {
        return new Response(
          JSON.stringify({
            google: { enabled: true, start_url: '/api/auth/google/start' },
            github: { enabled: true, start_url: '/api/auth/github/start' },
            phone: { enabled: false, channels: [] },
            wallet: { enabled: false },
            signup: { enabled: true },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    await waitFor(() => {
      const state = JSON.parse(screen.getByTestId('auth-state').textContent ?? '{}');
      expect(state.loading).toBe(false);
      expect(state.providersLoading).toBe(false);
      expect(state.googleEnabled).toBe(true);
    });

    act(() => {
      (window as unknown as { __triggerOAuth: () => void }).__triggerOAuth();
    });
    await waitFor(() => {
      expect(screen.getByTestId('oauth-results').textContent).toBe('google=ok;github=ok');
    });
    expect(assignSpy).toHaveBeenCalledTimes(2);
    expect(assignSpy.mock.calls[0]?.[0]).toContain('/api/auth/google/start');
    expect(assignSpy.mock.calls[1]?.[0]).toContain('/api/auth/github/start');

    act(() => {
      (window as unknown as { __triggerEnsureSignedIn: () => void }).__triggerEnsureSignedIn();
    });
    const identifierInput = await screen.findByPlaceholderText('alex@example.com');
    const passwordInput = screen.getByPlaceholderText('••••••••');
    fireEvent.change(identifierInput, { target: { value: 'grace@example.com' } });
    fireEvent.change(passwordInput, { target: { value: 'secret-pass' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => {
      expect(screen.getByTestId('ensured').textContent).toBe('user-77');
    });
  });

  it('rejects unsafe javascript: and //evil.example URLs in navigateToAppUrl', async () => {
    const assignSpy = vi.spyOn(window.location, 'assign').mockImplementation(() => {});

    renderWithStandaloneAuth(async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/api/auth/me')) {
        return new Response(null, { status: 204 });
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    await waitFor(() => {
      const state = JSON.parse(screen.getByTestId('auth-state').textContent ?? '{}');
      expect(state.loading).toBe(false);
    });

    act(() => {
      (window as unknown as { __triggerNavChecks: () => void }).__triggerNavChecks();
    });
    await waitFor(() => {
      expect(screen.getByTestId('nav-results').textContent).toBe('js=false;proto=false;jobs=true');
      expect(screen.getByTestId('pathname').textContent).toBe('/jobs/applications');
    });
    expect(assignSpy).not.toHaveBeenCalled();
    expect(sanitizeNavigationTarget('javascript:alert(1)')).toBeNull();
    expect(sanitizeNavigationTarget('//evil.example/phish')).toBeNull();
    expect(sanitizeNavigationTarget('https://linearbits.com/pricing')).toEqual({
      kind: 'external',
      url: 'https://linearbits.com/pricing',
    });
  });

  it('mounts JobsPublicPage for extension legal/support pages and shared resume links', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/api/auth/me')) {
        return new Response(null, { status: 204 });
      }
      if (url.includes('/api/public/resumes/demo-slug')) {
        return new Response(
          JSON.stringify({
            resume: {
              title: 'Demo Shared Resume',
              updatedAt: '2026-12-01T00:00:00Z',
              mapping: {
                template: 'classic',
                contact: {
                  fullName: 'Ada Lovelace',
                  name: 'Ada Lovelace',
                  email: 'ada@example.com',
                },
                summary: 'Systems engineer',
                experience: [],
                projects: [],
                education: [],
                skills: [],
                certifications: [],
                customSections: [],
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    window.history.replaceState(null, '', '/jobs/legal/browser-extension-privacy');
    const first = render(<StandaloneRoot />);
    expect(
      await screen.findByRole('heading', { name: 'Browser extension privacy policy' }),
    ).toBeTruthy();
    first.unmount();

    window.history.replaceState(null, '', '/jobs/support/browser-extension');
    const second = render(<StandaloneRoot />);
    expect(await screen.findByRole('heading', { name: 'Browser extension support' })).toBeTruthy();
    second.unmount();

    window.history.replaceState(null, '', '/jobs/r/demo-slug');
    render(<StandaloneRoot />);
    expect(await screen.findByText(/Shared with LinearBits/)).toBeTruthy();
  });
});
