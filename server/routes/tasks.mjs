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
    const projectTasksBulkMatch = pathname.match(/^\/api\/projects\/([^/]+)\/tasks\/bulk$/);
    if (projectTasksBulkMatch && method === 'POST') {
      const auth = requireAuth(req);
      const projectId = decodeURIComponent(projectTasksBulkMatch[1]);
      const project = getProject(projectId);
      if (!project) throw httpError(404, 'Проект не найден');
      const body = await readJsonBody(req);
      requireExpectedVersion(body.expectedVersion, project.version, { currentProject: project });
      const canManageProject =
        isAdmin(auth.user) ||
        hasCapability(auth.user, 'manageAnyProject') ||
        project.ownerId === auth.user.id;
      if (!canManageProject) {
        throw httpError(
          403,
          'Массово изменять задачи может автор проекта, начальник подразделения или администратор',
        );
      }
      const action = typeof body.action === 'string' ? body.action : '';
      if (!['complete', 'reopen', 'set-end-date', 'set-assignees', 'delete'].includes(action)) {
        throw httpError(400, 'Неизвестное массовое действие');
      }
      if (action === 'delete' && !hasCapability(auth.user, 'deleteTask')) {
        throw httpError(403, 'Недостаточно прав для удаления задач');
      }
      const taskIds = Array.isArray(body.taskIds)
        ? [...new Set(body.taskIds.filter((id) => typeof id === 'string' && id.trim()))].slice(
            0,
            500,
          )
        : [];
      if (taskIds.length === 0) throw httpError(400, 'Выберите задачи');
      const taskMap = flattenProjectTasks(project.tasks);
      const found = taskIds.map((id) => taskMap.get(id)?.task ?? null).filter(Boolean);
      if (found.length === 0) throw httpError(400, 'Выбранные задачи не найдены');
      const selected = found.filter((task) => !task.locked);
      if (selected.length === 0) {
        throw httpError(400, 'Выбранные задачи созданы автоматически и недоступны для изменения');
      }

      let updated;
      if (action === 'delete') {
        withTransaction(() => {
          const deletedAt = nowIso();
          for (const task of selected) {
            statements.softDeleteTaskSubtree.run(
              task.id,
              projectId,
              projectId,
              deletedAt,
              auth.user.id,
              deletedAt,
            );
          }
          bumpProjectVersion(projectId);
          bumpRevision('projects_revision');
          writeAudit(req, {
            actor: auth.user,
            action: 'task.bulk_deleted',
            entityType: 'project',
            entityId: projectId,
            entityName: project.name,
            summary: `В проекте «${project.name}» перемещено в корзину задач: ${selected.length}`,
            details: { projectId, taskIds: selected.map((task) => task.id) },
          });
          updated = getProject(projectId);
        });
      } else {
        let endDate = '';
        let assigneeIds = [];
        if (action === 'set-end-date') {
          endDate = typeof body.endDate === 'string' ? body.endDate.trim() : '';
          if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
            throw httpError(400, 'Укажите новый срок выполнения задач');
          }
          if (selected.some((task) => endDate < task.startDate)) {
            throw httpError(400, 'Новый срок не может быть раньше даты начала задачи');
          }
        }
        if (action === 'set-assignees') {
          assigneeIds = Array.isArray(body.assigneeIds)
            ? [
                ...new Set(body.assigneeIds.filter((id) => typeof id === 'string' && id.trim())),
              ].slice(0, 50)
            : [];
          const notMember = assigneeIds.find((id) => !project.memberIds.includes(id));
          if (notMember) {
            throw httpError(400, 'Исполнителями могут быть только участники проекта');
          }
        }
        withTransaction(() => {
          for (const task of selected) {
            const nextTask = {
              ...task,
              completed:
                action === 'complete' ? true : action === 'reopen' ? false : task.completed,
              endDate: action === 'set-end-date' ? endDate : task.endDate,
              assigneeIds: action === 'set-assignees' ? assigneeIds : task.assigneeIds,
              assigneeId: action === 'set-assignees' ? (assigneeIds[0] ?? null) : task.assigneeId,
            };
            if (
              nextTask.completed !== task.completed ||
              nextTask.endDate !== task.endDate ||
              JSON.stringify(nextTask.assigneeIds) !== JSON.stringify(task.assigneeIds)
            ) {
              updateTaskRecord(projectId, task, nextTask);
            }
          }
          bumpProjectVersion(projectId);
          bumpRevision('projects_revision');
          writeAudit(req, {
            actor: auth.user,
            action: 'task.bulk_updated',
            entityType: 'project',
            entityId: projectId,
            entityName: project.name,
            summary: `Массовое изменение задач в проекте «${project.name}» (${action}, задач: ${selected.length})`,
            details: {
              projectId,
              action,
              taskIds: selected.map((task) => task.id),
              endDate,
              assigneeIds,
            },
          });
          updated = getProject(projectId);
        });
      }
      sendJson(res, 200, { project: updated, revision: getRevisions() });
      return;
    }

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
        locked: false,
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
          task.locked ? 1 : 0,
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
      if (existingTask.locked) {
        throw httpError(
          400,
          'Задача «Возврат проекта в работу» создаётся завершённой и не может быть изменена, удалена или возобновлена',
        );
      }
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
