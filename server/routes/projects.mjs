import { randomUUID } from 'node:crypto';
import { mapAuditRow } from '../audit.mjs';
import { httpError, readJsonBody, sendJson } from '../http.mjs';
import { ROLE_LABELS as ROLE_LABELS_SERVER } from '../roles.mjs';
import { isPlainObject, sanitizeProjectServer } from '../validation.mjs';

export function ProjectsRoutes(ctx) {
  const {
    db,
    statements,
    nowIso,
    todayIso,
    withTransaction,
    bumpRevision,
    getRevisions,
    loadAllProjects,
    loadDirections,
    getProject,
    insertProjectRecord,
    updateProjectRecord,
    makeRescheduleTask,
    formatDateIso,
    requireExpectedVersion,
    isAdmin,
    hasCapability,
    roleOf,
    requireAuth,
    createNotifications,
    writeAudit,
    loadNotificationsForUser,
    NOTIFICATIONS_LIMIT,
  } = ctx;
  return async function handleProjectsRoutes(req, res, url, method, pathname) {
    if (pathname === '/api/bootstrap' && method === 'GET') {
      const auth = requireAuth(req);
      sendJson(res, 200, {
        projects: loadAllProjects(),
        directions: loadDirections(),
        notifications: loadNotificationsForUser(auth.user.id, NOTIFICATIONS_LIMIT, 0),
        notificationsTotal: statements.countNotificationsByUser.get(auth.user.id)?.count ?? 0,
        revision: getRevisions(),
      });
      return;
    }

    if (pathname === '/api/revision' && method === 'GET') {
      requireAuth(req);
      sendJson(res, 200, { revision: getRevisions() });
      return;
    }

    if (pathname === '/api/projects' && method === 'GET') {
      requireAuth(req);
      sendJson(res, 200, { projects: loadAllProjects(), revision: getRevisions() });
      return;
    }

    if (pathname === '/api/projects' && method === 'POST') {
      const auth = requireAuth(req);
      if (!hasCapability(auth.user, 'createProject')) {
        throw httpError(403, 'Создавать проекты могут администратор, разработчик и инженер');
      }
      const body = await readJsonBody(req);
      const raw = {
        ...body,
        id: `project-${randomUUID()}`,
        ownerId: body.ownerId || auth.user.id,
        completed: false,
        createdAt: nowIso(),
        tasks: [],
      };
      const project = sanitizeProjectServer(raw);
      if (!isAdmin(auth.user)) {
        if (project.ownerId !== auth.user.id) {
          throw httpError(
            403,
            'Назначить автором проекта другого пользователя может только администратор',
          );
        }
        if (!project.memberIds.includes(auth.user.id)) {
          throw httpError(403, 'Создатель должен быть участником проекта');
        }
      }
      if (!project.memberIds.includes(project.ownerId)) {
        throw httpError(400, 'Автор проекта должен быть его участником');
      }
      let created;
      withTransaction(() => {
        created = insertProjectRecord(project);
        bumpRevision('projects_revision');
        createNotifications({
          recipientIds: [project.ownerId, ...project.memberIds],
          type: 'project',
          title: 'Новый проект',
          message: `Вы добавлены в проект «${project.name}».`,
          projectId: created.id,
          actorId: auth.user.id,
        });
        writeAudit(req, {
          actor: auth.user,
          action: 'project.created',
          entityType: 'project',
          entityId: created.id,
          entityName: created.name,
          summary: `Создан проект «${created.name}»`,
          details: {
            ownerId: created.ownerId,
            importance: created.importance,
            startDate: created.startDate,
            endDate: created.endDate,
          },
        });
      });
      sendJson(res, 201, { project: created, revision: getRevisions() });
      return;
    }

    const projectCompleteMatch = pathname.match(/^\/api\/projects\/([^/]+)\/complete$/);
    if (projectCompleteMatch && method === 'POST') {
      const auth = requireAuth(req);
      const projectId = decodeURIComponent(projectCompleteMatch[1]);
      const existing = getProject(projectId);
      if (!existing) throw httpError(404, 'Проект не найден');
      const body = await readJsonBody(req);
      requireExpectedVersion(body.expectedVersion, existing.version, { currentProject: existing });
      if (
        !isAdmin(auth.user) &&
        existing.ownerId !== auth.user.id &&
        !hasCapability(auth.user, 'manageAnyProject')
      ) {
        throw httpError(
          403,
          'Завершить проект может автор, начальник подразделения или администратор',
        );
      }
      if (existing.completed) {
        sendJson(res, 200, { project: existing, revision: getRevisions() });
        return;
      }
      let updated;
      withTransaction(() => {
        updated = updateProjectRecord(
          existing,
          { ...existing, endDate: todayIso() },
          { completedOverride: true },
        );
        bumpRevision('projects_revision');
        createNotifications({
          recipientIds: [existing.ownerId, ...existing.memberIds],
          type: 'project',
          title: 'Проект завершён',
          message: `Проект «${existing.name}» завершён.`,
          projectId: existing.id,
          actorId: auth.user.id,
        });
        writeAudit(req, {
          actor: auth.user,
          action: 'project.completed',
          entityType: 'project',
          entityId: existing.id,
          entityName: existing.name,
          summary: `Проект «${existing.name}» завершён`,
        });
      });
      sendJson(res, 200, { project: updated, revision: getRevisions() });
      return;
    }

    const projectReopenMatch = pathname.match(/^\/api\/projects\/([^/]+)\/reopen$/);
    if (projectReopenMatch && method === 'POST') {
      const auth = requireAuth(req);
      if (!hasCapability(auth.user, 'reopenProject')) {
        throw httpError(
          403,
          'Возвращать проект в работу могут администратор или начальник подразделения',
        );
      }
      const projectId = decodeURIComponent(projectReopenMatch[1]);
      const existing = getProject(projectId);
      if (!existing) throw httpError(404, 'Проект не найден');
      const body = await readJsonBody(req);
      requireExpectedVersion(body.expectedVersion, existing.version, { currentProject: existing });
      if (!existing.completed) {
        sendJson(res, 200, { project: existing, revision: getRevisions() });
        return;
      }
      const today = todayIso();
      const nextEndDate = existing.endDate && existing.endDate > today ? existing.endDate : today;
      const assigneeId = existing.memberIds.includes(existing.ownerId)
        ? existing.ownerId
        : existing.memberIds.includes(auth.user.id)
          ? auth.user.id
          : null;
      const actorName =
        [auth.user.last_name, auth.user.first_name].filter(Boolean).join(' ') || auth.user.login;
      const reopenTask = {
        id: `task-${randomUUID()}`,
        title: 'Возврат проекта в работу',
        description: `Проект «${existing.name}» возвращён в работу (${ROLE_LABELS_SERVER[roleOf(auth.user)] ?? auth.user.role}: ${actorName}) ${formatDateIso(today)}.`,
        baseCost: 5,
        startDate: today,
        endDate: nextEndDate,
        completed: false,
        creatorId: auth.user.id,
        assigneeIds: assigneeId ? [assigneeId] : [],
        assigneeId,
        createdAt: nowIso(),
        children: [],
      };
      let updated;
      withTransaction(() => {
        updated = updateProjectRecord(
          existing,
          { ...existing, endDate: nextEndDate },
          { completedOverride: false, autoRescheduleTask: reopenTask },
        );
        bumpRevision('projects_revision');
        createNotifications({
          recipientIds: [existing.ownerId, ...existing.memberIds],
          type: 'project',
          title: 'Проект возвращён в работу',
          message: `Проект «${existing.name}» возвращён в работу.`,
          projectId: existing.id,
          actorId: auth.user.id,
        });
        createNotifications({
          recipientIds: reopenTask.assigneeIds,
          type: 'task',
          title: 'Вам назначена задача',
          message: `Проект «${existing.name}»: задача «${reopenTask.title}».`,
          projectId: existing.id,
          taskId: reopenTask.id,
          actorId: auth.user.id,
        });
        writeAudit(req, {
          actor: auth.user,
          action: 'project.reopened',
          entityType: 'project',
          entityId: existing.id,
          entityName: existing.name,
          summary: `Проект «${existing.name}» возвращён в работу`,
        });
      });
      sendJson(res, 200, { project: updated, revision: getRevisions() });
      return;
    }

    const projectTransferOwnerMatch = pathname.match(/^\/api\/projects\/([^/]+)\/transfer-owner$/);
    if (projectTransferOwnerMatch && method === 'POST') {
      const auth = requireAuth(req);
      const projectId = decodeURIComponent(projectTransferOwnerMatch[1]);
      const existing = getProject(projectId);
      if (!existing) throw httpError(404, 'Проект не найден');
      const body = await readJsonBody(req);
      requireExpectedVersion(body.expectedVersion, existing.version, { currentProject: existing });
      // Передавать права владения может только текущий автор проекта (ownerId).
      if (existing.ownerId !== auth.user.id) {
        throw httpError(403, 'Передать права владения проектом может только автор проекта');
      }
      const newOwnerId = typeof body.newOwnerId === 'string' ? body.newOwnerId.trim() : '';
      if (!newOwnerId) throw httpError(400, 'Выберите нового автора проекта');
      if (newOwnerId === existing.ownerId) {
        throw httpError(400, 'Вы уже являетесь автором проекта');
      }
      const newOwner = statements.getUserById.get(newOwnerId);
      if (!newOwner) throw httpError(400, 'Пользователь для передачи прав не найден');
      const memberIds = existing.memberIds.includes(newOwnerId)
        ? existing.memberIds
        : [...existing.memberIds, newOwnerId];
      const nextProject = sanitizeProjectServer({
        ...existing,
        ownerId: newOwnerId,
        memberIds,
      });
      let updated;
      withTransaction(() => {
        updated = updateProjectRecord(existing, nextProject);
        bumpRevision('projects_revision');
        createNotifications({
          recipientIds: [newOwnerId],
          type: 'project',
          title: 'Вы назначены автором проекта',
          message: `Вы назначены автором проекта «${existing.name}».`,
          projectId: existing.id,
          actorId: auth.user.id,
        });
        writeAudit(req, {
          actor: auth.user,
          action: 'project.owner_transferred',
          entityType: 'project',
          entityId: existing.id,
          entityName: existing.name,
          summary: `Переданы права автора проекта «${existing.name}»`,
          details: {
            previousOwnerId: existing.ownerId,
            newOwnerId,
          },
        });
      });
      sendJson(res, 200, { project: updated, revision: getRevisions() });
      return;
    }

    const projectHistoryMatch = pathname.match(/^\/api\/projects\/([^/]+)\/history$/);
    if (projectHistoryMatch && method === 'GET') {
      requireAuth(req);
      const projectId = decodeURIComponent(projectHistoryMatch[1]);
      const existing = getProject(projectId);
      if (!existing) throw httpError(404, 'Проект не найден');
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 50));
      const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
      const whereSql = `((entity_type = 'project' AND entity_id = ?) OR (entity_type = 'task' AND json_extract(details, '$.projectId') = ?))`;
      const total =
        db
          .prepare(`SELECT COUNT(*) AS count FROM audit_log WHERE ${whereSql}`)
          .get(projectId, projectId)?.count ?? 0;
      const entries = db
        .prepare(`SELECT * FROM audit_log WHERE ${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`)
        .all(projectId, projectId, limit, offset)
        .map(mapAuditRow);
      sendJson(res, 200, { entries, total, limit, offset });
      return;
    }

    const projectMatch = pathname.match(/^\/api\/projects\/([^/]+)$/);
    if (projectMatch && (method === 'PATCH' || method === 'DELETE')) {
      const auth = requireAuth(req);
      const projectId = decodeURIComponent(projectMatch[1]);
      const existing = getProject(projectId);
      if (!existing) throw httpError(404, 'Проект не найден');
      const body = await readJsonBody(req);
      requireExpectedVersion(body.expectedVersion, existing.version, { currentProject: existing });
      const isOwner = existing.ownerId === auth.user.id;
      if (!isAdmin(auth.user) && !isOwner && !hasCapability(auth.user, 'manageAnyProject')) {
        throw httpError(
          403,
          'Редактировать проект может автор, начальник подразделения или администратор',
        );
      }

      if (method === 'DELETE') {
        if (!hasCapability(auth.user, 'deleteProject')) {
          throw httpError(
            403,
            'Удалять проекты могут администратор, начальник подразделения, руководитель направления и разработчик',
          );
        }
        withTransaction(() => {
          const deletedAt = nowIso();
          statements.softDeleteProjectRow.run(deletedAt, auth.user.id, deletedAt, projectId);
          bumpRevision('projects_revision');
          createNotifications({
            recipientIds: [existing.ownerId, ...existing.memberIds],
            type: 'project',
            title: 'Проект перемещён в корзину',
            message: `Проект «${existing.name}» перемещён в корзину.`,
            actorId: auth.user.id,
          });
          writeAudit(req, {
            actor: auth.user,
            action: 'project.deleted',
            entityType: 'project',
            entityId: existing.id,
            entityName: existing.name,
            summary: `Проект «${existing.name}» перемещён в корзину`,
            details: { ownerId: existing.ownerId, tasks: existing.tasks.length },
          });
        });
        sendJson(res, 200, { ok: true, revision: getRevisions() });
        return;
      }

      const patch = isPlainObject(body.patch) ? body.patch : {};
      const mergedRaw = {
        ...existing,
        ...patch,
        id: existing.id,
        completed: existing.completed,
        createdAt: existing.createdAt,
        tasks: existing.tasks,
      };
      const project = sanitizeProjectServer(mergedRaw);
      if (!isAdmin(auth.user) && project.ownerId !== existing.ownerId) {
        throw httpError(
          403,
          'Сменить автора в форме может только администратор; автор может передать права кнопкой «Передать права»',
        );
      }
      if (!project.memberIds.includes(project.ownerId)) {
        throw httpError(400, 'Автор проекта должен быть его участником');
      }
      const today = todayIso();
      const wasOverdue = !existing.completed && existing.endDate && existing.endDate < today;
      let autoRescheduleTask = null;
      if (wasOverdue && project.endDate !== existing.endDate && project.endDate) {
        autoRescheduleTask = makeRescheduleTask(
          `Проект «${existing.name}»: дата завершения перенесена с ${formatDateIso(existing.endDate)} на ${formatDateIso(project.endDate)}.`,
          project.endDate,
          project,
          auth.user.id,
        );
      }
      const addedMembers = project.memberIds.filter((id) => !existing.memberIds.includes(id));
      const ownerChanged = project.ownerId !== existing.ownerId;
      const changedFields = Object.keys(patch).filter(
        (key) => JSON.stringify(patch[key]) !== JSON.stringify(existing[key]),
      );
      let updated;
      withTransaction(() => {
        updated = updateProjectRecord(existing, project, { autoRescheduleTask });
        bumpRevision('projects_revision');
        if (addedMembers.length > 0) {
          createNotifications({
            recipientIds: addedMembers,
            type: 'project',
            title: 'Вас добавили в проект',
            message: `Вы добавлены в команду проекта «${project.name}».`,
            projectId: existing.id,
            actorId: auth.user.id,
          });
        }
        if (ownerChanged) {
          createNotifications({
            recipientIds: [project.ownerId],
            type: 'project',
            title: 'Вы назначены автором проекта',
            message: `Вы назначены автором проекта «${project.name}».`,
            projectId: existing.id,
            actorId: auth.user.id,
          });
        }
        if (autoRescheduleTask) {
          createNotifications({
            recipientIds: autoRescheduleTask.assigneeIds,
            type: 'task',
            title: 'Вам назначена задача',
            message: `Проект «${project.name}»: задача «${autoRescheduleTask.title}».`,
            projectId: existing.id,
            taskId: autoRescheduleTask.id,
            actorId: auth.user.id,
          });
        }
        writeAudit(req, {
          actor: auth.user,
          action: 'project.updated',
          entityType: 'project',
          entityId: existing.id,
          entityName: project.name,
          summary: `Изменён проект «${project.name}»`,
          details: {
            changedFields,
            ownerId: project.ownerId,
            importance: project.importance,
            startDate: project.startDate,
            endDate: project.endDate,
            memberIds: project.memberIds,
          },
        });
      });
      sendJson(res, 200, { project: updated, revision: getRevisions() });
      return;
    }
    return false;
  };
}
