import {
  API_ROUTES,
  type ApiRevision,
  apiDirectionPath,
  apiNotificationReadPath,
  apiProjectActionPath,
  apiProjectPath,
  apiTaskPath,
} from '../../shared/api-contracts.ts';
import type { DirectionRecord } from './directionsStore';
import type {
  ProjectDateSort,
  ProjectInput,
  ProjectPeriod,
  ProjectRecord,
  TaskInput,
  WorkStatus,
} from './projectsStore';
import { clearSyncNotice, showSyncNotice } from './sync';

export type Revision = ApiRevision;

export interface AppNotification {
  id: string;
  type: string;
  title: string;
  message: string;
  projectId: string;
  taskId: string;
  actorId: string;
  createdAt: string;
  readAt: string | null;
}

export interface BootstrapData {
  projects: ProjectRecord[];
  directions: DirectionRecord[];
  notifications: AppNotification[];
  notificationsTotal?: number;
  revision: Revision;
}

export interface NotificationPreferences {
  inApp: boolean;
  email: boolean;
  digest: boolean;
  mutedTypes: string[];
}

export interface WorkspaceFilterPayload {
  period: ProjectPeriod;
  sort: ProjectDateSort;
  query: string;
  directionIds: string[];
  statuses: WorkStatus[];
  assigneeIds: string[];
}

export interface FilterPreset {
  id: string;
  name: string;
  filters: WorkspaceFilterPayload;
  createdAt: string;
}

export interface TrashProjectItem {
  id: string;
  name: string;
  ownerId: string;
  deletedAt: string;
  deletedBy: string;
}

export interface TrashTaskItem {
  id: string;
  title: string;
  projectId: string;
  projectName: string;
  deletedAt: string;
  deletedBy: string;
}

export interface TrashData {
  retentionDays: number;
  projects: TrashProjectItem[];
  tasks: TrashTaskItem[];
}

export interface ProjectCommentAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  size: number;
  downloadUrl: string;
}

export interface ProjectComment {
  id: string;
  projectId: string;
  authorId: string;
  authorName: string;
  authorLogin: string;
  text: string;
  attachmentUrl: string;
  attachmentName: string;
  attachment: ProjectCommentAttachment | null;
  createdAt: string;
}

export const NOTIFICATION_TYPE_LABELS: Record<string, string> = {
  project: 'Проекты',
  task: 'Задачи',
  account: 'Учётная запись',
  welcome: 'Приветствие',
  reminder: 'Напоминания о сроках',
};

export class ApiError extends Error {
  status: number;
  code?: string;
  currentProject?: ProjectRecord;
  currentDirection?: DirectionRecord;

  constructor(
    message: string,
    status: number,
    payload?: {
      code?: string;
      currentProject?: ProjectRecord;
      currentDirection?: DirectionRecord;
    },
  ) {
    super(message);
    this.status = status;
    this.code = payload?.code;
    this.currentProject = payload?.currentProject;
    this.currentDirection = payload?.currentDirection;
  }
}

let knownRevision: Revision = { projects: 0, directions: 0, notifications: 0 };

export function getKnownRevision(): Revision {
  return knownRevision;
}

function rememberRevision(payload: { revision?: unknown } | null): void {
  if (!payload || typeof payload !== 'object') return;
  const revision = payload.revision as Partial<Revision> | undefined;
  if (!revision || typeof revision !== 'object') return;
  knownRevision = {
    projects: Number(revision.projects) || 0,
    directions: Number(revision.directions) || 0,
    notifications: Number(revision.notifications) || 0,
  };
}

