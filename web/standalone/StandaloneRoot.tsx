import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { configureExtensionStorageTarget } from '@linearbits/shell-kit/persistence/moduleState';
import { serviceApiUrl } from '@linearbits/shared/api';
import { publicAppUrl } from '@linearbits/shared/api/config';
import { EntitlementsProvider } from '@linearbits/shared/billing/EntitlementsProvider';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { Loader2Icon, LogInIcon } from 'lucide-react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { AppHeaderProvider } from '@linearbits/shell-kit/chrome/AppHeaderContext';
import { AppConfirmDialogHost } from '@linearbits/shell-kit/chrome/AppConfirmDialogHost';
import { ToastProvider } from '@linearbits/shell-kit/chrome/ToastProvider';
import { StandaloneSiteConfigProvider as SiteConfigProvider } from '@linearbits/shell-kit/config/siteConfigContext';
import {
  createAppRuntime,
  registerQueryRuntime,
} from '@linearbits/shell-kit/runtime/createAppRuntime';
import { RuntimeProvider } from '@linearbits/shell-kit/runtime/RuntimeContext';
import {
  publishAccountSession,
  registerAccountSessionRefresh,
} from '@linearbits/shell-kit/session/accountSession';
import {
  AuthContext,
  type AuthApi,
  type AuthProviderCapabilities,
} from '@linearbits/shell-kit/session/authContext';
import {
  closeAuthDialog,
  useAuthDialogRequest,
} from '@linearbits/shell-kit/session/authDialogStore';
import { writeSignedInHint } from '@linearbits/shell-kit/session/signedInHint';
import { useProductTheme } from '@linearbits/shell-kit/config/productTheme';
import { DEFAULT_SITE_CONFIG } from './lib/siteConfig';
import { pagePath, registerRouterNavigate } from './lib/navigation/appRoute';
import {
  WorkspaceAppearanceContext,
  WorkspaceNavigationContext,
  type WorkspaceAppearanceCtx,
  type WorkspaceNavigationCtx,
} from './store/workspace/useWorkspace';
import { JobsApp } from '../apps/jobs/JobsApp';
import { JobsOverlayProvider } from '../apps/jobs/design/components/JobsOverlayContext';
import { JobsDialog, JobsDialogCancel } from '../apps/jobs/shell/components/JobsDialog';

const standaloneQueryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, staleTime: 30_000 },
  },
});

registerQueryRuntime({
  createClient: () => standaloneQueryClient,
  Provider: QueryClientProvider,
});

function AuthDialogHost({ auth }: { auth: AuthApi }) {
  const req = useAuthDialogRequest();
  const formId = useId();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!req) return null;

  const handleClose = () => {
    if (!submitting) closeAuthDialog({ signedIn: false }, req.id);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    const res = await auth.signInPassword(identifier, password);
    setSubmitting(false);
    if (res.error) {
      setError(res.error);
      return;
    }
    closeAuthDialog({ signedIn: true }, req.id);
  };

  return (
    <JobsOverlayProvider hue="teal">
      <JobsDialog
        open
        size="small"
        hue="teal"
        icon={LogInIcon}
        title="Sign in to Linear Jobs"
        subtitle="Use your LinearBits account credentials to sync applications, résumés, and AI Apply runs."
        loading={submitting}
        busy={submitting}
        onClose={handleClose}
        footer={
          <>
            <JobsDialogCancel />
            <button
              tabIndex={submitting ? -1 : 0}
              type="submit"
              form={formId}
              disabled={submitting}
              className="jobs-btn-hue"
            >
              {submitting ? (
                <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : (
                <LogInIcon className="h-3.5 w-3.5" aria-hidden />
              )}
              {submitting ? 'Signing in…' : 'Sign in'}
            </button>
          </>
        }
      >
        <form id={formId} onSubmit={(e) => void handleSubmit(e)} className="grid gap-3">
          <label className="grid gap-1 text-xs font-medium text-foreground-light">
            Email or username
            <input
              type="text"
              name="identifier"
              required
              autoComplete="username"
              spellCheck={false}
              value={identifier}
              disabled={submitting}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="alex@example.com"
              className="h-9 rounded-lg border border-border-default bg-surface-200 px-3 text-sm text-foreground focus:border-[var(--jh)] focus:outline-none focus:ring-2 focus:ring-[var(--jh-glow)]"
            />
          </label>
          <label className="grid gap-1 text-xs font-medium text-foreground-light">
            Password
            <input
              type="password"
              name="password"
              required
              autoComplete="current-password"
              value={password}
              disabled={submitting}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="h-9 rounded-lg border border-border-default bg-surface-200 px-3 text-sm text-foreground focus:border-[var(--jh)] focus:outline-none focus:ring-2 focus:ring-[var(--jh-glow)]"
            />
          </label>
          {error ? (
            <p role="alert" className="text-xs text-bad">
              {error}
            </p>
          ) : null}
        </form>
      </JobsDialog>
    </JobsOverlayProvider>
  );
}

