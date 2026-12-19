/**
 * Reply drafts, saved on this device per conversation so switching threads,
 * reloading, or closing the tab never loses a half-written reply. The list
 * marks conversations that hold one.
 */

import { onAccountStateCleared } from '@/lib/session/accountStateCleared';

const PREFIX = 'jobs.mail.draft.';
const MAX_DRAFT = 20_000;
const listeners = new Set<() => void>();
let version = 0;

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** `mail:<id>` or `first-party:<id>`. */
export function draftKey(source: string, id: string): string {
  return `${source}:${id}`;
}

export function readDraft(key: string): string {
  return storage()?.getItem(PREFIX + key) ?? '';
}

export function writeDraft(key: string, body: string): void {
  const store = storage();
  if (!store) return;
  const had = store.getItem(PREFIX + key) != null;
  try {
    if (body.trim()) store.setItem(PREFIX + key, body.slice(0, MAX_DRAFT));
    else store.removeItem(PREFIX + key);
  } catch {
    return;
  }
  // Only a draft appearing or disappearing changes the list markers.
  if (had !== Boolean(body.trim())) {
    version += 1;
    listeners.forEach((listener) => listener());
  }
}

export function clearDraft(key: string): void {
  writeDraft(key, '');
}

/** Keys of every conversation that holds a draft. */
export function draftKeys(): Set<string> {
  const store = storage();
  const out = new Set<string>();
  if (!store) return out;
  for (let i = 0; i < store.length; i += 1) {
    const k = store.key(i);
    if (k?.startsWith(PREFIX)) out.add(k.slice(PREFIX.length));
  }
  return out;
}

export function subscribeDrafts(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function draftsVersion(): number {
  return version;
}

onAccountStateCleared(() => {
  version += 1;
  listeners.forEach((listener) => listener());
});
