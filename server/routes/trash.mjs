import { httpError, sendJson } from '../http.mjs';

export function TrashRoutes(ctx) {
  const {
    statements,
    nowIso,
    withTransaction,
    bumpRevision,
    getRevisions,
    writeAudit,
    requireAdmin,
    TRASH_RETENTION_DAYS,
  } = ctx;
  return async function handleTrashRoutes(req, res, _url, method, pathname) {
    if (pathname === '/api/admin/trash' && method === 'GET') {
      requireAdmin(req);
      const projects = statements.listDeletedProjectRows.all().map((row) => ({
        id: row.id,
        name: row.name,
        ownerId: row.owner_id,
        deletedAt: row.deleted_at,
        deletedBy: row.deleted_by,
      }));
      const tasks = statements.listDeletedTaskRows.all().map((row) => ({
        id: row.id,
        title: row.title,
        projectId: row.project_id,
        projectName: row.project_name,
        deletedAt: row.deleted_at,
        deletedBy: row.deleted_by,
      }));
      sendJson(res, 200, {
        retentionDays: TRASH_RETENTION_DAYS,
        projects,
        tasks,
      });
      return;
    }

    const restoreProjectMatch = pathname.match(/^\/api\/admin\/trash\/projects\/([^/]+)\/restore$/);
    if (restoreProjectMatch && method === 'POST') {
      const auth = requireAdmin(req);
      const projectId = decodeURIComponent(restoreProjectMatch[1]);
      const row = statements.getDeletedProjectRow.get(projectId);
      if (!row) throw httpError(404, 'Проект в корзине не найден');
      withTransaction(() => {
        const restoredAt = nowIso();
        statements.restoreProjectRow.run(restoredAt, projectId);
        bumpRevision('projects_revision');
        writeAudit(req, {
          actor: auth.user,
          action: 'project.restored',
          entityType: 'project',
          entityId: row.id,
          entityName: row.name,
          summary: `Проект «${row.name}» восстановлен из корзины`,
        });
      });
      sendJson(res, 200, { ok: true, revision: getRevisions() });
      return;
    }

    const restoreTaskMatch = pathname.match(/^\/api\/admin\/trash\/tasks\/([^/]+)\/restore$/);
    if (restoreTaskMatch && method === 'POST') {
      const auth = requireAdmin(req);
      const taskId = decodeURIComponent(restoreTaskMatch[1]);
      const row = statements.getDeletedTaskRow.get(taskId);
      if (!row) throw httpError(404, 'Задача в корзине не найдена');
      withTransaction(() => {
        const restoredAt = nowIso();
        statements.restoreTaskSubtree.run(taskId, row.project_id, row.project_id, restoredAt);
        bumpRevision('projects_revision');
        writeAudit(req, {
          actor: auth.user,
          action: 'task.restored',
          entityType: 'task',
          entityId: row.id,
          entityName: row.title,
          summary: `Задача «${row.title}» восстановлена из корзины (проект «${row.project_name}»)`,
          details: { projectId: row.project_id },
        });
      });
      sendJson(res, 200, { ok: true, revision: getRevisions() });
      return;
    }

    return false;
  };
}