const DEFAULT_PROVIDERS: AuthProviderCapabilities = {
  google: { enabled: false, start_url: '/api/auth/oauth/google' },
  github: { enabled: false, start_url: '/api/auth/oauth/github' },
  phone: { enabled: false, channels: [] },
  wallet: { enabled: false },
  signup: { enabled: true },
};

function StandaloneAuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [userId, setUserId] = useState<string | null>(null);
  const [profile, setProfile] = useState<AuthApi['profile']>(null);
  const [epoch, setEpoch] = useState(0);

  const refreshProfile = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(serviceApiUrl('core', '/api/auth/me'), {
        headers: { Accept: 'application/json' },
        credentials: 'include',
      });
      if (!res.ok) {
        setUserId(null);
        setProfile(null);
        writeSignedInHint(false);
        publishAccountSession({ id: null, anonymous: true });
        return;
      }
      const data = (await res.json()) as {
        user?: AuthApi['profile'];
        profile?: AuthApi['profile'];
        user_id?: string;
      } | null;
      const p = data?.profile ?? data?.user ?? null;
      const id = data?.user_id || p?.id || null;
      setUserId(id);
      setProfile(p);
      setEpoch((n) => n + 1);
      writeSignedInHint(Boolean(id), id ?? undefined);
      publishAccountSession({ id, anonymous: !id });
    } catch {
      setUserId(null);
      setProfile(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshProfile();
    return registerAccountSessionRefresh(() => void refreshProfile());
  }, [refreshProfile]);

  const auth = useMemo<AuthApi>(
    () => ({
      configured: true,
      loading,
      authUnavailable: false,
      identityEpoch: epoch,
      userId,
      profile,
      isAnonymous: !userId,
      impersonating: false,
      impersonatorEmail: null,
      stopImpersonation: async () => ({}),
      ensureSignedIn: async () => userId,
      ensureSignedInAccount: async () => userId,
      updateMyProfile: async () => ({
        error: 'Profile updates happen on your LinearBits account.',
      }),
      completeAccountClosure: () => {},
      providers: DEFAULT_PROVIDERS,
      providersLoading: false,
      providersError: false,
      authCallbackError: null,
      clearAuthCallbackError: () => {},
      startGoogleSignIn: () => {
        window.location.assign(serviceApiUrl('core', '/api/auth/oauth/google'));
        return {};
      },
      startGitHubSignIn: () => {
        window.location.assign(serviceApiUrl('core', '/api/auth/oauth/github'));
        return {};
      },
      startPhoneOtp: async () => ({ error: 'Phone OTP requires Core authentication.' }),
      verifyPhoneOtp: async () => ({ error: 'Phone OTP requires Core authentication.' }),
      signInWithWallet: async () => ({ error: 'Wallet login requires Core authentication.' }),
      signUpEmail: async () => ({ error: 'Sign-up happens on LinearBits.' }),
      signInPassword: async (identifier, password) => {
        try {
          const res = await fetch(serviceApiUrl('core', '/api/auth/login'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ identifier, email: identifier, password }),
          });
          if (!res.ok) {
            const body = (await res.json().catch(() => null)) as {
              error?: string;
              message?: string;
            } | null;
            return { error: body?.message || body?.error || 'Invalid credentials.' };
          }
          await refreshProfile();
          return {};
        } catch {
          return { error: 'Unable to reach authentication service.' };
        }
      },
      forgotPassword: async () => ({ error: 'Password resets happen on LinearBits.' }),
      resetPassword: async () => ({ error: 'Password resets happen on LinearBits.' }),
      signOut: async () => {
        await fetch(serviceApiUrl('core', '/api/auth/logout'), {
          method: 'POST',
          credentials: 'include',
        }).catch(() => undefined);
        await refreshProfile();
        return {};
      },
      refreshProfile,
    }),
    [epoch, loading, profile, refreshProfile, userId],
  );

  return (
    <AuthContext.Provider value={auth}>
      {children}
      <AuthDialogHost auth={auth} />
    </AuthContext.Provider>
  );
}