async function apiRequest<T>(
  url: string,
  init?: RequestInit,
  options: { reportNetwork?: boolean; trackRevision?: boolean } = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      credentials: 'same-origin',
      cache: 'no-store',
      ...init,
      headers: {
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    if (options.reportNetwork !== false) {
      showSyncNotice('Нет связи с сервером. Проверьте подключение к сети.', 'offline');
    }
    throw new ApiError('Нет связи с сервером. Проверьте подключение к сети.', 0);
  }

  let payload: unknown = null;
  const text = await response.text();
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }
  if (!response.ok) {
    const data = (payload && typeof payload === 'object' ? payload : {}) as {
      error?: string;
      code?: string;
      currentProject?: ProjectRecord;
      currentDirection?: DirectionRecord;
    };
    const message =
      typeof data.error === 'string' ? data.error : `Ошибка сервера (${response.status})`;
    if (response.status >= 500 && options.reportNetwork !== false) {
      showSyncNotice(message, 'error');
    }
    throw new ApiError(message, response.status, {
      code: data.code,
      currentProject: data.currentProject,
      currentDirection: data.currentDirection,
    });
  }
  if (options.trackRevision !== false) {
    rememberRevision(payload as { revision?: unknown } | null);
  }
  return payload as T;
}

export async function fetchBootstrap(): Promise<BootstrapData> {
  const data = await apiRequest<BootstrapData>(API_ROUTES.bootstrap);
  clearSyncNotice();
  return data;
}

export async function fetchProjects(): Promise<ProjectRecord[]> {
  const data = await apiRequest<{ projects: ProjectRecord[] }>(API_ROUTES.projects);
  return data.projects;
}

export async function fetchDirections(): Promise<DirectionRecord[]> {
  const data = await apiRequest<{ directions: DirectionRecord[] }>(API_ROUTES.directions);
  return data.directions;
}

export async function fetchRevision(): Promise<Revision> {
  const data = await apiRequest<{ revision: Revision }>(API_ROUTES.revision, undefined, {
    trackRevision: false,
  });
  return data.revision;
}

export async function fetchNotifications(
  limit = 50,
  offset = 0,
): Promise<{
  notifications: AppNotification[];
  unreadCount: number;
  total: number;
}> {
  return apiRequest<{ notifications: AppNotification[]; unreadCount: number; total: number }>(
    `${API_ROUTES.notifications}?limit=${limit}&offset=${offset}`,
    undefined,
    { trackRevision: false },
  );
}

export async function markNotificationRead(notificationId: string): Promise<{
  notification: AppNotification;
  unreadCount: number;
  total: number;
}> {
  return apiRequest<{ notification: AppNotification; unreadCount: number; total: number }>(
    apiNotificationReadPath(notificationId),
    { method: 'POST' },
    { trackRevision: false },
  );
}

export async function markAllNotificationsRead(): Promise<{
  ok: boolean;
  unreadCount: number;
  total: number;
}> {
  return apiRequest<{ ok: boolean; unreadCount: number; total: number }>(
    API_ROUTES.notificationsReadAll,
    {
      method: 'POST',
    },
    { trackRevision: false },
  );
}

export async function deleteNotification(
  notificationId: string,
): Promise<{ ok: boolean; unreadCount: number; total: number }> {
  return apiRequest<{ ok: boolean; unreadCount: number; total: number }>(
    `${API_ROUTES.notifications}/${encodeURIComponent(notificationId)}`,
    { method: 'DELETE' },
    { trackRevision: false },
  );
}

export async function clearReadNotifications(): Promise<{
  ok: boolean;
  removed: number;
  unreadCount: number;
  total: number;
}> {
  return apiRequest<{ ok: boolean; removed: number; unreadCount: number; total: number }>(
    API_ROUTES.notificationsClearRead,
    { method: 'POST' },
    { trackRevision: false },
  );
}

export async function fetchNotificationPreferences(): Promise<{
  preferences: NotificationPreferences;
  availableTypes: string[];
}> {
  return apiRequest<{ preferences: NotificationPreferences; availableTypes: string[] }>(
    API_ROUTES.notificationsPreferences,
    undefined,
    { trackRevision: false },
  );
}

export async function updateNotificationPreferences(
  patch: Partial<NotificationPreferences>,
): Promise<{ preferences: NotificationPreferences; availableTypes: string[] }> {
  return apiRequest<{ preferences: NotificationPreferences; availableTypes: string[] }>(
    API_ROUTES.notificationsPreferences,
    {
      method: 'PATCH',
      body: JSON.stringify(patch),
    },
    { trackRevision: false },
  );
}

export interface AuditEntry {
  id: number;
  createdAt: string;
  actorId: string;
  actorLogin: string;
  actorName: string;
  action: string;
  entityType: string;
  entityId: string;
  entityName: string;
  summary: string;
  details: Record<string, unknown>;
  ip: string;
}

