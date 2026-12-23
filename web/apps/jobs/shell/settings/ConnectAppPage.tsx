import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { BotIcon, Loader2Icon, PlugIcon, ShieldCheckIcon } from 'lucide-react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { ProductAuthGate } from '@/shell/auth/ProductAuthGate';
import { useAuth } from '@/platform/session/authContext';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { JobsPageFallback } from '@jobs/shell/layout/JobsPageFallback';
import { JobsScrollFrame } from '@jobs/shell/layout/JobsSectionFrame';
import { approveOAuth, getOAuthClient } from './settingsApi';
import { permissionChoices } from './assistantPermissions';

interface ConnectRequest {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  scope: string;
  state: string;
  resource?: string;
}

function readRequest(params: URLSearchParams): ConnectRequest | null {
  const resource = params.get('resource');
  const single = [
    'resource',
    'client_id',
    'redirect_uri',
    'scope',
    'state',
    'response_type',
    'code_challenge',
    'code_challenge_method',
  ];
  if (single.some((key) => params.getAll(key).length > 1) || resource === '') return null;
  const clientId = params.get('client_id');
  const redirectUri = params.get('redirect_uri');
  const codeChallenge = params.get('code_challenge');
  const codeChallengeMethod = params.get('code_challenge_method');
  if (
    !clientId ||
    !redirectUri ||
    !codeChallenge ||
    codeChallengeMethod !== 'S256' ||
    (params.get('response_type') ?? 'code') !== 'code'
  ) {
    return null;
  }
  return {
    clientId,
    redirectUri,
    codeChallenge,
    codeChallengeMethod,
    scope: params.get('scope') ?? '',
    state: params.get('state') ?? '',
    ...(resource ? { resource } : {}),
  };
}

/** Where a refusal goes: the app's own registered address, with the OAuth error. */
export function denialUrl(redirectUri: string, state: string): string {
  const url = new URL(redirectUri);
  url.searchParams.set('error', 'access_denied');
  if (state) url.searchParams.set('state', state);
  return url.toString();
}

/** RFC 8252 §7.3 loopback dynamic-port matching alongside exact URI matching. */
export function redirectUriMatches(registered: readonly string[], requested: string): boolean {
  if (registered.includes(requested)) return true;
  let req: URL;
  try {
    req = new URL(requested);
  } catch {
    return false;
  }
  const host = req.hostname;
  const loopback = host === '127.0.0.1' || host === 'localhost' || host === '[::1]';
  if (req.protocol !== 'http:' || !loopback || req.username || req.password || req.hash) {
    return false;
  }
  return registered.some((candidate) => {
    try {
      const reg = new URL(candidate);
      return (
        reg.protocol === 'http:' &&
        reg.hostname === host &&
        reg.pathname === req.pathname &&
        reg.search === req.search &&
        !reg.username &&
        !reg.password &&
        !reg.hash
      );
    } catch {
      return false;
    }
  });
}

function hostOf(uri: string): string {
  try {
    const url = new URL(uri);
    return url.host || `${url.protocol}//`;
  } catch {
    return uri;
  }
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <JobsScrollFrame innerClassName="max-w-lg sm:pt-6">
      <section
        aria-labelledby="connect-title"
        className="jobs-card flex min-w-0 flex-col gap-4 p-5"
      >
        {children}
      </section>
    </JobsScrollFrame>
  );
}

/**
 * `/jobs/connect`: the OAuth consent screen an AI assistant (an MCP client)
 * sends the candidate to. Approving hands the app a one-time code; it never
 * sees a password. A request that does not match the app's registration is
 * refused here and never redirected.
 */
export function ConnectAppPage() {
  const [params] = useSearchParams();
  const signedIn = useSignedIn();
  const { loading, impersonating } = useAuth();

  if (loading) return <JobsPageFallback label="Loading…" />;
  if (!signedIn) {
    return (
      <ProductAuthGate
        headingLevel="h1"
        variant="pipeline"
        icon={<PlugIcon className="h-6 w-6" strokeWidth={1.5} />}
        eyebrow="Connect an assistant"
        title="Sign in to connect your assistant"
        lede="An AI assistant wants to connect to LinearBits. Sign in to review its permissions."
      />
    );
  }

  const request = readRequest(params);
  if (!request) {
    return (
      <ConnectionError message="This connection link is incomplete or invalid. Start again from your assistant." />
    );
  }
  // Discard the checked redirect and every selection when the link changes in place.
  return (
    <Consent key={params.toString()} request={request} impersonating={Boolean(impersonating)} />
  );
}