function WorkspaceContextBridge({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  useEffect(
    () =>
      registerRouterNavigate((url, opts) => {
        void navigate(url, opts?.replace ? { replace: true } : undefined);
      }),
    [navigate],
  );
  const theme = useProductTheme();
  const appearance = useMemo<WorkspaceAppearanceCtx>(
    () => ({ theme, density: 'compact', palette: 'default' }),
    [theme],
  );
  const coreBase = publicAppUrl().replace(/\/+$/, '');
  const navigation = useMemo<WorkspaceNavigationCtx>(
    () => ({
      enterLearn: (tab) => {
        const hash = typeof tab === 'string' && tab ? `#${tab}` : '';
        window.location.assign(`${coreBase}${pagePath('learn')}${hash}`);
      },
      openProblem: (id) => {
        window.location.assign(`${coreBase}${pagePath('learn')}?item=${encodeURIComponent(id)}`);
      },
      enterProfile: (hash) => {
        const h = hash ? `#${hash.replace(/^#/, '')}` : '';
        window.location.assign(`${coreBase}${pagePath('profile')}${h}`);
      },
      enterPricing: () => {
        window.location.assign(`${coreBase}${pagePath('pricing')}`);
      },
      enterInterviews: () => {
        window.location.assign(`${coreBase}${pagePath('interviews')}`);
      },
      navigateToAppUrl: (url, opts) => {
        if (url === '/jobs' || url.startsWith('/jobs/')) {
          void navigate(url, opts?.replace ? { replace: true } : undefined);
          return true;
        }
        const dest = url.startsWith('/') ? `${coreBase}${url}` : url;
        window.location.assign(dest);
        return true;
      },
    }),
    [coreBase, navigate],
  );

  return (
    <WorkspaceAppearanceContext.Provider value={appearance}>
      <WorkspaceNavigationContext.Provider value={navigation}>
        {children}
      </WorkspaceNavigationContext.Provider>
    </WorkspaceAppearanceContext.Provider>
  );
}

function JobsRouteSwitch() {
  const { pathname } = useLocation();
  if (!pathname.startsWith('/jobs')) {
    return <Navigate to="/jobs" replace />;
  }
  return <JobsApp />;
}

export function StandaloneRoot() {
  const [runtime] = useState(() => createAppRuntime());

  useEffect(() => {
    configureExtensionStorageTarget({ scope: 'core' });
  }, []);

  return (
    <RuntimeProvider runtime={runtime}>
      <QueryClientProvider client={standaloneQueryClient}>
        <ToastProvider>
          <SiteConfigProvider scope="jobs" defaults={DEFAULT_SITE_CONFIG}>
            <StandaloneAuthProvider>
              <EntitlementsProvider>
                <AppHeaderProvider>
                  <BrowserRouter>
                    <WorkspaceContextBridge>
                      <AppConfirmDialogHost />
                      <Routes>
                        <Route path="*" element={<JobsRouteSwitch />} />
                      </Routes>
                    </WorkspaceContextBridge>
                  </BrowserRouter>
                </AppHeaderProvider>
              </EntitlementsProvider>
            </StandaloneAuthProvider>
          </SiteConfigProvider>
        </ToastProvider>
      </QueryClientProvider>
    </RuntimeProvider>
  );
}
