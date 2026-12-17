export type SyncNoticeKind = 'info' | 'error' | 'offline';

export interface SyncNotice {
  kind: SyncNoticeKind;
  message: string;
}

let currentNotice: SyncNotice | null = null;
const listeners = new Set<(notice: SyncNotice | null) => void>();

export function getSyncNotice(): SyncNotice | null {
  return currentNotice;
}

export function subscribeSyncNotice(
  listener: (notice: SyncNotice | null) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function emit(): void {
  for (const listener of listeners) listener(currentNotice);
}

export function showSyncNotice(message: string, kind: SyncNoticeKind = 'error'): void {
  if (currentNotice?.message === message && currentNotice.kind === kind) return;
  currentNotice = { kind, message };
  emit();
}

export function clearSyncNotice(): void {
  if (!currentNotice) return;
  currentNotice = null;
  emit();
}
