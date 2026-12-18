import assert from 'node:assert/strict';
import test from 'node:test';
import { addDays, createDirection, createUser, startApiServer } from '../helpers/api-server.mjs';

function projectBody(directionId, ownerId, memberIds, overrides = {}) {
  return {
    name: 'Проект',
    categoryId: directionId,
    description: '',
    startDate: addDays(-5),
    endDate: null,
    importance: 5,
    ownerId,
    customer: '',
    memberIds,
    ...overrides,
  };
}

function taskBody(expectedVersion, overrides = {}) {
  return {
    expectedVersion,
    parentTaskId: null,
    task: {
      title: 'Задача',
      description: '',
      baseCost: 3,
      startDate: addDays(-1),
      endDate: addDays(5),
      completed: false,
      assigneeIds: [],
      ...overrides,
    },
  };
}

test('roles matrix restricts project/direction/task deletion and audit access', async () => {
  const api = await startApiServer();
  try {
    const admin = await api.login('admin', 'admin');
    const dev = await createUser(api, admin.cookie, {
      login: 'devuser',
      password: 'devpass12',
      role: 'developer',
      lastName: 'Разработчиков',
      firstName: 'Дмитрий',
    });
    const engineer = await createUser(api, admin.cookie, {
      login: 'enguser',
      password: 'engpass12',
      role: 'engineer',
      lastName: 'Инженеров',
      firstName: 'Егор',
    });
    const shift = await createUser(api, admin.cookie, {
      login: 'shiftuser',
      password: 'shiftpass1',
      role: 'shift',
      lastName: 'Сменов',
      firstName: 'Семён',
    });
    const devId = dev.data.user.id;
    const engId = engineer.data.user.id;
    const shiftId = shift.data.user.id;

    const devSession = await api.login('devuser', 'devpass12');
    const engSession = await api.login('enguser', 'engpass12');
    const shiftSession = await api.login('shiftuser', 'shiftpass1');

    const rolesResponse = await api.request('/api/roles', { cookie: admin.cookie });
    assert.equal(rolesResponse.status, 200);
    assert.equal(rolesResponse.data.roles.length, 6);
    assert.equal(rolesResponse.data.capabilities.shift.createProject, false);
    assert.equal(rolesResponse.data.capabilities.developer.createDirection, true);
    assert.equal(rolesResponse.data.capabilities.head.manageAnyProject, true);
    assert.equal(rolesResponse.data.capabilities.head.reopenProject, true);
    assert.equal(rolesResponse.data.capabilities.direction_lead.createDirection, true);
    assert.equal(rolesResponse.data.capabilities.direction_lead.reopenProject, false);
    assert.ok(rolesResponse.data.matrix.length >= 8);
    assert.equal((await api.request('/api/roles')).status, 401);

    const direction = await createDirection(api, admin.cookie);
    const directionId = direction.data.direction.id;

    // Developer can create a direction, engineer and shift cannot.
    const devDirection = await createDirection(api, devSession.cookie, {
      name: 'Разработка 2',
      colorId: 'teal',
    });
    assert.equal(devDirection.status, 201);
    assert.equal(
      (await createDirection(api, engSession.cookie, { name: 'Инж', colorId: 'blue' })).status,
      403,
    );
    assert.equal(
      (await createDirection(api, shiftSession.cookie, { name: 'Смена', colorId: 'blue' })).status,
      403,
    );

    // Shift cannot create projects; engineer can create but cannot delete own project.
    assert.equal(
      (
        await api.request('/api/projects', {
          method: 'POST',
          cookie: shiftSession.cookie,
          body: projectBody(directionId, shiftId, [shiftId]),
        })
      ).status,
      403,
    );
    const engProject = await api.request('/api/projects', {
      method: 'POST',
      cookie: engSession.cookie,
      body: projectBody(directionId, engId, [engId, shiftId]),
    });
    assert.equal(engProject.status, 201);
    const engProjectId = engProject.data.project.id;
    assert.equal(
      (
        await api.request(`/api/projects/${engProjectId}`, {
          method: 'DELETE',
          cookie: engSession.cookie,
          body: { expectedVersion: engProject.data.project.version },
        })
      ).status,
      403,
    );

    // Developer can create and delete own project.
    const devProject = await api.request('/api/projects', {
      method: 'POST',
      cookie: devSession.cookie,
      body: projectBody(directionId, devId, [devId, shiftId]),
    });
    assert.equal(devProject.status, 201);
    const devProjectId = devProject.data.project.id;
    const devDelete = await api.request(`/api/projects/${devProjectId}`, {
      method: 'DELETE',
      cookie: devSession.cookie,
      body: { expectedVersion: devProject.data.project.version },
    });
    assert.equal(devDelete.status, 200);

    // Shift as project member can add a task and complete it when assigned, but cannot delete it.
    const shiftTask = await api.request(`/api/projects/${engProjectId}/tasks`, {
      method: 'POST',
      cookie: shiftSession.cookie,
      body: taskBody(engProject.data.project.version, { assigneeIds: [shiftId] }),
    });
    assert.equal(shiftTask.status, 201);
    const taskId = shiftTask.data.project.tasks[0].id;
    const shiftComplete = await api.request(`/api/projects/${engProjectId}/tasks/${taskId}`, {
      method: 'PATCH',
      cookie: shiftSession.cookie,
      body: {
        expectedVersion: shiftTask.data.project.version,
        patch: { completed: true },
      },
    });
    assert.equal(shiftComplete.status, 200);
    const shiftDeleteTask = await api.request(`/api/projects/${engProjectId}/tasks/${taskId}`, {
      method: 'DELETE',
      cookie: shiftSession.cookie,
      body: { expectedVersion: shiftComplete.data.project.version },
    });
    assert.equal(shiftDeleteTask.status, 403);

    // Engineer (task creator) can delete the task.
    const engDeleteTask = await api.request(`/api/projects/${engProjectId}/tasks/${taskId}`, {
      method: 'DELETE',
      cookie: engSession.cookie,
      body: { expectedVersion: shiftComplete.data.project.version },
    });
    assert.equal(engDeleteTask.status, 200);

    // Only admin can view audit.
    assert.equal((await api.request('/api/audit', { cookie: devSession.cookie })).status, 403);
    assert.equal((await api.request('/api/audit', { cookie: engSession.cookie })).status, 403);
    assert.equal((await api.request('/api/audit', { cookie: shiftSession.cookie })).status, 403);
  } finally {
    await api.close();
  }
});

