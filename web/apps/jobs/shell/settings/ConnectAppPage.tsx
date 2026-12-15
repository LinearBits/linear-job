import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Bot, Check, Loader2, Plug, ShieldCheck } from 'lucide-react';
import { ProductAuthGate } from '@/shell/auth/ProductAuthGate';
import { useAuth } from '@/platform/session/authContext';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { JobsPageFallback } from '@jobs/shell/layout/JobsPageFallback';
import { JobsScrollFrame } from '@jobs/shell/layout/JobsSectionFrame';
import { approveOAuth, getOAuthClient, type OAuthClientInfo } from './settingsApi';

interface ConnectRequest {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  scope: string;
  state: string;
  responseType: string;
}

function readRequest(params: URLSearchParams): ConnectRequest {
  return {
    clientId: params.get('client_id') ?? '',
    redirectUri: params.get('redirect_uri') ?? '',
    codeChallenge: params.get('code_challenge') ?? '',
    codeChallengeMethod: params.get('code_challenge_method') ?? '',
    scope: params.get('scope') ?? '',
    state: params.get('state') ?? '',
    responseType: params.get('response_type') ?? 'code',
  };
}

/** Where a refusal goes: the app's own registered address, with the OAuth error. */
export function denialUrl(redirectUri: string, state: string): string {
  const url = new URL(redirectUri);
  url.searchParams.set('error', 'access_denied');
  if (state) url.searchParams.set('state', state);
  return url.toString();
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
    <JobsScrollFrame innerClassName="max-w-md sm:pt-4">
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
  const request = useMemo(() => readRequest(params), [params]);
  const signedIn = useSignedIn();
  const { loading, impersonating } = useAuth();
  const [client, setClient] = useState<OAuthClientInfo | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState<'allow' | 'deny' | null>(null);

  const wantsWrite = request.scope.split(/\s+/).includes('jobs:write');
  const incomplete =
    !request.clientId ||
    !request.redirectUri ||
    request.responseType !== 'code' ||
    !request.codeChallenge;

  useEffect(() => {
    if (!signedIn || incomplete) return;
    let alive = true;
    getOAuthClient(request.clientId)
      .then((info) => {
        if (!alive) return;
        if (!info.redirect_uris.includes(request.redirectUri)) {
          setProblem('This request does not match the app’s registration, so it was stopped.');
          return;
        }
        setClient(info);
      })
      .catch(() => alive && setProblem('This app is not registered with LinearBits Jobs.'));
    return () => {
      alive = false;
    };
  }, [signedIn, incomplete, request.clientId, request.redirectUri]);

  if (loading) return <JobsPageFallback label="Loading…" />;
  if (!signedIn) {
    return (
      <ProductAuthGate
        headingLevel="h1"
        variant="pipeline"
        icon={<Plug className="h-6 w-6" strokeWidth={1.5} />}
        eyebrow="Connect an assistant"
        title="Sign in to connect your assistant"
        lede="An AI assistant wants to use your LinearBits job search. Sign in, then choose whether to allow it."
      />
    );
  }

  if (incomplete || problem) {
    return (
      <Shell>
        <h1 id="connect-title" className="text-[length:var(--fs-md)] font-semibold text-ink">
          Can’t connect this app
        </h1>
        <p role="alert" className="text-[length:var(--fs-sm)] text-ink2">
          {problem ??
            'The link from your assistant is incomplete. Start the connection again from the assistant.'}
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

  if (!client) {
    return (
      <Shell>
        <div role="status" className="flex items-center gap-3">
          <Loader2 className="size-5 shrink-0 animate-spin text-ink3" aria-hidden />
          <h1 id="connect-title" className="text-[length:var(--fs-md)] font-semibold text-ink">
            Checking the app…
          </h1>
        </div>
      </Shell>
    );
  }

  const allow = async () => {
    setBusy('allow');
    try {
      const redirect = await approveOAuth({
        clientId: request.clientId,
        redirectUri: request.redirectUri,
        codeChallenge: request.codeChallenge,
        codeChallengeMethod: request.codeChallengeMethod,
        scope: request.scope,
        state: request.state,
      });
      window.location.assign(redirect);
    } catch (err) {
      setBusy(null);
      setProblem(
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
          className="grid size-10 place-items-center rounded-xl bg-panel2 text-ink2"
        >
          <Bot className="size-5" />
        </span>
        <div className="min-w-0">
          <h1
            id="connect-title"
            className="truncate text-[length:var(--fs-md)] font-semibold text-ink"
          >
            Connect {client.client_name}?
          </h1>
          <p className="truncate text-[length:var(--fs-xs)] text-ink3">
            It will return to {hostOf(request.redirectUri)}
          </p>
        </div>
      </div>
      <div className="flex flex-col gap-2 text-[length:var(--fs-sm)]">
        <p className="font-medium text-ink">It will be able to:</p>
        <ul className="flex flex-col gap-1.5 text-ink2">
          <li className="flex gap-2">
            <Check className="mt-0.5 size-4 shrink-0 text-[var(--jh)]" aria-hidden />
            Search jobs and see your matches, applications, preferences, credits and unread mail
          </li>
          {wantsWrite ? (
            <li className="flex gap-2">
              <Check className="mt-0.5 size-4 shrink-0 text-[var(--jh)]" aria-hidden />
              Save jobs, approve or decline matches (approving spends a credit), and pause matching
            </li>
          ) : null}
        </ul>
        <p className="flex gap-2 text-[length:var(--fs-xs)] text-ink3">
          <ShieldCheck className="size-4 shrink-0" aria-hidden />
          It never sees your password or site accounts. Disconnect it any time in Settings.
        </p>
      </div>
      {impersonating ? (
        <p role="alert" className="text-[length:var(--fs-xs)] text-[var(--bad)]">
          Connect apps from your own account, not while viewing someone else’s.
        </p>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        <button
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
          type="button"
          className="jobs-btn-hue"
          disabled={busy !== null || Boolean(impersonating)}
          onClick={() => void allow()}
        >
          {busy === 'allow' ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
          Allow
        </button>
      </div>
    </Shell>
  );
}
