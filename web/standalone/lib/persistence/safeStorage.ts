import {
  safeLocal,
  safeLocalStorage,
  safeSession,
  safeSessionStorage,
} from '@linearbits/shared/safeStorage';

export { safeLocal, safeLocalStorage, safeSession, safeSessionStorage };

export function eachStorageKey(
  prefixes: string | readonly string[],
  visit: (key: string, storage: Storage) => void,
  storage: Storage | null = safeLocalStorage(),
): void {
  if (!storage) return;
  const wanted = typeof prefixes === 'string' ? [prefixes] : prefixes;
  const keys: string[] = [];
  try {
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key !== null && wanted.some((prefix) => key.startsWith(prefix))) keys.push(key);
    }
  } catch {
    return;
  }
  for (const key of keys) visit(key, storage);
}
