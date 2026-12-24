import { useState } from 'react';
import { HardDriveIcon, Loader2Icon } from 'lucide-react';
import { TextConfirmDialog } from '@linearbits/sdk/ui';
import { clearJobsDeviceData } from '@jobs/shell/guestPersistence/clearJobsDeviceData';
import { SettingsCard } from './SettingsCard';

/** Clears what Jobs keeps in this browser outside any account (shared computers). */
export function DeviceDataSection({ readOnly = false }: { readOnly?: boolean }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  const clear = async () => {
    if (busy || readOnly) return;
    setBusy(true);
    setStatus(null);
    try {
      const { filesCleared } = await clearJobsDeviceData();
      setStatus(
        filesCleared
          ? 'Jobs data on this device is cleared.'
          : 'Some résumé files are still in another open Jobs tab. Close it and clear again.',
      );
    } catch {
      setStatus('Could not clear Jobs data. Close other Jobs tabs and try again.');
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  };

  return (
    <>
      <SettingsCard
        id="device-data"
        icon={<HardDriveIcon />}
        title="This device"
        lede="Remove local drafts and searches from this browser. Your account data stays intact."
        action={
          <button
            tabIndex={readOnly || busy ? -1 : 0}
            type="button"
            className="jobs-btn-danger"
            disabled={readOnly || busy}
            onClick={() => setConfirming(true)}
          >
            {busy ? <Loader2Icon className="size-3.5 animate-spin" aria-hidden /> : null}
            Clear Jobs data on this device
          </button>
        }
      >
        {status ? (
          <p role="status" className="text-[length:var(--fs-xs)] text-ink2">
            {status}
          </p>
        ) : null}
      </SettingsCard>
      <TextConfirmDialog
        open={confirming && !readOnly}
        title="Clear Jobs data on this device?"
        description="Tracked jobs, résumés, letters, answers and saved searches stored in this browser are deleted. Anything saved to your account stays there."
        alert={{ type: 'destructive', title: 'This can’t be undone' }}
        confirmString="clear device data"
        caseInsensitive
        confirmLabel="Clear device data"
        loading={busy}
        onConfirm={() => void clear()}
        onClose={() => setConfirming(false)}
      />
    </>
  );
}
