import { useEffect, useState, useSyncExternalStore } from 'react';
import { AlertTriangleIcon, XIcon } from 'lucide-react';
import { Admonition, focusRing } from '@linearbits/sdk/ui';
import {
  guestSaveFailure,
  subscribeGuestSaveFailure,
} from '@jobs/store/guestPersistence/guestSaveFailure';

const MESSAGES = {
  quota:
    'Browser storage is full, so your latest Jobs changes are not saved on this device and will be gone after a reload. Sign in to keep them in your account, or delete résumés you no longer need.',
  unavailable:
    'This browser is blocking storage, so your latest Jobs changes are not saved on this device. Sign in to keep them in your account.',
} as const;

/** Tells a guest when this device refused their latest save (W15). */
export function GuestSaveFailureNotice() {
  const failure = useSyncExternalStore(subscribeGuestSaveFailure, guestSaveFailure, () => null);
  const reason = failure?.reason ?? null;
  const [dismissed, setDismissed] = useState<string | null>(null);

  useEffect(() => {
    if (!reason) setDismissed(null);
  }, [reason]);

  if (!reason || dismissed === reason) return null;
  return (
    <Admonition
      type="warning"
      flush
      role="alert"
      icon={<AlertTriangleIcon className="size-3.5" aria-hidden="true" />}
      description={MESSAGES[reason]}
      className="shrink-0 border-b border-warn/40 px-4 py-2"
      actions={
        <button
          tabIndex={0}
          type="button"
          onClick={() => setDismissed(reason)}
          aria-label="Dismiss storage warning"
          className={`${focusRing} grid size-6 shrink-0 place-items-center rounded text-ink3 transition hover:bg-panel2 hover:text-ink`}
        >
          <XIcon className="size-3.5" aria-hidden="true" />
        </button>
      }
    />
  );
}
