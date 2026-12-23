import { randomUUID } from 'node:crypto';
import { VERSION_CONFLICT_CODE } from '../../shared/api-contracts.ts';
import { httpError } from '../http.mjs';

export function createProjectStore({
  statements,
  nowIso,
  todayIso,
  withTransaction,
  bumpRevision,
}) {
  function loadDirections() {
    return statements.listDirectionRows.all().map((row) => ({
      id: row.id,
      name: row.name,
      colorId: row.color_id,
      createdAt: row.created_at,
      version: row.version,
    }));
  }

  function loadAllProjects() {
    const projectRows = statements.listProjectRows.all();
    const memberRows = statements.listAllProjectMembers.all();
    const taskRows = statements.listAllTaskRows.all();
    const assigneeRows = statements.listAllTaskAssignees.all();

    const membersByProject = new Map();
    for (const row of memberRows) {
      if (!membersByProject.has(row.project_id)) membersByProject.set(row.project_id, []);
      membersByProject.get(row.project_id).push(row.user_id);
    }
    const assigneesByTask = new Map();
    for (const row of assigneeRows) {
      if (!assigneesByTask.has(row.task_id)) assigneesByTask.set(row.task_id, []);
      assigneesByTask.get(row.task_id).push(row.user_id);
    }
    const tasksByProject = new Map();
    for (const row of taskRows) {
      if (!tasksByProject.has(row.project_id)) tasksByProject.set(row.project_id, []);
      tasksByProject.get(row.project_id).push(row);
    }

    return projectRows.map((row) => {
      const assigneeMap = new Map();
      const rows = tasksByProject.get(row.id) ?? [];
      for (const taskRow of rows) {
        const assigneeIds = assigneesByTask.get(taskRow.id) ?? [];
        assigneeMap.set(taskRow.id, {
          node: {
            id: taskRow.id,
            title: taskRow.title,
            description: taskRow.description,
            baseCost: taskRow.base_cost,
            startDate: taskRow.start_date,
            endDate: taskRow.end_date,
            completed: taskRow.completed === 1,
            locked: taskRow.locked === 1,
            creatorId: taskRow.creator_id ?? null,
            assigneeIds,
            assigneeId: assigneeIds[0] ?? null,
            createdAt: taskRow.created_at,
            version: taskRow.version,
            children: [],
          },
          parentId: taskRow.parent_id ?? null,
        });
      }
      const roots = [];
      for (const row of rows) {
        const entry = assigneeMap.get(row.id);
        if (entry.parentId && assigneeMap.has(entry.parentId)) {
          assigneeMap.get(entry.parentId).node.children.push(entry.node);
        } else {
          roots.push(entry.node);
        }
      }
      return {
        id: row.id,
        name: row.name,
        categoryId: row.category_id,
        description: row.description,
        startDate: row.start_date,
        endDate: row.end_date ?? null,
        importance: row.importance,
        ownerId: row.owner_id,
        completed: row.completed === 1,
        customer: row.customer ?? '',
        memberIds: membersByProject.get(row.id) ?? [],
        createdAt: row.created_at,
        version: row.version,
        tasks: roots,
      };
    });
  }

  function getProject(projectId) {
    return loadAllProjects().find((project) => project.id === projectId) ?? null;
  }

  function insertMembers(projectId, memberIds) {
    statements.deleteProjectMembers.run(projectId);
    memberIds.forEach((userId, index) => {
      statements.insertProjectMember.run(projectId, userId, index);
    });
  }

  function insertAssignees(taskId, assigneeIds) {
    statements.deleteTaskAssignees.run(taskId);
    assigneeIds.forEach((userId, index) => {
      statements.insertTaskAssignee.run(taskId, userId, index);
    });
  }

  function insertTaskTree(projectId, tasks, parentId = null, now = nowIso()) {
    tasks.forEach((task, index) => {
      statements.insertTaskRow.run(
        task.id,
        projectId,
        parentId,
        index,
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
        now,
      );
      insertAssignees(task.id, task.assigneeIds ?? []);
      insertTaskTree(projectId, task.children ?? [], task.id, now);
    });
  }

  function insertProjectRecord(project) {
    const now = nowIso();
    statements.insertProject.run(
      project.id,
      project.name,
      project.categoryId,
      project.description,
      project.startDate,
      project.endDate,
      project.importance,
      project.ownerId,
      project.completed ? 1 : 0,
      project.customer ?? '',
      project.createdAt,
      1,
      now,
    );
    insertMembers(project.id, project.memberIds);
    insertTaskTree(project.id, project.tasks ?? [], null, now);
    return getProject(project.id);
  }

  function updateProjectRecord(
    existing,
    project,
    { autoRescheduleTask = null, completedOverride = undefined } = {},
  ) {
    const now = nowIso();
    const nextVersion = existing.version + 1;
    const completed = completedOverride ?? existing.completed;
    statements.updateProject.run(
      project.name,
      project.categoryId,
      project.description,
      project.startDate,
      project.endDate,
      project.importance,
      project.ownerId,
      completed ? 1 : 0,
      project.customer ?? '',
      nextVersion,
      now,
      existing.id,
    );
    if (JSON.stringify(existing.memberIds) !== JSON.stringify(project.memberIds)) {
      insertMembers(existing.id, project.memberIds);
      const removed = existing.memberIds.filter((id) => !project.memberIds.includes(id));
      if (removed.length > 0) {
        const removedSet = new Set(removed);
        const flatten = (tasks) => {
          for (const task of tasks) {
            const nextAssignees = task.assigneeIds.filter((id) => !removedSet.has(id));
            if (nextAssignees.length !== task.assigneeIds.length) {
              insertAssignees(task.id, nextAssignees);
            }
            flatten(task.children);
          }
        };
        flatten(loadAllProjects().find((p) => p.id === existing.id)?.tasks ?? []);
      }
    }
    if (autoRescheduleTask) {
      const maxRow = statements.maxTaskPosition.get(existing.id, null);
      const position = (maxRow?.max_position ?? -1) + 1;
      statements.insertTaskRow.run(
        autoRescheduleTask.id,
        existing.id,
        null,
        position,
        autoRescheduleTask.title,
        autoRescheduleTask.description,
        autoRescheduleTask.baseCost,
        autoRescheduleTask.startDate,
        autoRescheduleTask.endDate,
        autoRescheduleTask.completed ? 1 : 0,
        autoRescheduleTask.locked ? 1 : 0,
        autoRescheduleTask.creatorId,
        autoRescheduleTask.createdAt,
        1,
        now,
      );
      insertAssignees(autoRescheduleTask.id, autoRescheduleTask.assigneeIds);
    }
    return getProject(existing.id);
  }

  function deleteProjectRecord(projectId) {
    statements.deleteProject.run(projectId);
  }

  function updateTaskRecord(projectId, existingTask, task, { autoRescheduleTask = null } = {}) {
    const now = nowIso();
    statements.updateTaskRow.run(
      task.title,
      task.description,
      task.baseCost,
      task.startDate,
      task.endDate,
      task.completed ? 1 : 0,
      task.creatorId,
      existingTask.version + 1,
      now,
      existingTask.id,
      projectId,
    );
    insertAssignees(existingTask.id, task.assigneeIds ?? []);
    const projectRow = statements.getProjectRow.get(projectId);
    if (projectRow) {
      statements.updateProject.run(
        projectRow.name,
        projectRow.category_id,
        projectRow.description,
        projectRow.start_date,
        projectRow.end_date,
        projectRow.importance,
        projectRow.owner_id,
        projectRow.completed,
        projectRow.customer,
        projectRow.version + 1,
        now,
        projectId,
      );
    }
    if (autoRescheduleTask) {
      const maxRow = statements.maxTaskPosition.get(projectId, null);
      const position = (maxRow?.max_position ?? -1) + 1;
      statements.insertTaskRow.run(
        autoRescheduleTask.id,
        projectId,
        null,
        position,
        autoRescheduleTask.title,
        autoRescheduleTask.description,
        autoRescheduleTask.baseCost,
        autoRescheduleTask.startDate,
        autoRescheduleTask.endDate,
        autoRescheduleTask.completed ? 1 : 0,
        autoRescheduleTask.locked ? 1 : 0,
        autoRescheduleTask.creatorId,
        autoRescheduleTask.createdAt,
        1,
        now,
      );
      insertAssignees(autoRescheduleTask.id, autoRescheduleTask.assigneeIds);
    }
    return getProject(projectId);
  }

  function bumpProjectVersion(projectId) {
    const row = statements.getProjectRow.get(projectId);
    if (!row) return;
    statements.updateProject.run(
      row.name,
      row.category_id,
      row.description,
      row.start_date,
      row.end_date,
      row.importance,
      row.owner_id,
      row.completed,
      row.customer,
      row.version + 1,
      nowIso(),
      projectId,
    );
  }

  function makeRescheduleTask(description, newEndDate, project, creatorId) {
    const today = todayIso();
    const assigneeId = project.memberIds.includes(project.ownerId)
      ? project.ownerId
      : project.memberIds.includes(creatorId)
        ? creatorId
        : null;
    return {
      id: `task-${randomUUID()}`,
      title: 'Перенос даты завершения',
      description,
      baseCost: 5,
      startDate: today,
      // biome-ignore lint/complexity/useMathMinMax: ISO date strings compare lexicographically
      endDate: newEndDate >= today ? newEndDate : today,
      completed: false,
      creatorId,
      assigneeIds: assigneeId ? [assigneeId] : [],
      assigneeId,
      createdAt: nowIso(),
      children: [],
    };
  }

  function formatDateIso(isoDate) {
    const [year, month, day] = isoDate.split('-');
    return `${day}.${month}.${year}`;
  }

  function requireExpectedVersion(expectedVersion, actualVersion, conflictPayload) {
    if (!Number.isInteger(Number(expectedVersion))) {
      throw httpError(400, 'Не передана версия объекта');
    }
    if (Number(expectedVersion) !== actualVersion) {
      throw httpError(
        409,
        'Данные уже изменены другим пользователем. Обновите страницу и повторите действие.',
        { code: VERSION_CONFLICT_CODE, ...conflictPayload },
      );
    }
  }

  function flattenProjectTasks(tasks, map = new Map(), parentId = null) {
    for (const task of tasks) {
      map.set(task.id, { task, parentId });
      flattenProjectTasks(task.children ?? [], map, task.id);
    }
    return map;
  }

  function cleanupProjectsForDeletedUser(userId) {
    const projects = loadAllProjects();
    let changed = false;
    withTransaction(() => {
      for (const project of projects) {
        const wasMember = project.memberIds.includes(userId);
        const ownerChanged = project.ownerId === userId;
        const assignedTaskIds = [];
        const visit = (tasks) => {
          for (const task of tasks) {
            if (task.assigneeIds.includes(userId)) assignedTaskIds.push(task);
            visit(task.children);
          }
        };
        visit(project.tasks);
        if (!wasMember && !ownerChanged && assignedTaskIds.length === 0) continue;
        changed = true;
        const nextMemberIds = wasMember
          ? project.memberIds.filter((id) => id !== userId)
          : project.memberIds;
        const nextOwnerId = ownerChanged ? (nextMemberIds[0] ?? 'admin') : project.ownerId;
        if (wasMember) insertMembers(project.id, nextMemberIds);
        for (const task of assignedTaskIds) {
          insertAssignees(
            task.id,
            task.assigneeIds.filter((id) => id !== userId),
          );
        }
        statements.updateProject.run(
          project.name,
          project.categoryId,
          project.description,
          project.startDate,
          project.endDate,
          project.importance,
          nextOwnerId,
          project.completed ? 1 : 0,
          project.customer ?? '',
          project.version + 1,
          nowIso(),
          project.id,
        );
      }
      if (changed) bumpRevision('projects_revision');
    });
    return loadAllProjects();
  }

  return {
    loadDirections,
    loadAllProjects,
    getProject,
    insertMembers,
    insertAssignees,
    insertTaskTree,
    insertProjectRecord,
    updateProjectRecord,
    deleteProjectRecord,
    updateTaskRecord,
    bumpProjectVersion,
    makeRescheduleTask,
    formatDateIso,
    requireExpectedVersion,
    flattenProjectTasks,
    cleanupProjectsForDeletedUser,
  };
}