function ConnectionError({ message }: { message: string }) {
  return (
    <Shell>
      <h1 id="connect-title" className="text-[length:var(--fs-md)] font-semibold text-ink">
        Can’t connect this app
      </h1>
      <p role="alert" className="text-[length:var(--fs-sm)] text-ink2">
        {message}
      </p>
      {/* Not a dead end: the assistant settings are where a connection starts over. */}
      <div className="flex flex-wrap justify-end gap-2">
        <Link to={JOBS_PATHS.home} className="jobs-btn-soft">
          Go to Jobs
        </Link>
        <Link to={`${JOBS_PATHS.settings}#connected-apps`} className="jobs-btn-hue">
          AI assistant settings
        </Link>
      </div>
    </Shell>
  );
}

function Consent({ request, impersonating }: { request: ConnectRequest; impersonating: boolean }) {
  const { queryClient } = useAppRuntime();
  const [approvalError, setApprovalError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'allow' | 'deny' | null>(null);
  const submitting = useRef(false);
  const [selected, setSelected] = useState(() => {
    const scopes = new Set((request.scope.trim() || 'jobs:read').split(/\s+/).filter(Boolean));
    for (const writeScope of ['jobs:write', 'learn:write', 'workspace:write'] as const) {
      if (scopes.delete(writeScope)) {
        scopes.add(writeScope.replace(/:write$/, ':read'));
      }
    }
    return scopes;
  });

  useEffect(
    () => () => {
      submitting.current = false;
    },
    [request.clientId, request.redirectUri],
  );

  const clientQuery = useQuery(
    {
      queryKey: ['jobs', 'oauthClient', request.clientId, request.redirectUri],
      staleTime: 0,
      gcTime: 0,
      refetchOnWindowFocus: false,
      queryFn: async () => {
        const info = await getOAuthClient(request.clientId);
        if (
          info.client_id !== request.clientId ||
          !redirectUriMatches(info.redirect_uris, request.redirectUri)
        ) {
          return {
            ok: false as const,
            problem: 'This request does not match the app’s registration, so it was stopped.',
          };
        }
        return { ok: true as const, client: info };
      },
    },
    queryClient,
  );
  const problem =
    !clientQuery.data && clientQuery.isError
      ? 'LinearBits could not verify this app. Start again from your assistant.'
      : clientQuery.data && !clientQuery.data.ok
        ? clientQuery.data.problem
        : null;
  const client = clientQuery.data?.ok ? clientQuery.data.client : null;

  if (problem) return <ConnectionError message={problem} />;

  if (!client) {
    return (
      <Shell>
        <div role="status" className="flex items-center gap-3">
          <Loader2Icon
            className="size-5 shrink-0 animate-spin text-ink3 motion-reduce:animate-none"
            aria-hidden
          />
          <h1 id="connect-title" className="text-[length:var(--fs-md)] font-semibold text-ink">
            Checking the app…
          </h1>
        </div>
      </Shell>
    );
  }

  const permissions = permissionChoices(request.scope, client.scopes_supported);
  if (!permissions) {
    return (
      <ConnectionError message="The requested permissions are unavailable for this account. Restart the connection with different permissions." />
    );
  }
  const { choices, unavailable } = permissions;
  const granted = choices.filter((p) => selected.has(p.scope)).map((p) => p.scope);

  const toggle = (scope: string, checked: boolean) => {
    const next = new Set(selected);
    if (checked) {
      next.add(scope);
      if (scope.endsWith(':write')) {
        next.add(scope.replace(/:write$/, ':read'));
      }
    } else {
      next.delete(scope);
      if (scope.endsWith(':read')) {
        next.delete(scope.replace(/:read$/, ':write'));
      }
    }
    setSelected(next);
  };

  const allow = async () => {
    if (submitting.current || impersonating || !granted.length) return;
    submitting.current = true;
    setBusy('allow');
    setApprovalError(null);
    try {
      const redirect = await approveOAuth({ ...request, scope: granted.join(' ') });
      if (submitting.current) window.location.assign(redirect);
    } catch (err) {
      submitting.current = false;
      setBusy(null);
      setApprovalError(
        err instanceof Error && err.message
          ? err.message
          : 'Could not connect. Try again from the assistant.',
      );
    }
  };

  return (
    <Shell>
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className="grid size-10 shrink-0 place-items-center rounded-lg border border-edge bg-panel2 text-ink2"
        >
          <BotIcon className="size-5" />
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-[length:var(--fs-xs)] text-ink3">LinearBits MCP</p>
            {client.client_kind === 'cimd' ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-good/30 bg-good/10 px-2 py-0.5 text-[11px] font-medium text-good">
                <ShieldCheckIcon className="size-3" aria-hidden />
                Verified metadata
              </span>
            ) : null}
          </div>
          <h1
            id="connect-title"
            className="text-xl font-semibold tracking-tight text-ink [overflow-wrap:anywhere]"
          >
            Connect {client.client_name}?
          </h1>
          <p className="text-[length:var(--fs-xs)] text-ink2 [overflow-wrap:anywhere]">
            Returns to <bdi className="font-mono">{hostOf(request.redirectUri)}</bdi>
          </p>
        </div>
      </div>
      <fieldset
        className="min-w-0 text-[length:var(--fs-sm)]"
        disabled={busy !== null || impersonating}
      >
        <legend className="mb-2 font-medium text-ink">Choose what to share</legend>
        <div className="divide-y divide-edge rounded-lg border border-edge">
          {choices.map(({ scope, label, detail }) => (
            <label
              key={scope}
              className="flex cursor-pointer items-start gap-3 p-3 hover:bg-panel2 focus-within:bg-panel2"
            >
              <input
                type="checkbox"
                aria-label={label}
                aria-describedby={`detail-${scope}`}
                checked={selected.has(scope)}
                onChange={(event) => toggle(scope, event.target.checked)}
                className="mt-0.5 size-4 shrink-0 accent-[var(--jh)]"
              />
              <span>
                <span className="block font-medium text-ink">{label}</span>
                <span
                  id={`detail-${scope}`}
                  className="block text-[length:var(--fs-xs)] leading-snug text-ink2"
                >
                  {detail}
                </span>
              </span>
            </label>
          ))}
        </div>
        {unavailable.length ? (
          <p className="mt-2 text-[length:var(--fs-xs)] text-ink2">
            Unavailable for your account · {unavailable.map((p) => p.label).join(', ')}
          </p>
        ) : null}
      </fieldset>
      <p className="flex gap-2 text-[length:var(--fs-xs)] text-ink3">
        <ShieldCheckIcon className="size-4 shrink-0" aria-hidden />
        Only connect if you trust this app and its return address. Disconnect it anytime in Jobs
        settings.
      </p>
      {approvalError ? (
        <p role="alert" className="text-[length:var(--fs-xs)] text-[var(--bad)]">
          {approvalError}
        </p>
      ) : null}
      {impersonating ? (
        <p role="alert" className="text-[length:var(--fs-xs)] text-[var(--bad)]">
          Connect apps from your own account, not while viewing someone else’s.
        </p>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        <button
          tabIndex={0}
          type="button"
          className="jobs-btn-soft"
          disabled={busy !== null}
          onClick={() => {
            setBusy('deny');
            window.location.assign(denialUrl(request.redirectUri, request.state));
          }}
        >
          Deny
        </button>
        <button
          tabIndex={0}
          type="button"
          className="jobs-btn-hue"
          disabled={busy !== null || impersonating || !granted.length}
          onClick={() => void allow()}
        >
          {busy === 'allow' ? (
            <Loader2Icon className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
          ) : null}
          Allow
        </button>
      </div>
    </Shell>
  );
}
