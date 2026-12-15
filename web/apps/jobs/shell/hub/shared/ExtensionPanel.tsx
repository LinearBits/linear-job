import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Chrome,
  Clipboard,
  ExternalLink,
  Globe2,
  EyeOff,
  KeyRound,
  Loader2,
  PanelRightOpen,
  Puzzle,
  RefreshCw,
  Trash2,
  Zap,
} from 'lucide-react';
import { formatShortDate } from '@jobs/lib/format';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { useAuthOptional } from '@/platform/session/authContext';
import {
  createExtensionDevice,
  listExtensionDevices,
  revokeExtensionDevice,
  type ExtensionDevice,
} from './extensionApi';
import { COMPANION_NO_REPLY, useCompanionBridge } from './useCompanionBridge';
import { companionCan } from './companionCapabilities';
import { CompanionWeekStrip } from './CompanionWeekStrip';
import { useExtensionStoreLinks, type ExtensionStoreLabel } from './extensionStoreLinks';
import { Link } from 'react-router-dom';
import { JOBS_PATHS } from '@jobs/jobsPaths';

export { trustedStoreHref } from './extensionStoreLinks';

const STORE_ICONS: Record<ExtensionStoreLabel, React.ReactNode> = {
  Chrome: <Chrome className="h-4 w-4" aria-hidden />,
  Edge: <Globe2 className="h-4 w-4" aria-hidden />,
  Firefox: <Globe2 className="h-4 w-4" aria-hidden />,
  Safari: <Globe2 className="h-4 w-4" aria-hidden />,
};

/**
 * `aiApply` (AI Apply › Setup) gives the keys it makes AI Apply's runner scope,
 * for this Chrome and for a self-hosted AI Apply worker alike.
 */