export interface AuditResponse {
  entries: AuditEntry[];
  total: number;
  limit: number;
  offset: number;
  actions: string[];
}

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  'auth.login': 'Вход',
  'auth.login_failed': 'Неудачный вход',
  'auth.login_blocked': 'Вход заблокирован',
  'auth.logout': 'Выход',
  'auth.password_changed': 'Смена пароля',
  'auth.profile_updated': 'Профиль',
  'user.created': 'Создание пользователя',
  'user.updated': 'Изменение пользователя',
  'user.password_reset': 'Сброс пароля',
  'user.deleted': 'Удаление пользователя',
  'project.created': 'Создание проекта',
  'project.updated': 'Изменение проекта',
  'project.completed': 'Завершение проекта',
  'project.reopened': 'Возврат проекта',
  'project.owner_transferred': 'Передача прав автора',
  'project.deleted': 'Перемещение проекта в корзину',
  'project.restored': 'Восстановление проекта',
  'project.comment_added': 'Комментарий к проекту',
  'project.comment_deleted': 'Удаление комментария',
  'task.created': 'Создание задачи',
  'task.updated': 'Изменение задачи',
  'task.deleted': 'Перемещение задачи в корзину',
  'task.restored': 'Восстановление задачи',
  'direction.created': 'Создание направления',
  'direction.updated': 'Изменение направления',
  'direction.deleted': 'Удаление направления',
  'backup.downloaded': 'Скачивание бэкапа',
  'backup.restored': 'Восстановление базы',
  'mail.test_sent': 'Тест почты',
  'mail.test_failed': 'Ошибка теста почты',
  'mail.outbox_retried': 'Повтор очереди писем',
  'mail.outbox_failed': 'Письмо не отправлено',
  'report.sent': 'Плановый отчёт',
  'server.error': 'Ошибка сервера',
  'maintenance.sqlite': 'Обслуживание SQLite',
  'maintenance.sqlite_failed': 'Ошибка обслуживания SQLite',
  'notification.preferences_updated': 'Настройки уведомлений',
  'audit.exported': 'Экспорт аудита',
  'security.access_denied': 'Отказ доступа',
  'validation.error': 'Ошибка валидации',
};

export interface MailOutboxItem {
  id: string;
  to: string;
  subject: string;
  createdAt: string;
  sentAt: string | null;
  attempts: number;
  lastError: string;
  nextAttemptAt: string;
  status: 'sent' | 'pending' | 'failed';
}

export interface MailDiagnostics {
  configured: boolean;
  host: string;
  port: number | null;
  secure: boolean;
  from: string;
  user: string;
  rejectUnauthorized: boolean;
  requireTls: boolean;
  alertRecipients: string[];
  appUrl: string;
  outboxIntervalSeconds: number;
  outbox: {
    pending: number;
    failed: number;
    sent: number;
    digestQueued: number;
    items: MailOutboxItem[];
  };
}

export async function fetchMailStatus(): Promise<MailDiagnostics> {
  const data = await apiRequest<{ mail: MailDiagnostics }>('/api/admin/mail/status', undefined, {
    trackRevision: false,
  });
  return data.mail;
}

export async function sendTestMail(to: string): Promise<{ ok: boolean; recipients: string[] }> {
  return apiRequest<{ ok: boolean; recipients: string[] }>(
    '/api/admin/mail/test',
    { method: 'POST', body: JSON.stringify({ to }) },
    { trackRevision: false },
  );
}

export async function retryMailOutbox(): Promise<{
  ok: boolean;
  reset: number;
  mail: MailDiagnostics;
}> {
  return apiRequest<{ ok: boolean; reset: number; mail: MailDiagnostics }>(
    '/api/admin/mail/retry',
    { method: 'POST' },
    { trackRevision: false },
  );
}

export interface AuditFilterParams {
  action?: string;
  query?: string;
  actor?: string;
  from?: string;
  to?: string;
}

