import { useEffect, useMemo, useRef, useState } from 'react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { requestConfirm } from '@/lib/chrome/confirmDialogStore';
import {
  CheckIcon,
  ChromeIcon,
  ClipboardIcon,
  ExternalLinkIcon,
  Globe2Icon,
  EyeOffIcon,
  KeyRoundIcon,
  Loader2Icon,
  PanelRightOpenIcon,
  PuzzleIcon,
  RefreshCwIcon,
  ZapIcon,
} from 'lucide-react';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { useAuthOptional } from '@/platform/session/authContext';
import {
  createExtensionDevice,
  listExtensionDevices,
  revokeExtensionDevice,
  revokeOtherExtensionDevices,
  type ExtensionDevice,
} from './extensionApi';
import { useCompanionBridge } from './useCompanionBridge';
import { CONFIRM_IN_COMPANION, forgetHeldKey, quickPairCompanion } from './quickPairCompanion';
import { companionCan } from './companionCapabilities';
import { CompanionWeekStrip } from './CompanionWeekStrip';
import { CompanionBrowserFallback } from './CompanionBrowserFallback';
import { companionConnectionIssue } from './companionConnectionIssue';
import { CompanionReloadHint } from './CompanionReloadHint';
import { ExtensionDeviceList } from './ExtensionDeviceList';
import {
  storeLinkForThisBrowser,
  useCompanionBrowser,
  useExtensionStoreLinks,
  type ExtensionStoreLabel,
} from './extensionStoreLinks';
import { Link, useLocation } from 'react-router-dom';
import { JOBS_PATHS } from '@jobs/jobsPaths';

export { trustedStoreHref } from './extensionStoreLinks';

const STORE_ICONS: Record<ExtensionStoreLabel, React.ReactNode> = {
  Chrome: <ChromeIcon className="h-4 w-4" aria-hidden />,
  Edge: <Globe2Icon className="h-4 w-4" aria-hidden />,
  Firefox: <Globe2Icon className="h-4 w-4" aria-hidden />,
  Safari: <Globe2Icon className="h-4 w-4" aria-hidden />,
};

/**
 * `aiApply` (AI Apply › Setup) gives the keys it makes AI Apply's runner scope,
 * for this Chrome and for a self-hosted AI Apply worker alike.
 */
