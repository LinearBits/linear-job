import { useState } from 'react';
import { HardDrive, Loader2 } from 'lucide-react';
import { clearJobsDeviceData } from '@jobs/shell/guestPersistence/clearJobsDeviceData';
import { SettingsCard } from './SettingsCard';

/** Clears what Jobs keeps in this browser outside any account (shared computers). */
export function DeviceDataSection() {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  const clear = async () => {
    if (busy) return;
    if (
      !window.confirm(
        'Clear Jobs data on this device? Tracked jobs, résumés, letters, answers and saved searches kept in this browser are deleted. Anything already saved to an account stays there.',
      )
    ) {
      return;
    }
    setBusy(true);
    setStatus(null);
    try {
      const { filesCleared } = await clearJobsDeviceData();
      setStatus(
        filesCleared
          ? 'Jobs data on this device is cleared.'
          : 'Cleared. Some résumé files are still held by another open Jobs tab; close it and clear again.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsCard
      id="device-data"
      icon={<HardDrive />}
      title="This device"
      lede="Work saved in this browser without an account, including what an earlier sign-in left here."
      action={
        <button
          type="button"
          className="jobs-btn-danger"
          disabled={busy}
          onClick={() => void clear()}
        >
          {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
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
  );
}
