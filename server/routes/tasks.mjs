import { randomUUID } from 'node:crypto';
import { httpError, readJsonBody, sendJson } from '../http.mjs';
import { assertAssigneesInMembers, isPlainObject, sanitizeTaskServer } from '../validation.mjs';

export function TasksRoutes(ctx) {
  const {
    statements,
    nowIso,
    todayIso,
    withTransaction,
    bumpRevision,
    getRevisions,
    getProject,
    insertAssignees,
    bumpProjectVersion,
    updateTaskRecord,
    flattenProjectTasks,
    makeRescheduleTask,
    formatDateIso,
    requireExpectedVersion,
    isAdmin,
    hasCapability,
    requireAuth,
    createNotifications,
    writeAudit,
  } = ctx;
  return async function handleTasksRoutes(req, res, _url, method, pathname) {
    const projectTasksMatch = pathname.match(/^\/api\/projects\/([^/]+)\/tasks$/);
    if (projectTasksMatch && method === 'POST') {
      const auth = requireAuth(req);
      const projectId = decodeURIComponent(projectTasksMatch[1]);
      const project = getProject(projectId);
      if (!project) throw httpError(404, 'Проект не найден');
      const body = await readJsonBody(req);
      requireExpectedVersion(body.expectedVersion, project.version, { currentProject: project });
      if (
        !isAdmin(auth.user) &&
        !hasCapability(auth.user, 'manageAnyProject') &&
        project.ownerId !== auth.user.id &&
        !project.memberIds.includes(auth.user.id)
      ) {
        throw httpError(
          403,
          'Добавлять задачи могут участники проекта, автор, начальник подразделения или администратор',
        );
      }
      const rawTask = {
        ...(body.task ?? {}),
        id: `task-${randomUUID()}`,
        creatorId: auth.user.id,
        completed: Boolean(body.task?.completed),
        createdAt: nowIso(),
        children: [],
      };
      const task = sanitizeTaskServer(rawTask);
      assertAssigneesInMembers(project, task);
      const parentTaskId = body.parentTaskId ?? null;
      if (parentTaskId) {
        const tasksMap = flattenProjectTasks(project.tasks);
        if (!tasksMap.has(parentTaskId)) throw httpError(400, 'Родительская задача не найдена');
      }
      let updated;
      withTransaction(() => {
        const maxRow = statements.maxTaskPosition.get(projectId, parentTaskId);
        const position = (maxRow?.max_position ?? -1) + 1;
        statements.insertTaskRow.run(
          task.id,
          projectId,
          parentTaskId,
          position,
          task.title,
          task.description,
          task.baseCost,
          task.startDate,
          task.endDate,
          task.completed ? 1 : 0,
          task.creatorId,
          task.createdAt,
          1,
          nowIso(),
        );
        insertAssignees(task.id, task.assigneeIds);
        bumpProjectVersion(projectId);
        bumpRevision('projects_revision');
        createNotifications({
          recipientIds: task.assigneeIds,
          type: 'task',
          title: 'Вам назначена задача',
          message: `Проект «${project.name}»: задача «${task.title}».`,
          projectId,
          taskId: task.id,
          actorId: auth.user.id,
        });
        if (project.ownerId !== auth.user.id && !task.assigneeIds.includes(project.ownerId)) {
          createNotifications({
            recipientIds: [project.ownerId],
            type: 'task',
            title: 'Новая задача в проекте',
            message: `В проекте «${project.name}» создана задача «${task.title}».`,
            projectId,
            taskId: task.id,
            actorId: auth.user.id,
          });
        }
        writeAudit(req, {
          actor: auth.user,
          action: 'task.created',
          entityType: 'task',
          entityId: task.id,
          entityName: task.title,
          summary: `Создана задача «${task.title}» в проекте «${project.name}»`,
          details: {
            projectId,
            parentTaskId,
            assigneeIds: task.assigneeIds,
            baseCost: task.baseCost,
            endDate: task.endDate,
          },
        });
        updated = getProject(projectId);
      });
      sendJson(res, 201, { project: updated, revision: getRevisions() });
      return;
    }

    const taskMatch = pathname.match(/^\/api\/projects\/([^/]+)\/tasks\/([^/]+)$/);
    if (taskMatch && (method === 'PATCH' || method === 'DELETE')) {
      const auth = requireAuth(req);
      const projectId = decodeURIComponent(taskMatch[1]);
      const taskId = decodeURIComponent(taskMatch[2]);
      const project = getProject(projectId);
      if (!project) throw httpError(404, 'Проект не найден');
      const body = await readJsonBody(req);
      requireExpectedVersion(body.expectedVersion, project.version, { currentProject: project });
      const existingTask = flattenProjectTasks(project.tasks).get(taskId)?.task ?? null;
      if (!existingTask) throw httpError(404, 'Задача не найдена');
      const canEdit =
        isAdmin(auth.user) ||
        hasCapability(auth.user, 'manageAnyProject') ||
        project.ownerId === auth.user.id ||
        existingTask.creatorId === auth.user.id ||
        existingTask.assigneeIds.includes(auth.user.id);
      if (!canEdit) {
        throw httpError(
          403,
          'Редактировать задачу может её владелец, исполнитель, автор проекта, начальник подразделения или администратор',
        );
      }

      if (method === 'DELETE') {
        if (!hasCapability(auth.user, 'deleteTask')) {
          throw httpError(
            403,
            'Удалять задачи могут администратор, начальник подразделения, руководитель направления, разработчик, инженер или автор проекта',
          );
        }
        const canDelete =
          isAdmin(auth.user) ||
          hasCapability(auth.user, 'manageAnyProject') ||
          project.ownerId === auth.user.id ||
          existingTask.creatorId === auth.user.id;
        if (!canDelete) {
          throw httpError(
            403,
            'Удалить задачу может её владелец, автор проекта, начальник подразделения или администратор',
          );
        }
        let updated;
        withTransaction(() => {
          const deletedAt = nowIso();
          statements.softDeleteTaskSubtree.run(
            taskId,
            projectId,
            projectId,
            deletedAt,
            auth.user.id,
            deletedAt,
          );
          bumpProjectVersion(projectId);
          bumpRevision('projects_revision');
          createNotifications({
            recipientIds: [existingTask.creatorId, ...existingTask.assigneeIds].filter(Boolean),
            type: 'task',
            title: 'Задача перемещена в корзину',
            message: `В проекте «${project.name}» задача «${existingTask.title}» перемещена в корзину.`,
            projectId,
            actorId: auth.user.id,
          });
          writeAudit(req, {
            actor: auth.user,
            action: 'task.deleted',
            entityType: 'task',
            entityId: existingTask.id,
            entityName: existingTask.title,
            summary: `Задача «${existingTask.title}» в проекте «${project.name}» перемещена в корзину`,
            details: { projectId, assigneeIds: existingTask.assigneeIds },
          });
          updated = getProject(projectId);
        });
        sendJson(res, 200, { project: updated, revision: getRevisions() });
        return;
      }

      const patch = isPlainObject(body.patch) ? body.patch : {};
      const mergedRaw = {
        ...existingTask,
        ...patch,
        id: existingTask.id,
        creatorId: existingTask.creatorId,
        children: [],
      };
      const task = sanitizeTaskServer(mergedRaw);
      assertAssigneesInMembers(project, task);
      if (!isAdmin(auth.user) && task.creatorId !== existingTask.creatorId) {
        throw httpError(403, 'Сменить владельца задачи может только администратор');
      }
      const today = todayIso();
      const wasOverdue =
        !existingTask.completed && existingTask.endDate && existingTask.endDate < today;
      let autoRescheduleTask = null;
      if (wasOverdue && task.endDate !== existingTask.endDate) {
        autoRescheduleTask = makeRescheduleTask(
          `Задача «${existingTask.title}» в проекте «${project.name}»: срок перенесён с ${formatDateIso(existingTask.endDate)} на ${formatDateIso(task.endDate)}.`,
          task.endDate,
          project,
          auth.user.id,
        );
      }
      const addedAssignees = task.assigneeIds.filter(
        (id) => !existingTask.assigneeIds.includes(id),
      );
      const completedChanged = task.completed !== existingTask.completed;
      const deadlineChanged = task.endDate !== existingTask.endDate;
      const changedFields = Object.keys(patch).filter(
        (key) => JSON.stringify(patch[key]) !== JSON.stringify(existingTask[key]),
      );
      let updated;
      withTransaction(() => {
        updated = updateTaskRecord(projectId, existingTask, task, { autoRescheduleTask });
        bumpRevision('projects_revision');
        if (addedAssignees.length > 0) {
          createNotifications({
            recipientIds: addedAssignees,
            type: 'task',
            title: 'Вам назначена задача',
            message: `Проект «${project.name}»: задача «${task.title}».`,
            projectId,
            taskId: task.id,
            actorId: auth.user.id,
          });
        }
        if (completedChanged || deadlineChanged) {
          createNotifications({
            recipientIds: [
              existingTask.creatorId,
              project.ownerId,
              ...existingTask.assigneeIds,
            ].filter(Boolean),
            type: 'task',
            title: completedChanged
              ? task.completed
                ? 'Задача завершена'
                : 'Задача возобновлена'
              : 'Изменён срок задачи',
            message: completedChanged
              ? `Проект «${project.name}»: задача «${task.title}» ${task.completed ? 'завершена' : 'возобновлена'}.`
              : `Проект «${project.name}»: у задачи «${task.title}» новый срок — ${formatDateIso(task.endDate)}.`,
            projectId,
            taskId: task.id,
            actorId: auth.user.id,
          });
        }
        if (autoRescheduleTask) {
          createNotifications({
            recipientIds: autoRescheduleTask.assigneeIds,
            type: 'task',
            title: 'Вам назначена задача',
            message: `Проект «${project.name}»: задача «${autoRescheduleTask.title}».`,
            projectId,
            taskId: autoRescheduleTask.id,
            actorId: auth.user.id,
          });
        }
        writeAudit(req, {
          actor: auth.user,
          action: 'task.updated',
          entityType: 'task',
          entityId: existingTask.id,
          entityName: task.title,
          summary: `Изменена задача «${existingTask.title}» в проекте «${project.name}»`,
          details: {
            projectId,
            changedFields,
            completed: task.completed,
            endDate: task.endDate,
            assigneeIds: task.assigneeIds,
          },
        });
      });
      sendJson(res, 200, { project: updated, revision: getRevisions() });
      return;
    }
    return false;
  };
}
