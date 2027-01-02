export const GUEST_RESUME_FILES_DB = 'linear-pad-guest-resumes';
const DB_NAME = GUEST_RESUME_FILES_DB;
const STORE_NAME = 'files';
const DB_VERSION = 1;

interface StoredResumeFile {
  resumeId: string;
  file: File;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
    req.onsuccess = () => resolve(req.result);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'resumeId' });
      }
    };
  });
}

export async function saveGuestResumeFile(resumeId: string, file: File): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.put({ resumeId, file } satisfies StoredResumeFile);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB put failed'));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
  } finally {
    db.close();
  }
}

export async function getGuestResumeFile(resumeId: string): Promise<File | null> {
  try {
    const db = await openDb();
    try {
      const record = await new Promise<StoredResumeFile | null>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(resumeId);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB get failed'));
        req.onsuccess = () => resolve((req.result as StoredResumeFile | undefined) ?? null);
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
      });
      return record?.file ?? null;
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

export async function deleteGuestResumeFile(resumeId: string): Promise<boolean> {
  try {
    const db = await openDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const req = store.delete(resumeId);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB delete failed'));
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
      });
      return true;
    } finally {
      db.close();
    }
  } catch {
    return false;
  }
}

/**
 * Deletes the whole guest résumé file database. False when it failed, or when
 * another open tab holds it (the browser finishes once that tab lets go).
 */
export function deleteGuestResumeDatabase(): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(true);
      return;
    }
    try {
      const req = indexedDB.deleteDatabase(DB_NAME);
      req.onsuccess = () => resolve(true);
      req.onerror = () => resolve(false);
      req.onblocked = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}
