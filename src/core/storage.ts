import { parseProject, serializeProject } from './project';
import type { ClayProject } from './types';

/**
 * Autosave to IndexedDB on the device. The project is stored as the same
 * readable text as a .clay file, so what is on the device and what you
 * download are always the same thing.
 */

const DB_NAME = 'clay';
const STORE = 'projects';
const CURRENT = 'current';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function withStore<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function saveAutosave(project: ClayProject): Promise<void> {
  await withStore('readwrite', (s) => s.put(serializeProject(project), CURRENT));
}

export async function loadAutosave(): Promise<ClayProject | null> {
  const text = await withStore<unknown>('readonly', (s) => s.get(CURRENT));
  return typeof text === 'string' ? parseProject(text) : null;
}

/** Ask the browser not to clear our storage when space runs low (helps on iPad Safari). */
export async function requestPersistentStorage(): Promise<void> {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch {
    /* not supported: autosave still works, it just may be cleared under pressure */
  }
}
