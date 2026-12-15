import { Loader2, ShieldOff, Trash2 } from 'lucide-react';
import { formatShortDate } from '@jobs/lib/format';
import type { ExtensionClientBuild, ExtensionDevice } from './extensionApi';

const BUILD_LABELS: Record<Exclude<ExtensionClientBuild, ''>, string> = {
  store: 'Chrome Web Store',
  dev: 'developer build',
  workspace: 'workspace build',
  worker: 'AI Apply worker',
};

/** "v0.9.0 · Chrome Web Store": what the connection last reported about itself. */
export function deviceClientLabel(device: ExtensionDevice): string {
  const version = device.clientVersion?.trim();
  const build = device.clientBuild ? BUILD_LABELS[device.clientBuild] : undefined;
  return [version ? `v${version}` : '', build ?? ''].filter(Boolean).join(' · ');
}

interface ExtensionDeviceListProps {
  devices: ExtensionDevice[];
  loading: boolean;
  loadFailed: boolean;
  /** Row actions are off while the panel creates, pairs or revokes. */
  busy: boolean;
  revoking: string | null;
  /** This Chrome's connection, from the Companion's ping. */
  thisBrowserId: string | null;
  /** An impersonating admin may look but not revoke others. */
  impersonating: boolean;
  revokingOthers: boolean;
  onRevoke: (device: ExtensionDevice) => void;
  onRevokeOthers: () => void;
}

/** The member's connected browsers, with this one marked and "Revoke other browsers". */
export function ExtensionDeviceList({
  devices,
  loading,
  loadFailed,
  busy,
  revoking,
  thisBrowserId,
  impersonating,
  revokingOthers,
  onRevoke,
  onRevokeOthers,
}: ExtensionDeviceListProps) {
  const thisListed = Boolean(thisBrowserId && devices.some((d) => d.id === thisBrowserId));
  const canRevokeOthers = thisListed && devices.length > 1 && !impersonating;
  return (
    <div className="mt-3 border-t border-edge/70 pt-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[length:var(--fs-xs)] font-semibold text-ink">Connected browsers</h3>
        <div className="flex items-center gap-2">
          {canRevokeOthers && (
            <button
              type="button"
              onClick={onRevokeOthers}
              disabled={busy || revokingOthers}
              className="flex h-7 items-center gap-1.5 rounded-theme border border-edge px-2 text-[length:var(--fs-2xs)] font-semibold text-ink2 transition hover:border-bad/40 hover:text-bad disabled:opacity-50"
            >
              {revokingOthers ? (
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
              ) : (
                <ShieldOff className="h-3 w-3" aria-hidden />
              )}
              Revoke other browsers
            </button>
          )}
          {!loading && !loadFailed && (
            <span className="text-[length:var(--fs-2xs)] tabular-nums text-ink3">
              {devices.length}
            </span>
          )}
        </div>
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
        <p className="mt-1.5 text-[length:var(--fs-2xs)] text-ink3">No browsers connected yet.</p>
      ) : (
        <div className="mt-2 divide-y divide-edge/70 rounded-theme border border-edge">
          {devices.map((device) => {
            const client = deviceClientLabel(device);
            return (
              <div key={device.id} className="flex items-center justify-between gap-3 px-3 py-2">
                <div className="min-w-0">
                  <p className="flex min-w-0 items-center gap-1.5 text-[length:var(--fs-xs)] font-medium text-ink">
                    <span className="truncate">{device.name}</span>
                    {device.id === thisBrowserId && (
                      <span className="jobs-pill shrink-0">
                        <span aria-hidden className="jobs-dot jobs-dot--good" />
                        This browser
                      </span>
                    )}
                  </p>
                  <p className="text-[length:var(--fs-2xs)] text-ink3">
                    {client ? `${client} · ` : ''}Last used {formatShortDate(device.lastUsedAt)} ·
                    expires {formatShortDate(device.expiresAt)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onRevoke(device)}
                  disabled={busy || revokingOthers}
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
            );
          })}
        </div>
      )}
    </div>
  );
}
