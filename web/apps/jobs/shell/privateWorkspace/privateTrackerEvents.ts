import { useEffect, useState } from 'react';
import { todayISO } from './TrackerBook';

const changed = 'jobs:private-tracker-changed';
const LOCAL_EVENT = 'linear-jobs:private-tracker-changed';

export function notifyPrivateChanges() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(LOCAL_EVENT));
  }
  try {
    const sender = new BroadcastChannel(changed);
    sender.postMessage(null);
    sender.close();
  } catch {
    // The authenticated count poll also detects new revisions.
  }
}

export function subscribePrivateChanges(notify: () => void) {
  let port: BroadcastChannel | undefined;
  try {
    port = new BroadcastChannel(changed);
    port.onmessage = () => notify();
  } catch {
    // BroadcastChannel is optional.
  }
  if (typeof window !== 'undefined') {
    window.addEventListener(LOCAL_EVENT, notify);
  }
  return () => {
    if (typeof window !== 'undefined') {
      window.removeEventListener(LOCAL_EVENT, notify);
    }
    port?.close();
  };
}

export function useToday() {
  const [today, setToday] = useState(todayISO);
  useEffect(() => {
    const tick = () => setToday(todayISO());
    const timer = window.setInterval(tick, 30_000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);
  return today;
}
