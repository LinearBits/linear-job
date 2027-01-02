import { serviceApiUrl } from '@linearbits/shared/api';
import { EntitlementsProvider } from '@linearbits/shared/billing/EntitlementsProvider';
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
  openAuthDialog,
  useAuthDialogRequest,
} from '@linearbits/shell-kit/session/authDialogStore';
import { writeSignedInHint } from '@linearbits/shell-kit/session/signedInHint';
import { Loader2Icon, LogInIcon } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { JobsOverlayProvider } from '../apps/jobs/design/components/JobsOverlayContext';
import { JobsDialog, JobsDialogCancel } from '../apps/jobs/shell/components/JobsDialog';

const DEFAULT_PROVIDERS: AuthProviderCapabilities = {
  google: { enabled: false, start_url: '/api/auth/google/start' },
  github: { enabled: false, start_url: '/api/auth/github/start' },
  phone: { enabled: false, channels: [] },
  wallet: { enabled: false },
  signup: { enabled: true },
};

type MeProfile = NonNullable<AuthApi['profile']> & {
  impersonating?: boolean;
  impersonator_email?: string;
};

type ParsedMeState = {
  userId: string | null;
  profile: AuthApi['profile'];
  isAnonymous: boolean;
  impersonating: boolean;
  impersonatorEmail: string | null;
};

const SIGNED_OUT_ME: ParsedMeState = {
  userId: null,
  profile: null,
  isAnonymous: true,
  impersonating: false,
  impersonatorEmail: null,
};

function parseMePayload(raw: unknown): ParsedMeState {
  if (!raw || typeof raw !== 'object') return SIGNED_OUT_ME;
  const obj = raw as Record<string, unknown>;
  const isFlat = typeof obj.id === 'string' && obj.id.length > 0;
  const candidate = (isFlat ? obj : (obj.profile ?? obj.user ?? null)) as MeProfile | null;
  const id =
    (candidate && typeof candidate.id === 'string' && candidate.id) ||
    (typeof obj.user_id === 'string' && obj.user_id) ||
    null;
  if (!id) return SIGNED_OUT_ME;
  const impersonating = Boolean(obj.impersonating ?? candidate?.impersonating);
  const rawEmail = obj.impersonator_email ?? candidate?.impersonator_email;
  const impersonatorEmail = typeof rawEmail === 'string' && rawEmail ? rawEmail : null;
  return {
    userId: id,
    profile: candidate,
    isAnonymous: Boolean(candidate?.is_anonymous),
    impersonating,
    impersonatorEmail,
  };
}

function normalizeStartPath(raw: unknown, fallback: string): string {
  if (typeof raw === 'string' && raw.startsWith('/') && !raw.startsWith('//')) {
    return raw;
  }
  return fallback;
}

function normalizeProvidersPayload(raw: unknown): AuthProviderCapabilities {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_PROVIDERS,
      signup: { enabled: false },
    };
  }
  const obj = raw as Record<string, unknown>;
  const g = (obj.google && typeof obj.google === 'object' ? obj.google : {}) as Record<
    string,
    unknown
  >;
  const gh = (obj.github && typeof obj.github === 'object' ? obj.github : {}) as Record<
    string,
    unknown
  >;
  const ph = (obj.phone && typeof obj.phone === 'object' ? obj.phone : {}) as Record<
    string,
    unknown
  >;
  const w = (obj.wallet && typeof obj.wallet === 'object' ? obj.wallet : {}) as Record<
    string,
    unknown
  >;
  const su = (obj.signup && typeof obj.signup === 'object' ? obj.signup : {}) as Record<
    string,
    unknown
  >;
  const channels = Array.isArray(ph.channels)
    ? ph.channels.filter((ch): ch is 'sms' | 'whatsapp' => ch === 'sms' || ch === 'whatsapp')
    : [];
  const googleStart = normalizeStartPath(g.start_url, DEFAULT_PROVIDERS.google.start_url);
  const githubStart = normalizeStartPath(gh.start_url, DEFAULT_PROVIDERS.github.start_url);
  return {
    google: {
      enabled: Boolean(g.enabled && googleStart),
      start_url: googleStart,
    },
    github: {
      enabled: Boolean(gh.enabled && githubStart),
      start_url: githubStart,
    },
    phone: {
      enabled: Boolean(ph.enabled && channels.length > 0),
      channels,
    },
    wallet: {
      enabled: Boolean(w.enabled),
    },
    signup: {
      enabled: Boolean(su.enabled),
    },
  };
}