function buildAuditSearch(params: AuditFilterParams & { limit?: number; offset?: number }): string {
  const search = new URLSearchParams();
  if (params.limit) search.set('limit', String(params.limit));
  if (params.offset) search.set('offset', String(params.offset));
  if (params.action) search.set('action', params.action);
  if (params.query) search.set('q', params.query);
  if (params.actor) search.set('actor', params.actor);
  if (params.from) search.set('from', params.from);
  if (params.to) search.set('to', params.to);
  return search.toString();
}

export async function fetchAuditLog(
  params: AuditFilterParams & { limit?: number; offset?: number },
): Promise<AuditResponse> {
  const search = buildAuditSearch(params);
  return apiRequest<AuditResponse>(`${API_ROUTES.audit}${search ? `?${search}` : ''}`, undefined, {
    trackRevision: false,
  });
}

export interface SqliteMaintenanceResult {
  time: string;
  optimized: boolean;
  vacuumed: boolean;
  skippedVacuumReason: string | null;
  freeRatio: number;
  freelistPages: number;
  pageCount: number;
  beforeBytes: number;
  afterBytes: number;
  error: string | null;
}

export async function runSqliteMaintenance(vacuum: boolean): Promise<{
  result: SqliteMaintenanceResult;
  metrics: Record<string, unknown>;
}> {
  return apiRequest<{ result: SqliteMaintenanceResult; metrics: Record<string, unknown> }>(
    API_ROUTES.adminMaintenanceSqlite,
    { method: 'POST', body: JSON.stringify({ vacuum }) },
    { trackRevision: false },
  );
}

export async function downloadAuditExport(
  format: 'csv' | 'json',
  params: AuditFilterParams,
): Promise<Blob> {
  const search = buildAuditSearch(params);
  const query = search ? `format=${format}&${search}` : `format=${format}`;
  const response = await fetch(`${API_ROUTES.audit}/export?${query}`, {
    credentials: 'same-origin',
    cache: 'no-store',
  });
  if (!response.ok) {
    let message = `Не удалось экспортировать журнал (${response.status})`;
    try {
      const payload = (await response.json()) as { error?: string };
      if (payload?.error) message = payload.error;
    } catch {
      // ignore parse errors
    }
    throw new ApiError(message, response.status);
  }
  return response.blob();
}

export async function createProject(data: ProjectInput): Promise<ProjectRecord> {
  const result = await apiRequest<{ project: ProjectRecord }>(API_ROUTES.projects, {
    method: 'POST',
    body: JSON.stringify(data),
  });
  clearSyncNotice();
  return result.project;
}

export async function updateProject(
  projectId: string,
  expectedVersion: number,
  patch: ProjectInput,
): Promise<ProjectRecord> {
  const result = await apiRequest<{ project: ProjectRecord }>(apiProjectPath(projectId), {
    method: 'PATCH',
    body: JSON.stringify({ expectedVersion, patch }),
  });
  clearSyncNotice();
  return result.project;
}

export async function completeProject(
  projectId: string,
  expectedVersion: number,
): Promise<ProjectRecord> {
  const result = await apiRequest<{ project: ProjectRecord }>(
    apiProjectActionPath(projectId, 'complete'),
    { method: 'POST', body: JSON.stringify({ expectedVersion }) },
  );
  clearSyncNotice();
  return result.project;
}

export async function reopenProject(
  projectId: string,
  expectedVersion: number,
): Promise<ProjectRecord> {
  const result = await apiRequest<{ project: ProjectRecord }>(
    apiProjectActionPath(projectId, 'reopen'),
    { method: 'POST', body: JSON.stringify({ expectedVersion }) },
  );
  clearSyncNotice();
  return result.project;
}

export async function fetchProjectHistory(
  projectId: string,
  limit = 50,
  offset = 0,
): Promise<{ entries: AuditEntry[]; total: number; limit: number; offset: number }> {
  return apiRequest<{ entries: AuditEntry[]; total: number; limit: number; offset: number }>(
    `${apiProjectActionPath(projectId, 'history')}?limit=${limit}&offset=${offset}`,
    undefined,
    { trackRevision: false },
  );
}

