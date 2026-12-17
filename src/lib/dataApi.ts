import type { DirectionRecord } from './directionsStore';
import type { ProjectInput, ProjectRecord, TaskInput } from './projectsStore';
import { clearSyncNotice, showSyncNotice } from './sync';

export interface Revision {
  projects: number;
  directions: number;
}

export interface BootstrapData {
  projects: ProjectRecord[];
  directions: DirectionRecord[];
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

let knownRevision: Revision = { projects: 0, directions: 0 };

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

export async function deleteProject(
  projectId: string,
  expectedVersion: number,
): Promise<void> {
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

export async function createDirection(
  name: string,
  colorId: string,
): Promise<DirectionRecord> {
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

export async function deleteDirection(
  directionId: string,
  expectedVersion: number,
): Promise<void> {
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

export async function restoreDatabaseBackup(
  file: File,
): Promise<{ ok: boolean; error?: string }> {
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
