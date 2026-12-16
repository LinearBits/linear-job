import { useEffect, useState } from 'react';
import { todayISO } from './TrackerBook';

const changed = 'jobs:private-tracker-changed';

// Use one port so the sender never hears its own broadcast a second time.
// Only a wake-up signal crosses tabs. Listeners must reauthorize their reads.
let port: BroadcastChannel | undefined;
const listeners = new Set<() => void>();
function notifyHere() {
  for (const fn of listeners) fn();
}

export function notifyPrivateChanges() {
  notifyHere();
  try {
    const sender = port ?? new BroadcastChannel(changed);
    sender.postMessage(null);
    if (sender !== port) sender.close();
  } catch {
    // The authenticated count poll also detects new revisions.
  }
}

export function subscribePrivateChanges(notify: () => void) {
  listeners.add(notify);
  if (!port) {
    try {
      port = new BroadcastChannel(changed);
      port.onmessage = notifyHere;
    } catch {
      // BroadcastChannel is optional.
    }
  }
  return () => {
    listeners.delete(notify);
    if (!listeners.size) {
      port?.close();
      port = undefined;
    }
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