export function ExtensionPanel({ aiApply = false }: { aiApply?: boolean }) {
  const signedIn = useSignedIn();
  // A connection key is the member's credential (the runner signs in to employer
  // sites with it): an impersonating admin never mints one.
  const impersonating = Boolean(useAuthOptional()?.impersonating);
  const [devices, setDevices] = useState<ExtensionDevice[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deviceName, setDeviceName] = useState('My browser');
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [newToken, setNewToken] = useState<string | null>(null);
  const [newTokenDeviceId, setNewTokenDeviceId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [pairing, setPairing] = useState(false);
  const [pairedNotice, setPairedNotice] = useState<string | null>(null);
  const [pairHighlight, setPairHighlight] = useState(false);
  const bridge = useCompanionBridge();
  const storeLinks = useExtensionStoreLinks();
  const publishedStores = useMemo(
    () => storeLinks.map((store) => ({ ...store, icon: STORE_ICONS[store.label] })),
    [storeLinks],
  );
  const week =
    bridge.state.connected && companionCan(bridge.state, 'companionStats')
      ? bridge.state.companion
      : null;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('companion') === 'pair' || window.location.hash === '#extension') {
      setPairHighlight(true);
      const node = document.getElementById('extension');
      if (node && typeof node.scrollIntoView === 'function') {
        node.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  }, []);

  const mint = (name: string) =>
    aiApply ? createExtensionDevice(name, { aiApply: true }) : createExtensionDevice(name);

  const load = async () => {
    if (!signedIn) {
      setDevices([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadFailed(false);
    setError(null);
    try {
      setDevices(await listExtensionDevices());
    } catch (err) {
      setLoadFailed(true);
      setError(err instanceof Error ? err.message : 'Could not load your connected browsers.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // reload when auth flips from guest → signed-in
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn]);

  const create = async () => {
    const name = deviceName.trim();
    if (!name || impersonating) return;
    setCreating(true);
    setError(null);
    try {
      const result = await mint(name);
      setDevices((current) => [
        result.device,
        ...current.filter((item) => item.id !== result.device.id),
      ]);
      setNewToken(result.token);
      setNewTokenDeviceId(result.device.id);
      setCopied(false);
      setCopyError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create a connection key.');
    } finally {
      setCreating(false);
    }
  };

  const copyToken = async () => {
    if (!newToken) return;
    try {
      await navigator.clipboard.writeText(newToken);
      setCopied(true);
      setCopyError(null);
    } catch {
      setCopied(false);
      setCopyError('Could not copy the key. Select and copy it manually.');
    }
  };

  const hideToken = () => {
    setNewToken(null);
    setNewTokenDeviceId(null);
    setCopied(false);
    setCopyError(null);
  };

  const connectThisBrowser = async () => {
    if (!signedIn || impersonating || pairing) return;
    setPairing(true);
    setError(null);
    setPairedNotice(null);
    const label =
      deviceName.trim() && deviceName.trim() !== 'My browser' ? deviceName.trim() : 'This Chrome';
    let created: { id: string; token: string } | null = null;
    try {
      const result = await mint(label);
      created = { id: result.device.id, token: result.token };
      setDevices((current) => [
        result.device,
        ...current.filter((item) => item.id !== result.device.id),
      ]);
      await bridge.pairBrowser({ token: result.token, deviceName: label });
      setNewToken(null);
      setNewTokenDeviceId(null);
      setPairedNotice(
        'This Chrome is now connected to Linear Job. The side panel, ATS keyword check and autofill are ready.',
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not connect this Chrome automatically. Create a key below instead.',
      );
      if (created && err instanceof Error && err.message === COMPANION_NO_REPLY) {
        // No answer is not a refusal: the extension may still save this key once
        // it has checked it with the API, and revoking it would break that pairing.
        // Show the key instead, so nobody is left with one they cannot see.
        setNewToken(created.token);
        setNewTokenDeviceId(created.id);
        setCopied(false);
        setCopyError(null);
      } else if (created) {
        // The extension refused the key and was never shown it, so nobody holds
        // it: revoke it rather than leave a live, unused connection per attempt.
        const orphanId = created.id;
        setDevices((current) => current.filter((item) => item.id !== orphanId));
        void revokeExtensionDevice(orphanId).catch(() => {
          // Still listed server-side; the next load shows it so it can be revoked by hand.
        });
      }
    } finally {
      setPairing(false);
    }
  };

  const handleOpenSidePanel = async () => {
    setError(null);
    try {
      await bridge.openSidePanel();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Click the Linear Job Companion icon in your Chrome toolbar to open the Side Panel.',
      );
    }
  };

  const revoke = async (device: ExtensionDevice) => {
    if (
      !window.confirm(
        `Revoke ${device.name}? That browser will stop syncing until it is connected again.`,
      )
    )
      return;
    setRevoking(device.id);
    setError(null);
    try {
      await revokeExtensionDevice(device.id);
      setDevices((current) => current.filter((item) => item.id !== device.id));
      if (device.id === newTokenDeviceId) {
        setNewToken(null);
        setNewTokenDeviceId(null);
        setCopied(false);
        setCopyError(null);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not disconnect this browser. Try again.',
      );
    } finally {
      setRevoking(null);
    }
  };

  return (
    <div id="extension" className="flex w-full min-w-0 flex-col gap-3 scroll-mt-4">
      {/* One section: what the Companion is, then pairing and connected browsers. */}
      <section className={`jobs-card p-3.5 ${pairHighlight ? 'ring-1 ring-ink/30' : ''}`}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 gap-2.5">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-edge bg-panel2/80 text-ink">
              <Puzzle className="h-4.5 w-4.5" aria-hidden />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[13px] font-semibold text-ink">Linear Job Companion</h2>
                {bridge.state.installed && (
                  <span className="jobs-pill">
                    <span
                      aria-hidden
                      className={`jobs-dot ${bridge.state.connected ? 'jobs-dot--good' : 'jobs-dot--info'}`}
                    />
                    {bridge.state.connected
                      ? 'Connected in this Chrome'
                      : 'Installed in this Chrome'}
                    {bridge.state.version ? ` · v${bridge.state.version}` : ''}
                  </span>
                )}
              </div>
              <p className="text-[length:var(--fs-2xs)] text-ink3">
                Captures postings, checks ATS fit and autofills from your profile. AI Apply submits
                only when you turn it on.
              </p>
              <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
                <Link
                  to={JOBS_PATHS.extensionPrivacy}
                  className="text-[length:var(--fs-2xs)] font-semibold text-accent hover:underline"
                >
                  Privacy &amp; permissions
                </Link>
                <Link
                  to={JOBS_PATHS.extensionSupport}
                  className="text-[length:var(--fs-2xs)] font-semibold text-accent hover:underline"
                >
                  Extension support
                </Link>
              </div>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap gap-1.5 sm:flex-col">
            {publishedStores.map((store) => (
              <a
                key={store.label}
                href={store.href}
                target="_blank"
                rel="noreferrer"
                className="flex h-8 items-center justify-between gap-3 rounded-theme bg-primary px-3 text-[length:var(--fs-xs)] font-semibold text-primary-foreground transition hover:opacity-90"
              >
                <span className="flex items-center gap-2">
                  {store.icon}
                  Install for {store.label}
                </span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden />
              </a>
            ))}
          </div>
        </div>
        <div className="mt-3 flex items-center justify-between gap-3 border-t border-edge/70 pt-3">
          <div className="flex min-w-0 items-center gap-2">
            <KeyRound className="h-3.5 w-3.5 shrink-0 text-ink3" aria-hidden />
            <h3
              className="text-[length:var(--fs-xs)] font-semibold text-ink"
              title="Paste a scoped key into the extension; revoke it here any time."
            >
              Connect a browser
            </h3>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading || creating || revoking !== null}
            aria-label="Refresh connected browsers"
            title="Refresh"
            className="grid h-7 w-7 shrink-0 place-items-center rounded-theme text-ink3 transition hover:bg-panel2 hover:text-ink disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden />
          </button>
        </div>

        {bridge.state.installed && signedIn && (
          <div className="mt-3 flex flex-col gap-2 rounded-theme border border-edge bg-panel2/50 p-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-[length:var(--fs-xs)] font-semibold text-ink">
                {bridge.state.connected
                  ? 'Companion active in this browser'
                  : 'Extension detected in this Chrome'}
              </p>
              <p className="text-[length:var(--fs-2xs)] text-ink3">
                {bridge.state.connected
                  ? bridge.state.applyInboxAddress
                    ? `Using ${bridge.state.applyInboxAddress} for employer applications.`
                    : 'Synced with your profile, résumés and applications.'
                  : 'Pair this browser in one click — no manual key copy-paste needed.'}
              </p>
              {week ? <CompanionWeekStrip stats={week} className="mt-2" /> : null}
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              {bridge.state.connected && (
                <button
                  type="button"
                  onClick={() => void handleOpenSidePanel()}
                  className="flex h-8 items-center gap-1.5 rounded-theme border border-edge bg-panel px-2.5 text-[length:var(--fs-2xs)] font-semibold text-ink transition hover:border-accent/40"
                >
                  <PanelRightOpen className="h-3.5 w-3.5" aria-hidden />
                  Open Side Panel
                </button>
              )}
              <button
                type="button"
                onClick={() => void connectThisBrowser()}
                disabled={impersonating || creating || pairing || revoking !== null}
                className="flex h-8 items-center gap-1.5 rounded-theme bg-primary px-3 text-[length:var(--fs-2xs)] font-semibold text-primary-foreground transition hover:opacity-90 disabled:opacity-50"
              >
                {pairing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                ) : (
                  <Zap className="h-3.5 w-3.5" aria-hidden />
                )}
                {bridge.state.connected ? 'Re-pair this Chrome' : 'Connect this Chrome'}
              </button>
            </div>
          </div>
        )}

        {pairedNotice && (
          <p
            className="mt-3 rounded-theme border border-good/30 bg-panel px-3 py-2 text-[length:var(--fs-2xs)] text-ink"
            role="status"
          >
            {pairedNotice}
          </p>
        )}

        <form
          className="mt-3 flex flex-col gap-2 sm:flex-row"
          onSubmit={(event) => {
            event.preventDefault();
            void create();
          }}
        >
          <label className="sr-only" htmlFor="extension-device-name">
            Browser name
          </label>
          <input
            id="extension-device-name"
            value={deviceName}
            maxLength={80}
            disabled={loading || creating || revoking !== null}
            onChange={(event) => setDeviceName(event.target.value)}
            placeholder="Browser name"
            className="h-9 min-w-0 flex-1 rounded-theme border border-input bg-background px-3 text-[length:var(--fs-xs)] text-ink outline-none placeholder:text-ink3 focus:border-ring focus:ring-1 focus:ring-ring/30"
          />
          <button
            type="submit"
            disabled={
              impersonating || loading || creating || revoking !== null || !deviceName.trim()
            }
            className="flex h-9 items-center justify-center gap-2 rounded-theme bg-primary px-4 text-[length:var(--fs-xs)] font-semibold text-primary-foreground transition hover:opacity-90 disabled:opacity-50"
          >
            {creating ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <KeyRound className="h-4 w-4" aria-hidden />
            )}
            Create connection key
          </button>
        </form>

        {newToken && (
          <div className="mt-3 rounded-theme border border-accent/30 bg-accent/5 p-3" role="status">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-[length:var(--fs-xs)] font-semibold text-ink">
                  Copy this key now
                </p>
                <p className="text-[length:var(--fs-2xs)] text-ink3">
                  It is shown once and cannot be recovered later.
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void copyToken()}
                  className="flex h-8 items-center gap-1.5 rounded-theme border border-accent/30 bg-panel px-2.5 text-[length:var(--fs-2xs)] font-semibold text-accent"
                >
                  {copied ? (
                    <Check className="h-3.5 w-3.5" aria-hidden />
                  ) : (
                    <Clipboard className="h-3.5 w-3.5" aria-hidden />
                  )}
                  {copied ? 'Copied' : 'Copy key'}
                </button>
                <button
                  type="button"
                  onClick={hideToken}
                  className="flex h-8 items-center gap-1.5 rounded-theme px-2.5 text-[length:var(--fs-2xs)] font-semibold text-ink3 transition hover:bg-muted hover:text-ink"
                >
                  <EyeOff className="h-3.5 w-3.5" aria-hidden />
                  Hide key
                </button>
              </div>
            </div>
            <input
              aria-label="Connection key"
              autoComplete="off"
              readOnly
              spellCheck={false}
              value={newToken}
              onFocus={(event) => event.currentTarget.select()}
              className="mt-3 block w-full rounded-theme border-0 bg-background px-3 py-2 font-mono text-[length:var(--fs-2xs)] text-ink outline-none focus:ring-1 focus:ring-ring/40"
            />
            {copyError && (
              <p className="mt-2 text-[length:var(--fs-2xs)] text-bad" role="alert">
                {copyError}
              </p>
            )}
          </div>
        )}

        {error && (
          <p
            className="mt-3 rounded-theme border border-bad/30 bg-panel px-3 py-2 text-[length:var(--fs-2xs)] text-bad"
            role="alert"
          >
            {error}
          </p>
        )}

        <div className="mt-3 border-t border-edge/70 pt-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[length:var(--fs-xs)] font-semibold text-ink">
              Connected browsers
            </h3>
            {!loading && !loadFailed && (
              <span className="text-[length:var(--fs-2xs)] tabular-nums text-ink3">
                {devices.length}
              </span>
            )}
          </div>
          {loading ? (
            <div
              className="grid min-h-10 place-items-center"
              role="status"
              aria-label="Loading connected browsers"
            >
              <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden />
            </div>
          ) : loadFailed && devices.length === 0 ? (
            <p className="mt-1.5 text-[length:var(--fs-2xs)] text-ink3">
              Connected browsers could not be loaded.
            </p>
          ) : devices.length === 0 ? (
            <p className="mt-1.5 text-[length:var(--fs-2xs)] text-ink3">
              No browsers connected yet.
            </p>
          ) : (
            <div className="mt-2 divide-y divide-edge/70 rounded-theme border border-edge">
              {devices.map((device) => (
                <div key={device.id} className="flex items-center justify-between gap-3 px-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-[length:var(--fs-xs)] font-medium text-ink">
                      {device.name}
                    </p>
                    <p className="text-[length:var(--fs-2xs)] text-ink3">
                      Last used {formatShortDate(device.lastUsedAt)} · expires{' '}
                      {formatShortDate(device.expiresAt)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void revoke(device)}
                    disabled={loading || creating || revoking !== null}
                    aria-label={`Revoke ${device.name}`}
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-theme text-ink3 transition hover:border hover:border-bad/40 hover:bg-panel2 hover:text-bad disabled:opacity-50"
                  >
                    {revoking === device.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" aria-hidden />
                    )}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
