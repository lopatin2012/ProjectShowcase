import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addDays,
  createDirection,
  createUser,
  startApiServer,
  toLocalIsoDate,
} from '../helpers/api-server.mjs';

function projectBody(directionId, overrides = {}) {
  return {
    name: 'Проект',
    categoryId: directionId,
    description: '',
    startDate: addDays(-20),
    endDate: null,
    importance: 5,
    ownerId: 'ivan',
    customer: '',
    memberIds: ['ivan', 'petr'],
    ...overrides,
  };
}

test('permissions, version conflicts, statuses and automatic tasks', async () => {
  const api = await startApiServer();
  try {
    const admin = await api.login('admin', 'admin');
    const createdIvan = await createUser(api, admin.cookie, {
      login: 'ivan',
      password: 'ivanpass1',
      lastName: 'Иванов',
      firstName: 'Иван',
    });
    const createdPetr = await createUser(api, admin.cookie, {
      login: 'petr',
      password: 'petrpass1',
      role: 'engineer',
      lastName: 'Петров',
      firstName: 'Пётр',
    });
    assert.equal(createdIvan.status, 201);
    assert.equal(createdPetr.status, 201);
    const petrId = createdPetr.data.user.id;
    const ivanId = createdIvan.data.user.id;

    const ivan = await api.login('ivan', 'ivanpass1');
    const petr = await api.login('petr', 'petrpass1');
    const direction = await createDirection(api, admin.cookie);
    const directionId = direction.data.direction.id;

    // Non-admin cannot assign another owner or create without self in members.
    const forbiddenOwner = await api.request('/api/projects', {
      method: 'POST',
      cookie: ivan.cookie,
      body: projectBody(directionId, { ownerId: 'admin', memberIds: ['admin'] }),
    });
    assert.equal(forbiddenOwner.status, 403);

    const created = await api.request('/api/projects', {
      method: 'POST',
      cookie: ivan.cookie,
      body: projectBody(directionId, {
        ownerId: ivanId,
        memberIds: [ivanId, petrId],
        customer: 'Заказчик',
      }),
    });
    assert.equal(created.status, 201);
    const project = created.data.project;
    assert.equal(project.version, 1);
    assert.equal(project.ownerId, ivanId);
    assert.equal(project.customer, 'Заказчик');
    assert.equal(project.completed, false);

    // Non-owner cannot edit; stale version gives 409 and current project.
    const petrEdit = await api.request(`/api/projects/${project.id}`, {
      method: 'PATCH',
      cookie: petr.cookie,
      body: { expectedVersion: 1, patch: { name: 'Чужое изменение' } },
    });
    assert.equal(petrEdit.status, 403);

    const adminEdit = await api.request(`/api/projects/${project.id}`, {
      method: 'PATCH',
      cookie: admin.cookie,
      body: { expectedVersion: 1, patch: { customer: 'Новый заказчик' } },
    });
    assert.equal(adminEdit.status, 200);
    assert.equal(adminEdit.data.project.version, 2);

    const stale = await api.request(`/api/projects/${project.id}`, {
      method: 'PATCH',
      cookie: ivan.cookie,
      body: { expectedVersion: 1, patch: { customer: 'Устаревшее' } },
    });
    assert.equal(stale.status, 409);
    assert.equal(stale.data.code, 'VERSION_CONFLICT');
    assert.equal(stale.data.currentProject.version, 2);
    assert.equal(stale.data.currentProject.customer, 'Новый заказчик');

    const ownerChange = await api.request(`/api/projects/${project.id}`, {
      method: 'PATCH',
      cookie: ivan.cookie,
      body: { expectedVersion: 2, patch: { ownerId: petrId } },
    });
    assert.equal(ownerChange.status, 403);

    // Member can add a task; assignees must be project members; server sets creatorId.
    const createdTask = await api.request(`/api/projects/${project.id}/tasks`, {
      method: 'POST',
      cookie: petr.cookie,
      body: {
        expectedVersion: 2,
        parentTaskId: null,
        task: {
          title: 'Задача Петра',
          description: '',
          baseCost: 4,
          startDate: addDays(-10),
          endDate: addDays(10),
          completed: false,
          assigneeIds: [petrId],
        },
      },
    });
    assert.equal(createdTask.status, 201);
    const taskProject = createdTask.data.project;
    assert.equal(taskProject.version, 3);
    assert.equal(taskProject.tasks[0].creatorId, petrId);
    assert.equal(taskProject.tasks[0].assigneeIds[0], petrId);

    const badAssignee = await api.request(`/api/projects/${project.id}/tasks`, {
      method: 'POST',
      cookie: petr.cookie,
      body: {
        expectedVersion: 3,
        parentTaskId: null,
        task: {
          title: 'Чужой исполнитель',
          description: '',
          baseCost: 2,
          startDate: addDays(-1),
          endDate: addDays(1),
          completed: false,
          assigneeIds: ['admin'],
        },
      },
    });
    assert.equal(badAssignee.status, 403);

    const taskId = taskProject.tasks[0].id;
    const ownerEditsTask = await api.request(`/api/projects/${project.id}/tasks/${taskId}`, {
      method: 'PATCH',
      cookie: ivan.cookie,
      body: { expectedVersion: 3, patch: { title: 'Задача обновлена владельцем' } },
    });
    assert.equal(ownerEditsTask.status, 200);
    assert.equal(ownerEditsTask.data.project.version, 4);

    // Child task then delete parent -> subtree removed.
    const childTask = await api.request(`/api/projects/${project.id}/tasks`, {
      method: 'POST',
      cookie: petr.cookie,
      body: {
        expectedVersion: 4,
        parentTaskId: taskId,
        task: {
          title: 'Подзадача',
          description: '',
          baseCost: 1,
          startDate: addDays(-1),
          endDate: addDays(1),
          completed: false,
          assigneeIds: [],
        },
      },
    });
    assert.equal(childTask.status, 201);
    assert.equal(childTask.data.project.version, 5);
    const deletedTask = await api.request(`/api/projects/${project.id}/tasks/${taskId}`, {
      method: 'DELETE',
      cookie: petr.cookie,
      body: { expectedVersion: 5 },
    });
    assert.equal(deletedTask.status, 200);
    assert.equal(deletedTask.data.project.tasks.length, 0);
    assert.equal(deletedTask.data.project.version, 6);

    // Overdue project deadline change creates "Перенос даты завершения".
    const yesterday = addDays(-1);
    const today = toLocalIsoDate();
    const toOverdue = await api.request(`/api/projects/${project.id}`, {
      method: 'PATCH',
      cookie: ivan.cookie,
      body: { expectedVersion: 6, patch: { endDate: yesterday } },
    });
    assert.equal(toOverdue.status, 200);
    assert.equal(toOverdue.data.project.tasks.length, 0);
    const moved = await api.request(`/api/projects/${project.id}`, {
      method: 'PATCH',
      cookie: ivan.cookie,
      body: { expectedVersion: 7, patch: { endDate: today } },
    });
    assert.equal(moved.status, 200);
    assert.ok(moved.data.project.tasks.some((task) => task.title === 'Перенос даты завершения'));
    assert.equal(moved.data.project.version, 8);

    // Overdue task deadline change also creates a reschedule task.
    const overdueTask = await api.request(`/api/projects/${project.id}/tasks`, {
      method: 'POST',
      cookie: ivan.cookie,
      body: {
        expectedVersion: 8,
        parentTaskId: null,
        task: {
          title: 'Просроченная задача',
          description: '',
          baseCost: 3,
          startDate: addDays(-10),
          endDate: addDays(-3),
          completed: false,
          assigneeIds: [ivanId],
        },
      },
    });
    assert.equal(overdueTask.status, 201);
    const overdueTaskId = overdueTask.data.project.tasks.find(
      (task) => task.title === 'Просроченная задача',
    ).id;
    const movedTask = await api.request(
      `/api/projects/${project.id}/tasks/${overdueTaskId}`,
      {
        method: 'PATCH',
        cookie: ivan.cookie,
        body: { expectedVersion: 9, patch: { endDate: today } },
      },
    );
    assert.equal(movedTask.status, 200);
    assert.equal(
      movedTask.data.project.tasks.filter((task) => task.title === 'Перенос даты завершения')
        .length,
      2,
    );

    const versionBeforeComplete = movedTask.data.project.version;
    const completed = await api.request(`/api/projects/${project.id}/complete`, {
      method: 'POST',
      cookie: ivan.cookie,
      body: { expectedVersion: versionBeforeComplete },
    });
    assert.equal(completed.status, 200);
    assert.equal(completed.data.project.completed, true);
    assert.equal(completed.data.project.endDate, today);

    const ownerReopen = await api.request(`/api/projects/${project.id}/reopen`, {
      method: 'POST',
      cookie: ivan.cookie,
      body: { expectedVersion: completed.data.project.version },
    });
    assert.equal(ownerReopen.status, 403);

    const adminReopen = await api.request(`/api/projects/${project.id}/reopen`, {
      method: 'POST',
      cookie: admin.cookie,
      body: { expectedVersion: completed.data.project.version },
    });
    assert.equal(adminReopen.status, 200);
    assert.equal(adminReopen.data.project.completed, false);
    const reopenTask = adminReopen.data.project.tasks.find(
      (task) => task.title === 'Возврат проекта в работу',
    );
    assert.ok(reopenTask);
    assert.equal(reopenTask.assigneeIds[0], ivanId);

    const petrDelete = await api.request(`/api/projects/${project.id}`, {
      method: 'DELETE',
      cookie: petr.cookie,
      body: { expectedVersion: adminReopen.data.project.version },
    });
    assert.equal(petrDelete.status, 403);

    const ownerDelete = await api.request(`/api/projects/${project.id}`, {
      method: 'DELETE',
      cookie: ivan.cookie,
      body: { expectedVersion: adminReopen.data.project.version },
    });
    assert.equal(ownerDelete.status, 200);
    const bootstrap = await api.request('/api/bootstrap', { cookie: admin.cookie });
    assert.equal(bootstrap.data.projects.length, 0);
  } finally {
    await api.close();
  }
});

