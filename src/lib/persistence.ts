/**
 * Shared persistence layer.
 *
 * Projects and directions are mirrored from localStorage to the authenticated
 * SQLite API. Authentication/session lives in an HttpOnly cookie managed by
 * `src/lib/auth.ts`; sensitive auth data is never stored in localStorage.
 */

export const PERSISTENT_KEYS = [
  'project-showcase:projects:v1',
  'project-showcase:directions:v1',
] as const;

const PERSISTENT_KEY_SET = new Set<string>(PERSISTENT_KEYS);
const LEGACY_LOCAL_KEYS = [
  'project-showcase:credentials:v1',
  'project-showcase:admin-profile:v1',
  'project-showcase:users:v1',
  'project-showcase:session:v1',
  'project-showcase:db-synced:v1',
];
const RETRY_DELAY_MS = 1500;

export type PersistenceStatus = 'connecting' | 'online' | 'offline' | 'error' | 'forbidden';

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
    let response: Response;
    try {
      const url = `/api/storage/${encodeURIComponent(op.key)}`;
      response =
        op.value === null
          ? await fetch(url, { method: 'DELETE', credentials: 'same-origin' })
          : await fetch(url, {
              method: 'PUT',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ value: op.value }),
            });
    } catch {
      setStatus('error');
      flushing = false;
      scheduleRetry();
      return;
    }

    try {
      await response.text();
    } catch {
      // ignore body read errors
    }

    if (response.status === 401 || response.status === 403) {
      pendingOps.length = 0;
      if (response.status === 401) serverConnected = false;
      setStatus(response.status === 401 ? 'offline' : 'forbidden');
      flushing = false;
      return;
    }
    if (!response.ok) {
      setStatus('error');
      flushing = false;
      scheduleRetry();
      return;
    }

    pendingOps.shift();
    if (status === 'error') setStatus('online');
  }

  flushing = false;
}

function enqueueRemoteOp(key: string, value: string | null): void {
  if (!serverConnected) return;
  const existingIndex = pendingOps.findIndex((op) => op.key === key);
  if (existingIndex >= 0) pendingOps.splice(existingIndex, 1);
  pendingOps.push({ key, value });
  void flushPendingOps();
}

function installStoragePatchInternal(): void {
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

  // Remove legacy auth data that older versions kept in plaintext localStorage.
  for (const legacyKey of LEGACY_LOCAL_KEYS) {
    try {
      originalRemoveItem.call(window.localStorage, legacyKey);
    } catch {
      // ignore unavailable storage
    }
  }
}

function safeSetLocal(key: string, value: string): void {
  try {
    originalSetItem.call(window.localStorage, key, value);
  } catch {
    // ignore quota / unavailable storage
  }
}

function safeRemoveLocal(key: string): void {
  try {
    originalRemoveItem.call(window.localStorage, key);
  } catch {
    // ignore unavailable storage
  }
}

/** Installs the localStorage -> API bridge and cleans legacy auth keys. */
export function initPersistenceBase(): void {
  if (typeof window === 'undefined' || typeof Storage === 'undefined') return;
  installStoragePatchInternal();
}

/** Loads authorized projects/directions into localStorage after login/session restore. */
export async function hydratePersistenceFromServer(): Promise<void> {
  installStoragePatchInternal();
  const response = await fetch('/api/state', {
    method: 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
  });
  if (!response.ok) {
    if (response.status === 401) {
      serverConnected = false;
      setStatus('offline');
      throw new Error('Требуется авторизация');
    }
    throw new Error(`Не удалось загрузить данные (${response.status})`);
  }
  const payload = (await response.json()) as { values?: Record<string, string | null> };
  const values = payload?.values ?? {};

  applyingRemote = true;
  try {
    for (const key of PERSISTENT_KEYS) {
      const value = values[key];
      if (typeof value === 'string') safeSetLocal(key, value);
      else safeRemoveLocal(key);
    }
  } finally {
    applyingRemote = false;
  }

  pendingOps.length = 0;
  serverConnected = true;
  setStatus('online');
}

/** Stops syncing while logging out so another user cannot see/reuse queued writes. */
export function deactivatePersistence(): void {
  serverConnected = false;
  pendingOps.length = 0;
  if (retryTimer !== null) {
    window.clearTimeout(retryTimer);
    retryTimer = null;
  }
  setStatus('online');
}

/** Clears cached project data from localStorage when the user logs out. */
export function clearCachedCollections(): void {
  applyingRemote = true;
  try {
    for (const key of PERSISTENT_KEYS) safeRemoveLocal(key);
  } finally {
    applyingRemote = false;
  }
}

/** Checks API availability for the login screen without requiring a session. */
export async function checkPersistenceHealth(): Promise<void> {
  installStoragePatchInternal();
  try {
    const response = await fetch('/api/health', {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    await response.text();
    if (status === 'connecting' || status === 'offline') setStatus('online');
  } catch {
    setStatus('offline');
  }
}