function buildOAuthStartTarget(startPath: string): string | null {
  if (!startPath.startsWith('/') || startPath.startsWith('//')) return null;
  try {
    const resolved = new URL(serviceApiUrl('core', startPath), window.location.origin);
    const returnTo = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    resolved.searchParams.set('return_to', returnTo.startsWith('/') ? returnTo : '/jobs');
    resolved.searchParams.set('return_origin', window.location.origin);
    return resolved.toString();
  } catch {
    return null;
  }
}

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

export function StandaloneAuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [authUnavailable, setAuthUnavailable] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [profile, setProfile] = useState<AuthApi['profile']>(null);
  const [isAnonymous, setIsAnonymous] = useState(true);
  const [impersonating, setImpersonating] = useState(false);
  const [impersonatorEmail, setImpersonatorEmail] = useState<string | null>(null);
  const [epoch, setEpoch] = useState(0);
  const [providers, setProviders] = useState<AuthProviderCapabilities>(DEFAULT_PROVIDERS);
  const [providersLoading, setProvidersLoading] = useState(true);
  const [providersError, setProvidersError] = useState(false);

  const authStateRef = useRef<{ userId: string | null; isAnonymous: boolean }>({
    userId: null,
    isAnonymous: true,
  });
  const initialMeBootRef = useRef<Promise<void> | null>(null);
  const pendingSignInRef = useRef<Promise<string | null> | null>(null);

  const applySignedOut = useCallback((unavailable = false) => {
    authStateRef.current = { userId: null, isAnonymous: true };
    setUserId(null);
    setProfile(null);
    setIsAnonymous(true);
    setImpersonating(false);
    setImpersonatorEmail(null);
    setAuthUnavailable(unavailable);
    writeSignedInHint(false);
    publishAccountSession({ id: null, anonymous: true });
  }, []);

  const refreshProfile = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(serviceApiUrl('core', '/api/auth/me'), {
        headers: { Accept: 'application/json' },
        credentials: 'include',
      });
      if (res.status === 204 || res.status === 401) {
        applySignedOut(false);
        return;
      }
      if (!res.ok) {
        applySignedOut(res.status >= 500);
        return;
      }
      const data = await res.json().catch(() => null);
      const parsed = parseMePayload(data);
      if (!parsed.userId) {
        applySignedOut(false);
        return;
      }
      authStateRef.current = { userId: parsed.userId, isAnonymous: parsed.isAnonymous };
      setUserId(parsed.userId);
      setProfile(parsed.profile);
      setIsAnonymous(parsed.isAnonymous);
      setImpersonating(parsed.impersonating);
      setImpersonatorEmail(parsed.impersonatorEmail);
      setAuthUnavailable(false);
      setEpoch((n) => n + 1);
      if (!parsed.impersonating) {
        writeSignedInHint(!parsed.isAnonymous, parsed.userId);
      }
      publishAccountSession({ id: parsed.userId, anonymous: parsed.isAnonymous });
    } catch {
      applySignedOut(true);
    } finally {
      setLoading(false);
    }
  }, [applySignedOut]);

  const refreshProviders = useCallback(async () => {
    setProvidersLoading(true);
    try {
      const res = await fetch(serviceApiUrl('core', '/api/auth/providers'), {
        headers: { Accept: 'application/json' },
        credentials: 'include',
      });
      if (!res.ok) {
        setProvidersError(true);
        return;
      }
      const data = await res.json().catch(() => null);
      setProviders(normalizeProvidersPayload(data));
      setProvidersError(false);
    } catch {
      setProvidersError(true);
    } finally {
      setProvidersLoading(false);
    }
  }, []);

  useEffect(() => {
    const boot = refreshProfile();
    initialMeBootRef.current = boot;
    void refreshProviders();
    return registerAccountSessionRefresh(() => void refreshProfile());
  }, [refreshProfile, refreshProviders]);

  const promptAccountSignIn = useCallback(async (): Promise<string | null> => {
    if (initialMeBootRef.current) {
      await initialMeBootRef.current;
    }
    if (authStateRef.current.userId && !authStateRef.current.isAnonymous) {
      return authStateRef.current.userId;
    }
    if (pendingSignInRef.current) {
      return pendingSignInRef.current;
    }
    const promise = new Promise<string | null>((resolve) => {
      const reqId = openAuthDialog({
        source: 'standalone',
        onClose: () => {
          pendingSignInRef.current = null;
          const { userId: currentId, isAnonymous: currentAnon } = authStateRef.current;
          resolve(currentId && !currentAnon ? currentId : null);
        },
      });
      if (reqId === null) {
        pendingSignInRef.current = null;
        resolve(null);
      }
    });
    pendingSignInRef.current = promise;
    return promise;
  }, []);

  const auth = useMemo<AuthApi>(
    () => ({
      configured: true,
      loading,
      authUnavailable,
      identityEpoch: epoch,
      userId,
      profile,
      isAnonymous,
      impersonating,
      impersonatorEmail,
      stopImpersonation: async () => {
        try {
          const res = await fetch(serviceApiUrl('core', '/api/auth/stop-impersonation'), {
            method: 'POST',
            credentials: 'include',
          });
          if (!res.ok) {
            return { error: 'Unable to end impersonation.' };
          }
          await refreshProfile();
          return {};
        } catch {
          return { error: 'Unable to reach authentication service.' };
        }
      },
      ensureSignedIn: promptAccountSignIn,
      ensureSignedInAccount: promptAccountSignIn,
      updateMyProfile: async () => ({
        error: 'Profile updates happen on your LinearBits account.',
      }),
      completeAccountClosure: () => {},
      providers,
      providersLoading,
      providersError,
      authCallbackError: null,
      clearAuthCallbackError: () => {},
      startGoogleSignIn: () => {
        if (!providersLoading && !providersError && !providers.google.enabled) {
          return { error: 'google sign-in unavailable' };
        }
        const target = buildOAuthStartTarget(
          providers.google.start_url || DEFAULT_PROVIDERS.google.start_url,
        );
        if (!target) return { error: 'google sign-in unavailable' };
        window.location.assign(target);
        return {};
      },
      startGitHubSignIn: () => {
        if (!providersLoading && !providersError && !providers.github.enabled) {
          return { error: 'github sign-in unavailable' };
        }
        const target = buildOAuthStartTarget(
          providers.github.start_url || DEFAULT_PROVIDERS.github.start_url,
        );
        if (!target) return { error: 'github sign-in unavailable' };
        window.location.assign(target);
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
    [
      authUnavailable,
      epoch,
      impersonating,
      impersonatorEmail,
      isAnonymous,
      loading,
      profile,
      promptAccountSignIn,
      providers,
      providersError,
      providersLoading,
      refreshProfile,
      userId,
    ],
  );

  const handleAccountMismatch = useCallback(() => {
    void refreshProfile();
  }, [refreshProfile]);

  return (
    <AuthContext.Provider value={auth}>
      <EntitlementsProvider
        profile={
          profile
            ? {
                id: profile.id,
                plan_id: profile.plan_id ?? null,
                subscription_status: profile.subscription_status ?? null,
                is_admin: profile.is_admin === true,
                is_anonymous: isAnonymous,
              }
            : null
        }
        isAnonymous={isAnonymous}
        authVerified={!authUnavailable}
        identityEpoch={epoch}
        onAccountMismatch={handleAccountMismatch}
      >
        {children}
        <AuthDialogHost auth={auth} />
      </EntitlementsProvider>
    </AuthContext.Provider>
  );
}