test('deleting user cleans project membership, assignments and ownership', async () => {
  const api = await startApiServer();
  try {
    const admin = await api.login('admin', 'admin');
    const ivan = await createUser(api, admin.cookie, {
      login: 'ivan',
      password: 'ivanpass1',
    });
    const userId = ivan.data.user.id;
    const direction = await createDirection(api, admin.cookie);
    const created = await api.request('/api/projects', {
      method: 'POST',
      cookie: admin.cookie,
      body: projectBody(direction.data.direction.id, {
        ownerId: userId,
        memberIds: ['admin', userId],
      }),
    });
    assert.equal(created.status, 201);
    const project = created.data.project;
    const task = await api.request(`/api/projects/${project.id}/tasks`, {
      method: 'POST',
      cookie: admin.cookie,
      body: {
        expectedVersion: project.version,
        parentTaskId: null,
        task: {
          title: 'Задача с исполнителем',
          description: '',
          baseCost: 2,
          startDate: addDays(-1),
          endDate: addDays(1),
          completed: false,
          assigneeIds: [userId],
        },
      },
    });
    assert.equal(task.status, 201);

    const deleted = await api.request(`/api/users/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
      cookie: admin.cookie,
    });
    assert.equal(deleted.status, 200);
    assert.equal(deleted.data.projects.length, 1);
    const updated = deleted.data.projects[0];
    assert.equal(updated.ownerId, 'admin');
    assert.deepEqual(updated.memberIds, ['admin']);
    assert.deepEqual(updated.tasks[0].assigneeIds, []);
  } finally {
    await api.close();
  }
});
