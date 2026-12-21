/**
 * Общие константы и типы контракта HTTP API.
 * Импортируются и клиентом (src), и сервером (server), чтобы значения
 * вроде кодов ошибок, лимитов и структуры ответов не расходились.
 */

export const DEFAULT_ADMIN_LOGIN = 'admin';
export const ADMIN_ACCOUNT_ID = 'admin';
export const SESSION_COOKIE = 'showcase_session';
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_NAME_LENGTH = 60;
export const MAX_EMAIL_LENGTH = 120;
export const MAX_AVATAR_DATA_LENGTH = 2_500_000;
export const MAX_BACKUP_BYTES = 128 * 1024 * 1024;
export const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;
export const VERSION_CONFLICT_CODE = 'VERSION_CONFLICT';

export const API_ROUTES = {
  health: '/api/health',
  bootstrap: '/api/bootstrap',
  revision: '/api/revision',
  projects: '/api/projects',
  directions: '/api/directions',
  accounts: '/api/accounts',
  users: '/api/users',
  roles: '/api/roles',
  notifications: '/api/notifications',
  audit: '/api/audit',
  adminBackup: '/api/admin/backup',
  adminRestore: '/api/admin/restore',
  adminMetrics: '/api/admin/metrics',
  adminMaintenanceSqlite: '/api/admin/maintenance/sqlite',
  authLogin: '/api/auth/login',
  authLogout: '/api/auth/logout',
  authMe: '/api/auth/me',
  authChangePassword: '/api/auth/change-password',
  authProfile: '/api/auth/profile',
  notificationsPreferences: '/api/notifications/preferences',
  notificationsReadAll: '/api/notifications/read-all',
  notificationsClearRead: '/api/notifications/clear-read',
  filterPresets: '/api/filter-presets',
  adminTrash: '/api/admin/trash',
} as const;

export function apiProjectPath(projectId: string): string {
  return `${API_ROUTES.projects}/${encodeURIComponent(projectId)}`;
}

export function apiProjectActionPath(
  projectId: string,
  action: 'complete' | 'reopen' | 'transfer-owner' | 'tasks' | 'history' | 'comments' | 'attachments',
): string {
  return `${apiProjectPath(projectId)}/${action}`;
}

export function apiTaskPath(projectId: string, taskId: string): string {
  return `${apiProjectActionPath(projectId, 'tasks')}/${encodeURIComponent(taskId)}`;
}

export function apiDirectionPath(directionId: string): string {
  return `${API_ROUTES.directions}/${encodeURIComponent(directionId)}`;
}

export function apiNotificationReadPath(notificationId: string): string {
  return `${API_ROUTES.notifications}/${encodeURIComponent(notificationId)}/read`;
}

export interface ApiRevision {
  projects: number;
  directions: number;
  notifications: number;
}

export interface ApiErrorPayload {
  error: string;
  code?: string;
  currentProject?: unknown;
  currentDirection?: unknown;
}

export interface ApiRevisionResponse {
  revision: ApiRevision;
}

export interface ApiEntityResponse<T> {
  project: T;
  revision: ApiRevision;
}

export interface ApiDirectionResponse<T> {
  direction: T;
  revision: ApiRevision;
}

export interface ApiOkResponse {
  ok: true;
  revision?: ApiRevision;
}

export interface ApiHealthResponse {
  ok: boolean;
  storage: 'sqlite';
  uptimeSeconds?: number;
  timestamp?: string;
  error?: string;
}
