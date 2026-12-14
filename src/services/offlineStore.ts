import type { PendingSyncItem } from '../types/attendance';

const PENDING_QUEUE_KEY = 'smartattend_pending_queue_v1';
const LAST_SYNCED_AT_KEY = 'smartattend_last_synced_v1';
const REMOTE_ID_MAP_KEY = 'smartattend_remote_id_map_v1';
const IDB_NAME = 'smartattend_offline_db';
const IDB_STORE = 'sync_queue';

function openIdb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const request = window.indexedDB.open(IDB_NAME, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(IDB_STORE)) {
          request.result.createObjectStore(IDB_STORE, { keyPath: 'id' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function mirrorQueueToIndexedDb(items: PendingSyncItem[]): Promise<void> {
  const db = await openIdb();
  if (!db) return;
  try {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    const store = tx.objectStore(IDB_STORE);
    store.clear();
    items.forEach((item) => store.put(item));
  } catch {
    // localStorage remains the fallback when IndexedDB is unavailable.
  }
}

function readJson<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, value: T): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The pending queue is still mirrored to IndexedDB.
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function isImageData(value: unknown): value is string {
  return typeof value === 'string' && /^data:image\/[a-zA-Z0-9.+-]+;base64,/.test(value);
}

function isValidQueueItem(value: unknown): value is PendingSyncItem {
  if (!isRecord(value) || !isRecord(value.payload)) return false;
  const payload = value.payload;
  if (typeof value.id !== 'string' || typeof value.type !== 'string') return false;

  if (value.type === 'course-create') {
    return ['code', 'title', 'department', 'semester'].every(
      (key) => typeof payload[key] === 'string' && payload[key].length > 0
    );
  }
  if (value.type === 'enroll' || value.type === 'group-photo') {
    return (
      Array.isArray(payload.photos) &&
      payload.photos.length > 0 &&
      payload.photos.every(isImageData)
    );
  }
  if (value.type === 'kiosk') {
    return (
      (Array.isArray(payload.frames) &&
        payload.frames.length >= 3 &&
        payload.frames.length <= 5 &&
        payload.frames.every(isImageData)) ||
      isImageData(payload.photo)
    );
  }
  if (value.type === 'attendance') {
    return typeof payload.sessionId === 'string' && Array.isArray(payload.records);
  }
  if (value.type === 'leave-apply') {
    return (
      typeof payload.studentId === 'string' &&
      typeof payload.courseId === 'string' &&
      typeof payload.reason === 'string'
    );
  }
  if (value.type === 'leave-resolve') {
    return typeof payload.leaveId === 'string' && typeof payload.status === 'string';
  }
  return false;
}

export const offlineStore = {
  getPendingQueue(): PendingSyncItem[] {
    const stored = readJson<unknown[]>(PENDING_QUEUE_KEY, []);
    const valid = stored.filter(isValidQueueItem);
    if (valid.length !== stored.length) this.savePendingQueue(valid);
    return valid;
  },

  savePendingQueue(items: PendingSyncItem[]): void {
    writeJson(PENDING_QUEUE_KEY, items.filter(isValidQueueItem));
    void mirrorQueueToIndexedDb(items.filter(isValidQueueItem));
  },

  enqueuePendingItem(item: PendingSyncItem): PendingSyncItem[] {
    const next = [...this.getPendingQueue(), item];
    this.savePendingQueue(next);
    return next;
  },

  clearPendingQueue(): void {
    this.savePendingQueue([]);
  },

  getLastSyncedAt(): string | null {
    return typeof window === 'undefined'
      ? null
      : window.localStorage.getItem(LAST_SYNCED_AT_KEY);
  },

  setLastSyncedAt(isoTimestamp: string): void {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(LAST_SYNCED_AT_KEY, isoTimestamp);
    }
  },

  getRemoteId(localId: string): string | undefined {
    const mappings = readJson<Record<string, string>>(REMOTE_ID_MAP_KEY, {});
    return mappings[localId];
  },

  setRemoteId(localId: string, remoteId: string): void {
    const mappings = readJson<Record<string, string>>(REMOTE_ID_MAP_KEY, {});
    writeJson(REMOTE_ID_MAP_KEY, { ...mappings, [localId]: remoteId });
  },
};