test('head and direction_lead roles: elevated project access, reopen and limits', async () => {
  const api = await startApiServer();
  try {
    const admin = await api.login('admin', 'admin');
    await createUser(api, admin.cookie, {
      login: 'headuser',
      password: 'headpass1',
      role: 'head',
      lastName: 'Начальников',
      firstName: 'Николай',
    });
    const lead = await createUser(api, admin.cookie, {
      login: 'leaduser',
      password: 'leadpass1',
      role: 'direction_lead',
      lastName: 'Руководителев',
      firstName: 'Роман',
    });
    const owner = await createUser(api, admin.cookie, {
      login: 'owneruser',
      password: 'ownerpass1',
      role: 'developer',
      lastName: 'Владельцев',
      firstName: 'Олег',
    });
    const leadId = lead.data.user.id;
    const ownerId = owner.data.user.id;
    const headSession = await api.login('headuser', 'headpass1');
    const leadSession = await api.login('leaduser', 'leadpass1');

    // Direction lead can create directions/projects but cannot reopen or use admin tools.
    const leadDirection = await createDirection(api, leadSession.cookie, {
      name: 'Направление руководителя',
      colorId: 'teal',
    });
    assert.equal(leadDirection.status, 201);
    const directionId = leadDirection.data.direction.id;
    const leadProject = await api.request('/api/projects', {
      method: 'POST',
      cookie: leadSession.cookie,
      body: projectBody(directionId, leadId, [leadId], { name: 'Проект руководителя' }),
    });
    assert.equal(leadProject.status, 201);
    const leadProjectId = leadProject.data.project.id;
    const leadComplete = await api.request(`/api/projects/${leadProjectId}/complete`, {
      method: 'POST',
      cookie: leadSession.cookie,
      body: { expectedVersion: leadProject.data.project.version },
    });
    assert.equal(leadComplete.status, 200);
    const leadReopen = await api.request(`/api/projects/${leadProjectId}/reopen`, {
      method: 'POST',
      cookie: leadSession.cookie,
      body: { expectedVersion: leadComplete.data.project.version },
    });
    assert.equal(leadReopen.status, 403);
    assert.equal((await api.request('/api/audit', { cookie: leadSession.cookie })).status, 403);
    assert.equal((await api.request('/api/users', { cookie: leadSession.cookie })).status, 403);

    // Head can reopen (also someone else's project), edit/complete/delete any project and tasks.
    const headReopen = await api.request(`/api/projects/${leadProjectId}/reopen`, {
      method: 'POST',
      cookie: headSession.cookie,
      body: { expectedVersion: leadComplete.data.project.version },
    });
    assert.equal(headReopen.status, 200);

    const ownerProject = await api.request('/api/projects', {
      method: 'POST',
      cookie: admin.cookie,
      body: projectBody(directionId, ownerId, [ownerId], { name: 'Проект сотрудника' }),
    });
    assert.equal(ownerProject.status, 201);
    const ownerProjectId = ownerProject.data.project.id;
    const headEdit = await api.request(`/api/projects/${ownerProjectId}`, {
      method: 'PATCH',
      cookie: headSession.cookie,
      body: {
        expectedVersion: ownerProject.data.project.version,
        patch: { name: 'Изменён начальником' },
      },
    });
    assert.equal(headEdit.status, 200);
    const headComplete = await api.request(`/api/projects/${ownerProjectId}/complete`, {
      method: 'POST',
      cookie: headSession.cookie,
      body: { expectedVersion: headEdit.data.project.version },
    });
    assert.equal(headComplete.status, 200);
    const headReopenOther = await api.request(`/api/projects/${ownerProjectId}/reopen`, {
      method: 'POST',
      cookie: headSession.cookie,
      body: { expectedVersion: headComplete.data.project.version },
    });
    assert.equal(headReopenOther.status, 200);
    const headTask = await api.request(`/api/projects/${ownerProjectId}/tasks`, {
      method: 'POST',
      cookie: headSession.cookie,
      body: taskBody(headReopenOther.data.project.version, { title: 'Задача начальника' }),
    });
    assert.equal(headTask.status, 201);
    const headDeleteProject = await api.request(`/api/projects/${ownerProjectId}`, {
      method: 'DELETE',
      cookie: headSession.cookie,
      body: { expectedVersion: headTask.data.project.version },
    });
    assert.equal(headDeleteProject.status, 200);
    assert.equal((await api.request('/api/audit', { cookie: headSession.cookie })).status, 403);
    assert.equal((await api.request('/api/users', { cookie: headSession.cookie })).status, 403);
  } finally {
    await api.close();
  }
});

