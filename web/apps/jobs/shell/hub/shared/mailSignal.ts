type MailChange = { kind: 'counts' } | { kind: 'reply' | 'move'; threadId: string };

const CHANNEL = 'linear-jobs:mail-changed';
const tabId = Math.random().toString(36);

export function notifyMailChange(change: MailChange) {
  try {
    const channel = new BroadcastChannel(CHANNEL);
    channel.postMessage({ ...change, tabId });
    channel.close();
  } catch {
    // A blocked channel must never turn a successful mail action into a failed send.
  }
}

export function subscribeMailChanges(onChange: (change: MailChange) => void) {
  let channel: BroadcastChannel;
  try {
    channel = new BroadcastChannel(CHANNEL);
  } catch {
    return () => {};
  }
  channel.onmessage = ({ data }) => {
    if (data?.tabId === tabId) return;
    if (data?.kind === 'counts') onChange({ kind: 'counts' });
    if ((data?.kind === 'reply' || data?.kind === 'move') && typeof data.threadId === 'string') {
      onChange({ kind: data.kind, threadId: data.threadId });
    }
  };
  return () => channel.close();
}
