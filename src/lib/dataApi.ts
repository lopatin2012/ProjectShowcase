import type { DirectionRecord } from './directionsStore';
import type { ProjectInput, ProjectRecord, TaskInput } from './projectsStore';
import { clearSyncNotice, showSyncNotice } from './sync';

export interface Revision {
  projects: number;
  directions: number;
  notifications: number;
}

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
  revision: Revision;
}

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
  const data = await apiRequest<BootstrapData>('/api/bootstrap');
  clearSyncNotice();
  return data;
}

export async function fetchProjects(): Promise<ProjectRecord[]> {
  const data = await apiRequest<{ projects: ProjectRecord[] }>('/api/projects');
  return data.projects;
}

export async function fetchDirections(): Promise<DirectionRecord[]> {
  const data = await apiRequest<{ directions: DirectionRecord[] }>('/api/directions');
  return data.directions;
}

export async function fetchRevision(): Promise<Revision> {
  const data = await apiRequest<{ revision: Revision }>('/api/revision', undefined, {
    trackRevision: false,
  });
  return data.revision;
}

export async function fetchNotifications(): Promise<{
  notifications: AppNotification[];
  unreadCount: number;
}> {
  return apiRequest<{ notifications: AppNotification[]; unreadCount: number }>(
    '/api/notifications',
    undefined,
    { trackRevision: false },
  );
}

export async function markNotificationRead(notificationId: string): Promise<{
  notification: AppNotification;
  unreadCount: number;
}> {
  return apiRequest<{ notification: AppNotification; unreadCount: number }>(
    `/api/notifications/${encodeURIComponent(notificationId)}/read`,
    { method: 'POST' },
    { trackRevision: false },
  );
}

export async function markAllNotificationsRead(): Promise<{ ok: boolean; unreadCount: number }> {
  return apiRequest<{ ok: boolean; unreadCount: number }>(
    '/api/notifications/read-all',
    {
      method: 'POST',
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
  'project.deleted': 'Удаление проекта',
  'task.created': 'Создание задачи',
  'task.updated': 'Изменение задачи',
  'task.deleted': 'Удаление задачи',
  'direction.created': 'Создание направления',
  'direction.updated': 'Изменение направления',
  'direction.deleted': 'Удаление направления',
  'backup.downloaded': 'Скачивание бэкапа',
  'backup.restored': 'Восстановление базы',
  'mail.test_sent': 'Тест почты',
  'mail.test_failed': 'Ошибка теста почты',
  'mail.outbox_retried': 'Повтор очереди писем',
  'mail.outbox_failed': 'Письмо не отправлено',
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

export async function fetchAuditLog(params: {
  limit?: number;
  offset?: number;
  action?: string;
  query?: string;
}): Promise<AuditResponse> {
  const search = new URLSearchParams();
  if (params.limit) search.set('limit', String(params.limit));
  if (params.offset) search.set('offset', String(params.offset));
  if (params.action) search.set('action', params.action);
  if (params.query) search.set('q', params.query);
  const suffix = search.toString() ? `?${search.toString()}` : '';
  return apiRequest<AuditResponse>(`/api/audit${suffix}`, undefined, { trackRevision: false });
}

export async function createProject(data: ProjectInput): Promise<ProjectRecord> {
  const result = await apiRequest<{ project: ProjectRecord }>('/api/projects', {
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
  const result = await apiRequest<{ project: ProjectRecord }>(
    `/api/projects/${encodeURIComponent(projectId)}`,
    { method: 'PATCH', body: JSON.stringify({ expectedVersion, patch }) },
  );
  clearSyncNotice();
  return result.project;
}

export async function completeProject(
  projectId: string,
  expectedVersion: number,
): Promise<ProjectRecord> {
  const result = await apiRequest<{ project: ProjectRecord }>(
    `/api/projects/${encodeURIComponent(projectId)}/complete`,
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
    `/api/projects/${encodeURIComponent(projectId)}/reopen`,
    { method: 'POST', body: JSON.stringify({ expectedVersion }) },
  );
  clearSyncNotice();
  return result.project;
}

export async function deleteProject(projectId: string, expectedVersion: number): Promise<void> {
  await apiRequest(`/api/projects/${encodeURIComponent(projectId)}`, {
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
    `/api/projects/${encodeURIComponent(projectId)}/tasks`,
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
  const result = await apiRequest<{ project: ProjectRecord }>(
    `/api/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}`,
    { method: 'PATCH', body: JSON.stringify({ expectedVersion, patch }) },
  );
  clearSyncNotice();
  return result.project;
}

export async function deleteTask(
  projectId: string,
  taskId: string,
  expectedVersion: number,
): Promise<ProjectRecord> {
  const result = await apiRequest<{ project: ProjectRecord }>(
    `/api/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}`,
    { method: 'DELETE', body: JSON.stringify({ expectedVersion }) },
  );
  clearSyncNotice();
  return result.project;
}

export async function createDirection(name: string, colorId: string): Promise<DirectionRecord> {
  const result = await apiRequest<{ direction: DirectionRecord }>('/api/directions', {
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
  const result = await apiRequest<{ direction: DirectionRecord }>(
    `/api/directions/${encodeURIComponent(directionId)}`,
    { method: 'PATCH', body: JSON.stringify({ expectedVersion, patch }) },
  );
  clearSyncNotice();
  return result.direction;
}

export async function deleteDirection(directionId: string, expectedVersion: number): Promise<void> {
  await apiRequest(`/api/directions/${encodeURIComponent(directionId)}`, {
    method: 'DELETE',
    body: JSON.stringify({ expectedVersion }),
  });
  clearSyncNotice();
}

export async function downloadDatabaseBackup(): Promise<Blob> {
  let response: Response;
  try {
    response = await fetch('/api/admin/backup', {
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
    response = await fetch('/api/admin/restore', {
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