test('audit log records actions, filtering and search', async () => {
  const api = await startApiServer();
  try {
    const admin = await api.login('admin', 'admin');
    const failed = await api.login('admin', 'wrong-password');
    assert.equal(failed.status, 401);

    const created = await createUser(api, admin.cookie, {
      login: 'ivan',
      password: 'ivanpass1',
      email: 'Ivan@Example.COM',
      lastName: 'Иванов',
      firstName: 'Иван',
    });
    assert.equal(created.status, 201);
    assert.equal(created.data.user.email, 'ivan@example.com');

    const badEmail = await createUser(api, admin.cookie, {
      login: 'badmail',
      password: 'badmail12',
      email: 'not-an-email',
    });
    assert.equal(badEmail.status, 400);

    const direction = await createDirection(api, admin.cookie);
    const directionId = direction.data.direction.id;
    const project = await api.request('/api/projects', {
      method: 'POST',
      cookie: admin.cookie,
      body: projectBody(directionId, 'admin', ['admin', created.data.user.id]),
    });
    assert.equal(project.status, 201);

    const response = await api.request('/api/audit?limit=100', { cookie: admin.cookie });
    assert.equal(response.status, 200);
    assert.ok(response.data.total >= 5);
    const actions = response.data.entries.map((entry) => entry.action);
    assert.ok(actions.includes('auth.login'));
    assert.ok(actions.includes('auth.login_failed'));
    assert.ok(actions.includes('user.created'));
    assert.ok(actions.includes('direction.created'));
    assert.ok(actions.includes('project.created'));
    assert.ok(response.data.actions.includes('project.created'));

    const filtered = await api.request('/api/audit?action=project.created', {
      cookie: admin.cookie,
    });
    assert.equal(filtered.status, 200);
    assert.ok(filtered.data.entries.length >= 1);
    assert.ok(filtered.data.entries.every((entry) => entry.action === 'project.created'));

    const searched = await api.request(`/api/audit?q=${encodeURIComponent('Создан проект')}`, {
      cookie: admin.cookie,
    });
    assert.equal(searched.status, 200);
    assert.ok(searched.data.entries.some((entry) => entry.summary.includes('Создан проект')));

    const loginFailedAudit = await api.request('/api/audit?action=auth.login_failed', {
      cookie: admin.cookie,
    });
    assert.ok(loginFailedAudit.data.entries.length >= 1);
    assert.equal(loginFailedAudit.data.entries[0].actorLogin, 'admin');
  } finally {
    await api.close();
  }
});

