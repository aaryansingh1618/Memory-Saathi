/**
 * Offline Storage using IndexedDB
 * 
 * Provides a simple key-value store for caching game data,
 * memories, and pending session results when the app is offline.
 * Syncs back to the server when connectivity is restored.
 */

const DB_NAME = "memorysaathi-offline";
const DB_VERSION = 1;
const STORES = {
  PENDING_RESULTS: "pendingResults",
  CACHED_DATA: "cachedData",
} as const;

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORES.PENDING_RESULTS)) {
        db.createObjectStore(STORES.PENDING_RESULTS, { keyPath: "id", autoIncrement: true });
      }
      if (!db.objectStoreNames.contains(STORES.CACHED_DATA)) {
        db.createObjectStore(STORES.CACHED_DATA, { keyPath: "key" });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * Save a game result locally when offline
 */
export async function savePendingResult(result: {
  activityKey: string;
  accuracy: number;
  hintsUsed: number;
  domain: string;
  ts: number;
}): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORES.PENDING_RESULTS, "readwrite");
    tx.objectStore(STORES.PENDING_RESULTS).add({ ...result, synced: false });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Get all unsynced results
 */
export async function getPendingResults(): Promise<Array<{ id: number; activityKey: string; accuracy: number; hintsUsed: number; domain: string; ts: number }>> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORES.PENDING_RESULTS, "readonly");
    const request = tx.objectStore(STORES.PENDING_RESULTS).getAll();
    request.onsuccess = () => resolve(request.result.filter((r: any) => !r.synced));
    request.onerror = () => reject(request.error);
  });
}

/**
 * Mark a result as synced
 */
export async function markResultSynced(id: number): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORES.PENDING_RESULTS, "readwrite");
    const store = tx.objectStore(STORES.PENDING_RESULTS);
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const item = getReq.result;
      if (item) {
        item.synced = true;
        store.put(item);
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Cache arbitrary data (memories, routines, etc.)
 */
export async function cacheData(key: string, data: unknown): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORES.CACHED_DATA, "readwrite");
    tx.objectStore(STORES.CACHED_DATA).put({ key, data, cachedAt: Date.now() });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Retrieve cached data
 */
export async function getCachedData<T = unknown>(key: string): Promise<T | null> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORES.CACHED_DATA, "readonly");
    const request = tx.objectStore(STORES.CACHED_DATA).get(key);
    request.onsuccess = () => {
      const result = request.result;
      resolve(result ? (result.data as T) : null);
    };
    request.onerror = () => reject(request.error);
  });
}

/**
 * Check if we are currently online
 */
export function isOnline(): boolean {
  return navigator.onLine;
}

/**
 * Sync all pending results to the backend when online
 */
export async function syncPendingResults(
  syncFn: (result: { activityKey: string; accuracy: number; hintsUsed: number; domain: string; ts: number }) => Promise<void>
): Promise<number> {
  if (!isOnline()) return 0;

  const pending = await getPendingResults();
  let synced = 0;

  for (const result of pending) {
    try {
      await syncFn(result);
      await markResultSynced(result.id);
      synced++;
    } catch {
      // Will retry on next sync attempt
      break;
    }
  }

  return synced;
}
