import { type AccountOption, fetchAccounts, fetchCurrentAuth, type Session } from './auth';
import { type AppNotification, fetchBootstrap } from './dataApi';
import type { DirectionRecord } from './directionsStore';
import type { ProjectRecord } from './projectsStore';
import { clearSyncNotice, showSyncNotice } from './sync';

const LEGACY_LOCAL_KEYS = [
  'project-showcase:credentials:v1',
  'project-showcase:admin-profile:v1',
  'project-showcase:users:v1',
  'project-showcase:session:v1',
  'project-showcase:projects:v1',
  'project-showcase:directions:v1',
  'project-showcase:db-synced:v1',
];

let bootstrapSession: Session | null = null;
let bootstrapAccounts: AccountOption[] = [];
let bootstrapProjects: ProjectRecord[] = [];
let bootstrapDirections: DirectionRecord[] = [];
let bootstrapNotifications: AppNotification[] = [];
let bootstrapNotificationsTotal = 0;
let bootstrapDefaultAdminPassword = false;

export function getBootstrapSession(): Session | null {
  return bootstrapSession;
}

export function getBootstrapAccounts(): AccountOption[] {
  return bootstrapAccounts;
}

export function getBootstrapProjects(): ProjectRecord[] {
  return bootstrapProjects;
}

export function getBootstrapDirections(): DirectionRecord[] {
  return bootstrapDirections;
}

export function getBootstrapNotifications(): AppNotification[] {
  return bootstrapNotifications;
}

export function getBootstrapNotificationsTotal(): number {
  return bootstrapNotificationsTotal;
}

export function getBootstrapDefaultAdminPassword(): boolean {
  return bootstrapDefaultAdminPassword;
}

function clearLegacyLocalData(): void {
  try {
    for (const key of LEGACY_LOCAL_KEYS) window.localStorage.removeItem(key);
  } catch {
    // ignore unavailable storage
  }
}

/**
 * Restores the HttpOnly-cookie session and authorized data before rendering.
 * No application data is read from or written to localStorage anymore.
 */
export async function bootstrapApp(): Promise<void> {
  clearLegacyLocalData();
  const auth = await fetchCurrentAuth();
  if (!auth) return;

  try {
    const data = await fetchBootstrap();
    bootstrapProjects = data.projects;
    bootstrapDirections = data.directions;
    bootstrapNotifications = data.notifications ?? [];
    bootstrapNotificationsTotal = data.notificationsTotal ?? bootstrapNotifications.length;
    clearSyncNotice();
  } catch {
    showSyncNotice('Не удалось загрузить данные с сервера.', 'offline');
  }

  bootstrapSession = auth.session;
  bootstrapDefaultAdminPassword = auth.isDefaultAdminPassword;
  const accounts = await fetchAccounts();
  bootstrapAccounts = accounts.some((account) => account.id === auth.account.id)
    ? accounts
    : [auth.account, ...accounts];
}
