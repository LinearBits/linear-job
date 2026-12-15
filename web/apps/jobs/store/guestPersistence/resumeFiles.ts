const DB_NAME = 'linear-pad-guest-resumes';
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
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.put({ resumeId, file } satisfies StoredResumeFile);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB put failed'));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
  });
  db.close();
}

export async function getGuestResumeFile(resumeId: string): Promise<File | null> {
  try {
    const db = await openDb();
    const record = await new Promise<StoredResumeFile | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(resumeId);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB get failed'));
      req.onsuccess = () => resolve((req.result as StoredResumeFile | undefined) ?? null);
    });
    db.close();
    return record?.file ?? null;
  } catch {
    return null;
  }
}

export async function deleteGuestResumeFile(resumeId: string): Promise<boolean> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.delete(resumeId);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB delete failed'));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    });
    db.close();
    return true;
  } catch {
    return false;
  }
}