export async function fetchProjectComments(projectId: string): Promise<ProjectComment[]> {
  const data = await apiRequest<{ comments: ProjectComment[] }>(
    apiProjectActionPath(projectId, 'comments'),
    undefined,
    { trackRevision: false },
  );
  return data.comments;
}

export type BulkTaskAction = 'complete' | 'reopen' | 'set-end-date' | 'set-assignees' | 'delete';

export async function bulkUpdateTasks(
  projectId: string,
  expectedVersion: number,
  payload: {
    action: BulkTaskAction;
    taskIds: string[];
    endDate?: string;
    assigneeIds?: string[];
  },
): Promise<ProjectRecord> {
  const result = await apiRequest<{ project: ProjectRecord }>(
    `${apiProjectActionPath(projectId, 'tasks')}/bulk`,
    { method: 'POST', body: JSON.stringify({ expectedVersion, ...payload }) },
  );
  clearSyncNotice();
  return result.project;
}

export async function createProjectComment(
  projectId: string,
  input: {
    text: string;
    attachmentUrl?: string;
    attachmentName?: string;
    attachmentId?: string;
  },
): Promise<ProjectComment> {
  const data = await apiRequest<{ comment: ProjectComment }>(
    apiProjectActionPath(projectId, 'comments'),
    { method: 'POST', body: JSON.stringify(input) },
  );
  return data.comment;
}

export async function uploadProjectAttachment(
  projectId: string,
  file: File,
): Promise<ProjectCommentAttachment> {
  const response = await fetch(
    `${apiProjectActionPath(projectId, 'attachments')}?name=${encodeURIComponent(file.name)}`,
    {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': file.type || 'application/octet-stream' },
      body: file,
    },
  );
  let payload: { attachment?: ProjectCommentAttachment; error?: string } = {};
  try {
    payload = (await response.json()) as typeof payload;
  } catch {
    // ignore parse errors
  }
  if (!response.ok || !payload.attachment) {
    throw new ApiError(
      payload.error || `Не удалось загрузить файл (${response.status})`,
      response.status,
    );
  }
  return payload.attachment;
}

export async function deleteProjectAttachment(
  projectId: string,
  attachmentId: string,
): Promise<void> {
  await apiRequest(
    `${apiProjectActionPath(projectId, 'attachments')}/${encodeURIComponent(attachmentId)}`,
    { method: 'DELETE' },
  );
}

export async function deleteProjectComment(projectId: string, commentId: string): Promise<void> {
  await apiRequest(
    `${apiProjectActionPath(projectId, 'comments')}/${encodeURIComponent(commentId)}`,
    { method: 'DELETE' },
  );
}

export async function fetchFilterPresets(): Promise<FilterPreset[]> {
  const data = await apiRequest<{ presets: FilterPreset[] }>(API_ROUTES.filterPresets, undefined, {
    trackRevision: false,
  });
  return data.presets;
}

export async function createFilterPreset(
  name: string,
  filters: WorkspaceFilterPayload,
): Promise<FilterPreset> {
  const data = await apiRequest<{ preset: FilterPreset }>(API_ROUTES.filterPresets, {
    method: 'POST',
    body: JSON.stringify({ name, filters }),
  });
  return data.preset;
}

export async function deleteFilterPreset(presetId: string): Promise<void> {
  await apiRequest(`${API_ROUTES.filterPresets}/${encodeURIComponent(presetId)}`, {
    method: 'DELETE',
  });
}

export async function fetchTrash(): Promise<TrashData> {
  const data = await apiRequest<TrashData>(API_ROUTES.adminTrash, undefined, {
    trackRevision: false,
  });
  return data;
}

export async function restoreTrashProject(projectId: string): Promise<void> {
  await apiRequest(`${API_ROUTES.adminTrash}/projects/${encodeURIComponent(projectId)}/restore`, {
    method: 'POST',
  });
}

export async function restoreTrashTask(taskId: string): Promise<void> {
  await apiRequest(`${API_ROUTES.adminTrash}/tasks/${encodeURIComponent(taskId)}/restore`, {
    method: 'POST',
  });
}

