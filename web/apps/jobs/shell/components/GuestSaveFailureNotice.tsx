import { useEffect, useState, useSyncExternalStore } from 'react';
import { AlertTriangle, X } from 'lucide-react';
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
    <div
      role="alert"
      className="flex shrink-0 items-center justify-center gap-2 border-b border-warn bg-warnbg px-4 py-1.5 text-center text-[length:var(--fs-xs)] text-warn"
    >
      <AlertTriangle className="size-4 shrink-0" aria-hidden />
      <span>{MESSAGES[reason]}</span>
      <button
        type="button"
        onClick={() => setDismissed(reason)}
        aria-label="Dismiss storage warning"
        className="grid size-6 shrink-0 place-items-center rounded-full opacity-65 transition hover:opacity-100"
      >
        <X className="size-3.5" aria-hidden />
      </button>
    </div>
  );
}
