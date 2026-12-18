export const NOTIFICATION_TYPE_IDS = ['project', 'task', 'account', 'welcome', 'reminder'];
export const DEFAULT_EMAIL_RETRY_BACKOFF_SECONDS = [60, 300, 900, 3600];

export function mapNotificationRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    message: row.message,
    projectId: row.project_id ?? '',
    taskId: row.task_id ?? '',
    actorId: row.actor_id ?? '',
    createdAt: row.created_at,
    readAt: row.read_at ?? null,
  };
}

export function parseRetryBackoffSeconds(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return DEFAULT_EMAIL_RETRY_BACKOFF_SECONDS;
  }
  const parsed = String(raw)
    .split(',')
    .map((item) => Number(item.trim()))
    .filter((value) => Number.isFinite(value) && value > 0);
  return parsed.length > 0 ? parsed : DEFAULT_EMAIL_RETRY_BACKOFF_SECONDS;
}