export function ExtensionPanel({ aiApply = false }: { aiApply?: boolean }) {
  const runtime = useAppRuntime();
  const signedIn = useSignedIn();
  // A connection key is the member's credential (the runner signs in to employer
  // sites with it): an impersonating admin never mints one.
  const auth = useAuthOptional();
  const userId = auth?.userId ?? null;
  const impersonating = Boolean(auth?.impersonating);
  const loadSeqRef = useRef(0);
  const [devices, setDevices] = useState<ExtensionDevice[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deviceName, setDeviceName] = useState('My browser');
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [revokingOthers, setRevokingOthers] = useState(false);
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
  const browser = useCompanionBrowser();
  const issue = companionConnectionIssue(bridge.state);
  const thisBrowserId =
    bridge.state.connected && !bridge.state.accountMismatch ? bridge.state.connectionId : null;

  const location = useLocation();
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const highlighted = params.get('companion') === 'pair' || location.hash === '#extension';
    setPairHighlight(highlighted);
    if (highlighted) {
      const node = document.getElementById('extension');
      if (node && typeof node.scrollIntoView === 'function') {
        node.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  }, [location.search, location.hash]);

  const mint = (name: string) =>
    aiApply ? createExtensionDevice(name, { aiApply: true }) : createExtensionDevice(name);

  const load = async () => {
    const seq = ++loadSeqRef.current;
    if (!signedIn) {
      setDevices([]);
      setLoading(false);
      setLoadFailed(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const next = await listExtensionDevices();
      if (seq === loadSeqRef.current) { setDevices(next); setLoadFailed(false); }
    } catch {
      if (seq === loadSeqRef.current) setLoadFailed(true);
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  };

  // A pairing the member confirmed or declined in the Companion's window: list the browsers again.
  const wasPending = useRef(bridge.state.pairingPending);
  useEffect(() => {
    const was = wasPending.current;
    wasPending.current = bridge.state.pairingPending;
    if (!was || bridge.state.pairingPending) return;
    setPairedNotice((notice) => (notice === CONFIRM_IN_COMPANION ? null : notice));
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge.state.pairingPending]);

  useEffect(() => {
    setNewToken(null);
    setNewTokenDeviceId(null);
    setPairedNotice(null);
    setError(null);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn, userId]);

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

  const connectThisBrowser = async (restart = false) => {
    if (!signedIn || impersonating || pairing) return;
    setPairing(true);
    setError(null);
    setPairedNotice(null);
    // A key made for a click that ran out, or that Chrome did not answer, waits
    // for the next click instead of becoming one more live key per attempt.
    const out = await quickPairCompanion({
      pairBrowser: bridge.pairBrowser,
      deviceName,
      aiApply,
      restart,
      runtime,
    });
    const listed = out.device;
    if (listed) setDevices((current) => [listed, ...current.filter((d) => d.id !== listed.id)]);
    if (out.ok) {
      setNewToken(null);
      setNewTokenDeviceId(null);
      setPairedNotice(
        out.pending
          ? CONFIRM_IN_COMPANION
          : 'This browser is now connected to Linear Jobs. The side panel, ATS keyword check and autofill are ready.',
      );
    } else {
      setError(out.error);
    }
    setPairing(false);
    // With a pairing code the Companion mints its own key: list it once it exists.
    if (out.ok && !listed) void load();
  };

  const revokeOthers = async () => {
    const keepId = thisBrowserId;
    if (!keepId || impersonating || revokingOthers) return;
    if (
      !(await requestConfirm({
        title: 'Revoke other connected browsers?',
        body: 'Revoke every other connected browser and AI Apply worker? They stop syncing until they are connected again. This browser stays connected.',
        confirmLabel: 'Revoke others',
      }))
    )
      return;
    setRevokingOthers(true);
    setError(null);
    setPairedNotice(null);
    try {
      const revoked = await revokeOtherExtensionDevices(keepId);
      for (const device of devices) if (device.id !== keepId) forgetHeldKey(device.id, runtime);
      setDevices((current) => current.filter((item) => item.id === keepId));
      setPairedNotice(
        revoked === 1 ? 'Revoked 1 other browser.' : `Revoked ${revoked} other browsers.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not revoke the other browsers.');
    } finally {
      setRevokingOthers(false);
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
          : 'Click the Linear Jobs Companion icon in your browser toolbar to open the Side Panel.',
      );
    }
  };

  const revoke = async (device: ExtensionDevice) => {
    if (
      !(await requestConfirm({
        title: `Revoke ${device.name}?`,
        body: `Revoke ${device.name}? That browser will stop syncing until it is connected again.`,
        confirmLabel: 'Revoke',
      }))
    )
      return;
    setRevoking(device.id);
    setError(null);
    try {
      await revokeExtensionDevice(device.id);
      forgetHeldKey(device.id, runtime);
      setDevices((current) => current.filter((item) => item.id !== device.id));
      if (device.id === newTokenDeviceId) {
        setNewToken(null);
        setNewTokenDeviceId(null);
        setCopied(false);
        setCopyError(null);
      }
      if (device.id === thisBrowserId) {
        // Only a call to the server tells the Companion its key is dead; the ping then says so here.
        await bridge.getTelemetry(true);
        await bridge.refresh();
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
    <div className="flex w-full min-w-0 flex-col gap-3">
      {/* One section: what the Companion is, then pairing and connected browsers. */}
      <section className={`jobs-card p-3.5 ${pairHighlight ? 'ring-1 ring-ink/30' : ''}`}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 gap-2.5">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-edge bg-panel2/80 text-ink">
              <PuzzleIcon className="h-4.5 w-4.5" aria-hidden />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[13px] font-semibold text-ink">Linear Jobs Companion</h2>
                {bridge.state.installed && (
                  <span className="jobs-pill">
                    <span
                      aria-hidden
                      className={`jobs-dot ${bridge.state.connected && !issue ? 'jobs-dot--good' : 'jobs-dot--info'}`}
                    />
                    {bridge.state.connected && !issue
                      ? 'Connected in this browser'
                      : 'Installed in this browser'}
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
            {(browser === 'supported' || bridge.state.installed
              ? publishedStores
              : publishedStores.filter((store) => store.label.toLowerCase() === browser)
            ).map((store) => (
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
                <ExternalLinkIcon className="h-3.5 w-3.5" aria-hidden />
              </a>
            ))}
            {!bridge.state.installed && browser === 'supported' ? <CompanionReloadHint /> : null}
          </div>
        </div>
        {!bridge.state.installed &&
          (browser !== 'supported' ? (
            <CompanionBrowserFallback browser={browser} />
          ) : !storeLinkForThisBrowser(storeLinks) ? (
            <p
              role="note"
              className="mt-3 rounded-theme border border-edge bg-panel2/50 p-3 text-xs text-ink2"
            >
              No install link is available for this browser. Ask your workspace administrator for
              Job Companion or{' '}
              <Link className="font-medium text-accent hover:underline" to={JOBS_PATHS.search}>
                find jobs
              </Link>{' '}
              and apply manually.
            </p>
          ) : null)}
        {issue && signedIn && (
          <div
            className="mt-3 flex flex-col gap-2 rounded-theme border border-warn/40 bg-panel px-3 py-2 sm:flex-row sm:items-center sm:justify-between"
            role="status"
          >
            <div className="min-w-0">
              <p className="text-[length:var(--fs-xs)] font-semibold text-ink">{issue.title}</p>
              <p className="text-[length:var(--fs-2xs)] text-ink3">{issue.detail}</p>
            </div>
            <button
              tabIndex={0}
              type="button"
              onClick={() => void connectThisBrowser(issue.kind === 'pending')}
              disabled={impersonating || creating || pairing || revoking !== null}
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-theme bg-primary px-3 text-[length:var(--fs-2xs)] font-semibold text-primary-foreground transition hover:opacity-90 disabled:opacity-50"
            >
              {pairing ? (
                <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : (
                <RefreshCwIcon className="h-3.5 w-3.5" aria-hidden />
              )}
              {issue.action}
            </button>
          </div>
        )}
        <div className="mt-3 flex items-center justify-between gap-3 border-t border-edge/70 pt-3">
          <div className="flex min-w-0 items-center gap-2">
            <KeyRoundIcon className="h-3.5 w-3.5 shrink-0 text-ink3" aria-hidden />
            <h3
              className="text-[length:var(--fs-xs)] font-semibold text-ink"
              title="Paste a scoped key into the extension; revoke it here any time."
            >
              {browser !== 'supported' && !bridge.state.installed
                ? 'Connect another browser'
                : 'Connect a browser'}
            </h3>
          </div>
        </div>

        {bridge.state.installed && signedIn && (
          <div className="mt-3 flex flex-col gap-2 rounded-theme border border-edge bg-panel2/50 p-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-[length:var(--fs-xs)] font-semibold text-ink">
                {bridge.state.connected && !issue
                  ? 'Companion active in this browser'
                  : 'Extension detected in this browser'}
              </p>
              <p className="text-[length:var(--fs-2xs)] text-ink3">
                {bridge.state.connected && !issue
                  ? bridge.state.applyInboxAddress
                    ? `Using ${bridge.state.applyInboxAddress} for employer applications.`
                    : 'Synced with your profile, résumés and applications.'
                  : 'Pair this browser in one click — no manual key copy-paste needed.'}
              </p>
              {week ? <CompanionWeekStrip stats={week} className="mt-2" /> : null}
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              {bridge.state.connected && !bridge.state.accountMismatch && (
                <button
                  tabIndex={0}
                  type="button"
                  onClick={() => void handleOpenSidePanel()}
                  className="flex h-8 items-center gap-1.5 rounded-theme border border-edge bg-panel px-2.5 text-[length:var(--fs-2xs)] font-semibold text-ink transition hover:border-accent/40"
                >
                  <PanelRightOpenIcon className="h-3.5 w-3.5" aria-hidden />
                  Open Side Panel
                </button>
              )}
              <button
                tabIndex={0}
                type="button"
                onClick={() => void connectThisBrowser()}
                disabled={
                  impersonating ||
                  creating ||
                  pairing ||
                  revoking !== null ||
                  bridge.state.pairingPending
                }
                className="flex h-8 items-center gap-1.5 rounded-theme bg-primary px-3 text-[length:var(--fs-2xs)] font-semibold text-primary-foreground transition hover:opacity-90 disabled:opacity-50"
              >
                {pairing ? (
                  <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
                ) : (
                  <ZapIcon className="h-3.5 w-3.5" aria-hidden />
                )}
                {bridge.state.connected ? 'Re-pair this browser' : 'Connect this browser'}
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
            tabIndex={0}
            type="submit"
            disabled={
              impersonating || loading || creating || revoking !== null || !deviceName.trim()
            }
            className="flex h-9 items-center justify-center gap-2 rounded-theme bg-primary px-4 text-[length:var(--fs-xs)] font-semibold text-primary-foreground transition hover:opacity-90 disabled:opacity-50"
          >
            {creating ? (
              <Loader2Icon className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <KeyRoundIcon className="h-4 w-4" aria-hidden />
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
                  tabIndex={0}
                  type="button"
                  onClick={() => void copyToken()}
                  className="flex h-8 items-center gap-1.5 rounded-theme border border-accent/30 bg-panel px-2.5 text-[length:var(--fs-2xs)] font-semibold text-accent"
                >
                  {copied ? (
                    <CheckIcon className="h-3.5 w-3.5" aria-hidden />
                  ) : (
                    <ClipboardIcon className="h-3.5 w-3.5" aria-hidden />
                  )}
                  {copied ? 'Copied' : 'Copy key'}
                </button>
                <button
                  tabIndex={0}
                  type="button"
                  onClick={hideToken}
                  className="flex h-8 items-center gap-1.5 rounded-theme px-2.5 text-[length:var(--fs-2xs)] font-semibold text-ink3 transition hover:bg-muted hover:text-ink"
                >
                  <EyeOffIcon className="h-3.5 w-3.5" aria-hidden />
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

        <ExtensionDeviceList
          devices={devices}
          loading={loading}
          loadFailed={loadFailed}
          busy={loading || creating || pairing || revoking !== null}
          onRefresh={() => void load()}
          revoking={revoking}
          thisBrowserId={thisBrowserId}
          impersonating={impersonating}
          revokingOthers={revokingOthers}
          onRevoke={(device) => void revoke(device)}
          onRevokeOthers={() => void revokeOthers()}
        />
      </section>
    </div>
  );
}
