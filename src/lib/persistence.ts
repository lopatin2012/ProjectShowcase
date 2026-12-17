/**
 * Shared persistence layer.
 *
 * The app keeps using its existing localStorage-backed stores, but every
 * persistent collection is mirrored to the SQLite API (`/api/state` and
 * `/api/storage/:key`). On boot the server state is loaded into localStorage
 * before React starts, so data is shared between browsers/colleagues and
 * survives reloads, restarts and cleared browser storage.
 *
 * If the API is unavailable (e.g. static hosting) the app still works from
 * localStorage alone.
 */

export const PERSISTENT_KEYS = [
  'project-showcase:credentials:v1',
  'project-showcase:admin-profile:v1',
  'project-showcase:users:v1',
  'project-showcase:projects:v1',
  'project-showcase:directions:v1',
] as const;

const PERSISTENT_KEY_SET = new Set<string>(PERSISTENT_KEYS);
const SYNC_MARKER_KEY = 'project-showcase:db-synced:v1';
const SYNC_MARKER_VALUE = 'sqlite-v1';
const REQUEST_TIMEOUT_MS = 2500;
const RETRY_DELAY_MS = 1500;

export type PersistenceStatus = 'connecting' | 'online' | 'offline' | 'error';

let status: PersistenceStatus = 'connecting';
const listeners = new Set<(status: PersistenceStatus) => void>();

function setStatus(next: PersistenceStatus): void {
  if (status === next) return;
  status = next;
  for (const listener of listeners) listener(status);
}

export function getPersistenceStatus(): PersistenceStatus {
  return status;
}

export function subscribePersistenceStatus(
  listener: (status: PersistenceStatus) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const originalSetItem = Storage.prototype.setItem;
const originalRemoveItem = Storage.prototype.removeItem;
const originalClear = Storage.prototype.clear;

let patchInstalled = false;
let applyingRemote = false;
let serverConnected = false;

interface RemoteOp {
  key: string;
  value: string | null;
}

const pendingOps: RemoteOp[] = [];
let flushing = false;
let retryTimer: number | null = null;

function scheduleRetry(): void {
  if (retryTimer !== null) return;
  retryTimer = window.setTimeout(() => {
    retryTimer = null;
    void flushPendingOps();
  }, RETRY_DELAY_MS);
}

async function flushPendingOps(): Promise<void> {
  if (flushing || !serverConnected) return;
  flushing = true;

  while (pendingOps.length > 0) {
    const op = pendingOps[0];
    try {
      const url = `/api/storage/${encodeURIComponent(op.key)}`;
      const response =
        op.value === null
          ? await fetch(url, { method: 'DELETE' })
          : await fetch(url, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ value: op.value }),
            });
      const text = await response.text();
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${text}`);
      pendingOps.shift();
      if (status === 'error') setStatus('online');
    } catch {
      setStatus('error');
      flushing = false;
      scheduleRetry();
      return;
    }
  }

  flushing = false;
}

function enqueueRemoteOp(key: string, value: string | null): void {
  if (!serverConnected) return;

  // Coalesce repeated writes of the same collection while they are queued.
  const existingIndex = pendingOps.findIndex((op) => op.key === key);
  if (existingIndex >= 0) pendingOps.splice(existingIndex, 1);
  pendingOps.push({ key, value });
  void flushPendingOps();
}

function installStoragePatch(): void {
  if (patchInstalled) return;
  patchInstalled = true;

  Storage.prototype.setItem = function patchedSetItem(key: string, value: string): void {
    originalSetItem.call(this, key, value);
    if (!applyingRemote && this === window.localStorage && PERSISTENT_KEY_SET.has(key)) {
      enqueueRemoteOp(key, String(value));
    }
  };

  Storage.prototype.removeItem = function patchedRemoveItem(key: string): void {
    originalRemoveItem.call(this, key);
    if (!applyingRemote && this === window.localStorage && PERSISTENT_KEY_SET.has(key)) {
      enqueueRemoteOp(key, null);
    }
  };

  Storage.prototype.clear = function patchedClear(): void {
    originalClear.call(this);
    if (!applyingRemote && this === window.localStorage) {
      for (const key of PERSISTENT_KEYS) enqueueRemoteOp(key, null);
    }
  };
}

function safeGetLocal(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetLocal(key: string, value: string): void {
  try {
    originalSetItem.call(window.localStorage, key, value);
  } catch {
    // Storage may be unavailable (private mode, quota).
  }
}

function safeRemoveLocal(key: string): void {
  try {
    originalRemoveItem.call(window.localStorage, key);
  } catch {
    // Ignore unavailable storage.
  }
}

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal, cache: 'no-store' });
  } finally {
    window.clearTimeout(timer);
  }
}

let initPromise: Promise<void> | null = null;

/**
 * Loads the shared database state into localStorage before the app renders.
 * Unmarked local data (upgrade from the localStorage-only version, or test
 * seeds) is uploaded to the database once and then treated as synced.
 */
export function initPersistence(): Promise<void> {
  if (initPromise) return initPromise;

  initPromise = (async () => {
    if (typeof window === 'undefined' || typeof Storage === 'undefined') {
      setStatus('offline');
      return;
    }

    let serverValues: Record<string, string | null> | null = null;
    try {
      const response = await fetchWithTimeout('/api/state', { method: 'GET' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = (await response.json()) as { values?: unknown };
      if (!payload || typeof payload.values !== 'object' || payload.values === null) {
        throw new Error('Bad state payload');
      }
      serverValues = payload.values as Record<string, string | null>;
    } catch {
      installStoragePatch();
      setStatus('offline');
      return;
    }

    applyingRemote = true;
    try {
      const marker = safeGetLocal(SYNC_MARKER_KEY);
      const localValues: Record<string, string | null> = {};
      let hasLocalData = false;
      for (const key of PERSISTENT_KEYS) {
        const localValue = safeGetLocal(key);
        localValues[key] = localValue;
        if (localValue !== null) hasLocalData = true;
      }

      if (marker !== SYNC_MARKER_VALUE && hasLocalData) {
        // One-time migration of local data into the shared database.
        const response = await fetchWithTimeout('/api/state', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ values: localValues }),
        });
        const text = await response.text();
        if (!response.ok) throw new Error(`HTTP ${response.status}: ${text}`);
      } else {
        for (const key of PERSISTENT_KEYS) {
          const value = serverValues[key];
          if (typeof value === 'string') safeSetLocal(key, value);
          else safeRemoveLocal(key);
        }
      }

      safeSetLocal(SYNC_MARKER_KEY, SYNC_MARKER_VALUE);
    } catch {
      installStoragePatch();
      setStatus('offline');
      return;
    } finally {
      applyingRemote = false;
    }

    installStoragePatch();
    serverConnected = true;
    setStatus('online');
  })();

  return initPromise;
}
