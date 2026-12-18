import { parseProject, serializeProject } from './project';
import type { ClayProject } from './types';
import { MemoryLibrary, isLibraryEntry, type LibraryEntry } from './library';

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

// ---- your parts library ------------------------------------------------------

const PART_KEY = 'part:';

/** The parts library kept on the device, next to the autosave. Changes are written in the background. */
export class DeviceLibrary extends MemoryLibrary {
  /** Read the saved parts; an empty library if the device storage cannot be read. */
  static async load(): Promise<DeviceLibrary> {
    const lib = new DeviceLibrary();
    try {
      const keys = await withStore<IDBValidKey[]>('readonly', (s) => s.getAllKeys());
      for (const key of keys) {
        if (typeof key !== 'string' || !key.startsWith(PART_KEY)) continue;
        const entry = await withStore<unknown>('readonly', (s) => s.get(key));
        if (isLibraryEntry(entry)) lib.entries.set(entry.name, entry);
      }
    } catch (err) {
      console.warn('Could not read your saved parts.', err);
    }
    return lib;
  }

  put(entry: LibraryEntry): void {
    super.put(entry);
    withStore('readwrite', (s) => s.put(entry, PART_KEY + entry.name)).catch((err) => console.warn('Could not keep the part on this device.', err));
  }

  remove(name: string): boolean {
    const had = super.remove(name);
    withStore('readwrite', (s) => s.delete(PART_KEY + name)).catch((err) => console.warn('Could not remove the part from this device.', err));
    return had;
  }
}