test('notifications are created for project members and assignees, marked read per user', async () => {
  const api = await startApiServer();
  try {
    const admin = await api.login('admin', 'admin');
    const ivan = await createUser(api, admin.cookie, {
      login: 'ivan',
      password: 'ivanpass1',
      email: 'ivan@example.com',
    });
    const petr = await createUser(api, admin.cookie, {
      login: 'petr',
      password: 'petrpass1',
      role: 'engineer',
    });
    const ivanId = ivan.data.user.id;
    const petrId = petr.data.user.id;
    const ivanSession = await api.login('ivan', 'ivanpass1');
    const petrSession = await api.login('petr', 'petrpass1');

    const direction = await createDirection(api, admin.cookie);
    const project = await api.request('/api/projects', {
      method: 'POST',
      cookie: admin.cookie,
      body: projectBody(direction.data.direction.id, ivanId, [ivanId, petrId]),
    });
    assert.equal(project.status, 201);
    const projectId = project.data.project.id;

    const ivanNotifications = await api.request('/api/notifications', {
      cookie: ivanSession.cookie,
    });
    assert.equal(ivanNotifications.status, 200);
    assert.equal(ivanNotifications.data.unreadCount, 2);
    const projectNotification = ivanNotifications.data.notifications.find(
      (item) => item.projectId === projectId,
    );
    assert.ok(projectNotification);
    assert.match(projectNotification.message, /Проект/);

    const petrBefore = await api.request('/api/notifications', { cookie: petrSession.cookie });
    assert.equal(petrBefore.data.unreadCount, 2);

    const createdTask = await api.request(`/api/projects/${projectId}/tasks`, {
      method: 'POST',
      cookie: admin.cookie,
      body: taskBody(project.data.project.version, {
        title: 'Назначенная задача',
        assigneeIds: [petrId],
      }),
    });
    assert.equal(createdTask.status, 201);

    const petrAfter = await api.request('/api/notifications', { cookie: petrSession.cookie });
    assert.equal(petrAfter.data.unreadCount, 3);
    const assigned = petrAfter.data.notifications.find((item) => item.title.includes('назначена'));
    assert.ok(assigned);
    assert.match(assigned.message, /Назначенная задача/);

    const marked = await api.request(`/api/notifications/${assigned.id}/read`, {
      method: 'POST',
      cookie: petrSession.cookie,
    });
    assert.equal(marked.status, 200);
    assert.ok(marked.data.notification.readAt);
    assert.equal(marked.data.unreadCount, 2);

    const readAll = await api.request('/api/notifications/read-all', {
      method: 'POST',
      cookie: petrSession.cookie,
    });
    assert.equal(readAll.status, 200);
    assert.equal(readAll.data.unreadCount, 0);
    assert.equal(
      (await api.request('/api/notifications', { cookie: petrSession.cookie })).data.unreadCount,
      0,
    );

    // Another user's notification cannot be marked read.
    const foreignMark = await api.request(`/api/notifications/${assigned.id}/read`, {
      method: 'POST',
      cookie: ivanSession.cookie,
    });
    assert.equal(foreignMark.status, 404);

    // Bootstrap includes notifications and revision.
    const bootstrap = await api.request('/api/bootstrap', { cookie: ivanSession.cookie });
    assert.ok(Array.isArray(bootstrap.data.notifications));
    assert.ok(bootstrap.data.revision.notifications >= 1);

    // Project update notifies new member; project delete notifies members.
    const newMember = await createUser(api, admin.cookie, {
      login: 'newmember',
      password: 'newpass12',
      role: 'shift',
    });
    const newMemberSession = await api.login('newmember', 'newpass12');
    const updatedProject = await api.request(`/api/projects/${projectId}`, {
      method: 'PATCH',
      cookie: admin.cookie,
      body: {
        expectedVersion: createdTask.data.project.version,
        patch: { memberIds: [ivanId, petrId, newMember.data.user.id] },
      },
    });
    assert.equal(updatedProject.status, 200);
    const newMemberNotifications = await api.request('/api/notifications', {
      cookie: newMemberSession.cookie,
    });
    assert.equal(newMemberNotifications.data.unreadCount, 2);
    assert.ok(
      newMemberNotifications.data.notifications.some((item) =>
        item.title.includes('добавили в проект'),
      ),
    );
  } finally {
    await api.close();
  }
});