export async function transferProjectOwner(
  projectId: string,
  expectedVersion: number,
  newOwnerId: string,
): Promise<ProjectRecord> {
  const result = await apiRequest<{ project: ProjectRecord }>(
    apiProjectActionPath(projectId, 'transfer-owner'),
    { method: 'POST', body: JSON.stringify({ expectedVersion, newOwnerId }) },
  );
  clearSyncNotice();
  return result.project;
}

export async function deleteProject(projectId: string, expectedVersion: number): Promise<void> {
  await apiRequest(apiProjectPath(projectId), {
    method: 'DELETE',
    body: JSON.stringify({ expectedVersion }),
  });
  clearSyncNotice();
}

export async function createTask(
  projectId: string,
  expectedVersion: number,
  parentTaskId: string | null,
  task: TaskInput,
): Promise<ProjectRecord> {
  const result = await apiRequest<{ project: ProjectRecord }>(
    apiProjectActionPath(projectId, 'tasks'),
    {
      method: 'POST',
      body: JSON.stringify({ expectedVersion, parentTaskId, task }),
    },
  );
  clearSyncNotice();
  return result.project;
}

export async function updateTask(
  projectId: string,
  taskId: string,
  expectedVersion: number,
  patch: TaskInput,
): Promise<ProjectRecord> {
  const result = await apiRequest<{ project: ProjectRecord }>(apiTaskPath(projectId, taskId), {
    method: 'PATCH',
    body: JSON.stringify({ expectedVersion, patch }),
  });
  clearSyncNotice();
  return result.project;
}

export async function deleteTask(
  projectId: string,
  taskId: string,
  expectedVersion: number,
): Promise<ProjectRecord> {
  const result = await apiRequest<{ project: ProjectRecord }>(apiTaskPath(projectId, taskId), {
    method: 'DELETE',
    body: JSON.stringify({ expectedVersion }),
  });
  clearSyncNotice();
  return result.project;
}

export async function createDirection(name: string, colorId: string): Promise<DirectionRecord> {
  const result = await apiRequest<{ direction: DirectionRecord }>(API_ROUTES.directions, {
    method: 'POST',
    body: JSON.stringify({ name, colorId }),
  });
  clearSyncNotice();
  return result.direction;
}

export async function updateDirection(
  directionId: string,
  expectedVersion: number,
  patch: { name: string; colorId: string },
): Promise<DirectionRecord> {
  const result = await apiRequest<{ direction: DirectionRecord }>(apiDirectionPath(directionId), {
    method: 'PATCH',
    body: JSON.stringify({ expectedVersion, patch }),
  });
  clearSyncNotice();
  return result.direction;
}

export async function deleteDirection(directionId: string, expectedVersion: number): Promise<void> {
  await apiRequest(apiDirectionPath(directionId), {
    method: 'DELETE',
    body: JSON.stringify({ expectedVersion }),
  });
  clearSyncNotice();
}

export async function downloadDatabaseBackup(): Promise<Blob> {
  let response: Response;
  try {
    response = await fetch(API_ROUTES.adminBackup, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
    });
  } catch {
    throw new ApiError('Нет связи с сервером. Проверьте подключение к сети.', 0);
  }
  if (!response.ok) {
    let message = `Не удалось скачать резервную копию (${response.status})`;
    try {
      const payload = (await response.json()) as { error?: string };
      if (payload?.error) message = payload.error;
    } catch {
      // ignore parse errors
    }
    throw new ApiError(message, response.status);
  }
  return response.blob();
}

export async function restoreDatabaseBackup(file: File): Promise<{ ok: boolean; error?: string }> {
  let buffer: ArrayBuffer;
  try {
    buffer = await file.arrayBuffer();
  } catch {
    return { ok: false, error: 'Не удалось прочитать выбранный файл' };
  }
  let response: Response;
  try {
    response = await fetch(API_ROUTES.adminRestore, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: buffer,
    });
  } catch {
    return { ok: false, error: 'Нет связи с сервером. Проверьте подключение к сети.' };
  }
  let payload: { error?: string; revision?: unknown } | null = null;
  const text = await response.text();
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }
  if (!response.ok) {
    return {
      ok: false,
      error: payload?.error ?? `Не удалось восстановить базу (${response.status})`,
    };
  }
  rememberRevision(payload);
  clearSyncNotice();
  return { ok: true };
}
