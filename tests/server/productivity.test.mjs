import assert from 'node:assert/strict';
import test from 'node:test';
import { addDays, createDirection, createUser, startApiServer } from '../helpers/api-server.mjs';

function projectPayload(directionId, overrides = {}) {
  return {
    name: 'Проект',
    categoryId: directionId,
    description: '',
    startDate: addDays(-5),
    endDate: null,
    importance: 5,
    ownerId: 'admin',
    customer: '',
    memberIds: ['admin'],
    ...overrides,
  };
}

test('project comments with attachments and bulk task operations work', async () => {
  const api = await startApiServer();
  try {
    const admin = await api.login('admin', 'admin');
    const ivan = await createUser(api, admin.cookie, { login: 'ivan', password: 'ivanpass1' });
    const ivanId = ivan.data.user.id;
    const direction = await createDirection(api, admin.cookie);
    const projectResponse = await api.request('/api/projects', {
      method: 'POST',
      cookie: admin.cookie,
      body: projectPayload(direction.data.direction.id, {
        name: 'Проект обсуждений',
        memberIds: ['admin', ivanId],
      }),
    });
    const project = projectResponse.data.project;

    const invalidComment = await api.request(`/api/projects/${project.id}/comments`, {
      method: 'POST',
      cookie: admin.cookie,
      body: { text: 'Ссылка', attachmentUrl: 'javascript:alert(1)' },
    });
    assert.equal(invalidComment.status, 400);
    const comment = await api.request(`/api/projects/${project.id}/comments`, {
      method: 'POST',
      cookie: admin.cookie,
      body: {
        text: 'Ссылка на техзадание',
        attachmentUrl: 'https://example.com/spec.pdf',
        attachmentName: 'Техзадание.pdf',
      },
    });
    assert.equal(comment.status, 201);
    assert.equal(comment.data.comment.authorId, 'admin');
    assert.equal(comment.data.comment.attachmentName, 'Техзадание.pdf');
    const comments = await api.request(`/api/projects/${project.id}/comments`, {
      cookie: admin.cookie,
    });
    assert.equal(comments.status, 200);
    assert.equal(comments.data.comments.length, 1);

    const upload = await api.request(
      `/api/projects/${project.id}/attachments?name=${encodeURIComponent('Отчёт.txt')}`,
      {
        method: 'POST',
        cookie: admin.cookie,
        body: Buffer.from('file attachment content'),
        headers: { 'Content-Type': 'text/plain' },
      },
    );
    assert.equal(upload.status, 201);
    assert.equal(upload.data.attachment.fileName, 'Отчёт.txt');
    const fileComment = await api.request(`/api/projects/${project.id}/comments`, {
      method: 'POST',
      cookie: admin.cookie,
      body: { text: 'Файл во вложении', attachmentId: upload.data.attachment.id },
    });
    assert.equal(fileComment.status, 201);
    assert.equal(fileComment.data.comment.attachment.fileName, 'Отчёт.txt');
    const download = await fetch(`${api.baseUrl}${upload.data.attachment.downloadUrl}`, {
      headers: { Cookie: admin.cookie },
    });
    assert.equal(download.status, 200);
    assert.equal(await download.text(), 'file attachment content');
    assert.match(download.headers.get('content-disposition') || '', /filename\*=UTF-8''/);
    assert.equal(
      (
        await api.request(`/api/projects/${project.id}/comments/${comment.data.comment.id}`, {
          method: 'DELETE',
          cookie: admin.cookie,
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await api.request(`/api/projects/${project.id}/comments/${fileComment.data.comment.id}`, {
          method: 'DELETE',
          cookie: admin.cookie,
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await fetch(`${api.baseUrl}${upload.data.attachment.downloadUrl}`, {
          headers: { Cookie: admin.cookie },
        })
      ).status,
      404,
    );

    let version = project.version;
    const taskIds = [];
    for (let index = 1; index <= 2; index += 1) {
      const created = await api.request(`/api/projects/${project.id}/tasks`, {
        method: 'POST',
        cookie: admin.cookie,
        body: {
          expectedVersion: version,
          parentTaskId: null,
          task: {
            title: `Задача ${index}`,
            description: '',
            baseCost: 2,
            startDate: addDays(-1),
            endDate: addDays(3),
            completed: false,
            assigneeIds: [],
          },
        },
      });
      assert.equal(created.status, 201);
      taskIds.push(created.data.project.tasks.at(-1).id);
      version = created.data.project.version;
    }
    const complete = await api.request(`/api/projects/${project.id}/tasks/bulk`, {
      method: 'POST',
      cookie: admin.cookie,
      body: { expectedVersion: version, taskIds, action: 'complete' },
    });
    assert.equal(complete.status, 200);
    assert.ok(complete.data.project.tasks.every((task) => task.completed));
    version = complete.data.project.version;
    const assign = await api.request(`/api/projects/${project.id}/tasks/bulk`, {
      method: 'POST',
      cookie: admin.cookie,
      body: { expectedVersion: version, taskIds, action: 'set-assignees', assigneeIds: [ivanId] },
    });
    assert.equal(assign.status, 200);
    assert.ok(assign.data.project.tasks.every((task) => task.assigneeIds.includes(ivanId)));
    version = assign.data.project.version;
    const bulkDelete = await api.request(`/api/projects/${project.id}/tasks/bulk`, {
      method: 'POST',
      cookie: admin.cookie,
      body: { expectedVersion: version, taskIds, action: 'delete' },
    });
    assert.equal(bulkDelete.status, 200);
    assert.equal(bulkDelete.data.project.tasks.length, 0);
    const trash = await api.request('/api/admin/trash', { cookie: admin.cookie });
    assert.equal(trash.data.tasks.length, 2);
    const report = api.middleware.buildPortfolioReport(new Date());
    assert.ok(report.totals.projects >= 1);
    assert.match(report.subject, /сводка портфеля/);
    assert.match(report.text, /Всего проектов/);
    assert.match(report.html, /Витрина проектов/);
    assert.equal(await api.middleware.sendPortfolioReport(), 0);
  } finally {
    await api.close();
  }
});

test('filter presets are stored per user, validated and isolated', async () => {
  const api = await startApiServer();
  try {
    const admin = await api.login('admin', 'admin');
    const ivan = await createUser(api, admin.cookie, {
      login: 'ivan',
      password: 'ivanpass1',
    });
    const ivanSession = await api.login('ivan', 'ivanpass1');
    assert.equal(ivan.status, 201);

    const empty = await api.request('/api/filter-presets', { cookie: admin.cookie });
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.data.presets, []);
    assert.equal((await api.request('/api/filter-presets')).status, 401);

    const created = await api.request('/api/filter-presets', {
      method: 'POST',
      cookie: admin.cookie,
      body: {
        name: 'Просроченные',
        filters: {
          period: 'year:2026',
          sort: 'date-asc',
          query: '  партия  ',
          directionIds: ['dir-1', 'dir-1', 'dir-2'],
          statuses: ['overdue', 'bad', 'active'],
          assigneeIds: ['u-1', 'u-2'],
        },
      },
    });
    assert.equal(created.status, 201);
    assert.equal(created.data.preset.name, 'Просроченные');
    assert.deepEqual(created.data.preset.filters, {
      period: 'year:2026',
      sort: 'date-asc',
      query: 'партия',
      directionIds: ['dir-1', 'dir-2'],
      statuses: ['overdue', 'active'],
      assigneeIds: ['u-1', 'u-2'],
    });

    const duplicate = await api.request('/api/filter-presets', {
      method: 'POST',
      cookie: admin.cookie,
      body: { name: 'просроченные', filters: {} },
    });
    assert.equal(duplicate.status, 400);
    const emptyName = await api.request('/api/filter-presets', {
      method: 'POST',
      cookie: admin.cookie,
      body: { name: '   ', filters: {} },
    });
    assert.equal(emptyName.status, 400);

    const ivanList = await api.request('/api/filter-presets', { cookie: ivanSession.cookie });
    assert.deepEqual(ivanList.data.presets, []);
    const foreignDelete = await api.request(`/api/filter-presets/${created.data.preset.id}`, {
      method: 'DELETE',
      cookie: ivanSession.cookie,
    });
    assert.equal(foreignDelete.status, 404);

    const ownList = await api.request('/api/filter-presets', { cookie: admin.cookie });
    assert.equal(ownList.data.presets.length, 1);
    const deleted = await api.request(`/api/filter-presets/${created.data.preset.id}`, {
      method: 'DELETE',
      cookie: admin.cookie,
    });
    assert.equal(deleted.status, 200);
    assert.equal(
      (await api.request('/api/filter-presets', { cookie: admin.cookie })).data.presets.length,
      0,
    );
  } finally {
    await api.close();
  }
});

test('project history includes project and task events only for this project', async () => {
  const api = await startApiServer();
  try {
    const admin = await api.login('admin', 'admin');
    const direction = await createDirection(api, admin.cookie);
    const directionId = direction.data.direction.id;
    const first = await api.request('/api/projects', {
      method: 'POST',
      cookie: admin.cookie,
      body: projectPayload(directionId, { name: 'Первый проект' }),
    });
    const project = first.data.project;
    const task = await api.request(`/api/projects/${project.id}/tasks`, {
      method: 'POST',
      cookie: admin.cookie,
      body: {
        expectedVersion: project.version,
        parentTaskId: null,
        task: {
          title: 'Задача истории',
          description: '',
          baseCost: 2,
          startDate: addDays(-1),
          endDate: addDays(3),
          completed: false,
          assigneeIds: ['admin'],
        },
      },
    });
    assert.equal(task.status, 201);
    const renamed = await api.request(`/api/projects/${project.id}`, {
      method: 'PATCH',
      cookie: admin.cookie,
      body: {
        expectedVersion: task.data.project.version,
        patch: { name: 'Первый проект (изменён)' },
      },
    });
    assert.equal(renamed.status, 200);

    // A second project must not leak into the first project's history.
    const second = await api.request('/api/projects', {
      method: 'POST',
      cookie: admin.cookie,
      body: projectPayload(directionId, { name: 'Второй проект' }),
    });
    await api.request(`/api/projects/${second.data.project.id}/tasks`, {
      method: 'POST',
      cookie: admin.cookie,
      body: {
        expectedVersion: second.data.project.version,
        parentTaskId: null,
        task: {
          title: 'Чужая задача',
          description: '',
          baseCost: 1,
          startDate: addDays(-1),
          endDate: addDays(2),
          completed: false,
          assigneeIds: ['admin'],
        },
      },
    });

    assert.equal((await api.request(`/api/projects/${project.id}/history`)).status, 401);
    const history = await api.request(`/api/projects/${project.id}/history`, {
      cookie: admin.cookie,
    });
    assert.equal(history.status, 200);
    const actions = history.data.entries.map((entry) => entry.action);
    assert.ok(actions.includes('project.created'));
    assert.ok(actions.includes('project.updated'));
    assert.ok(actions.includes('task.created'));
    assert.ok(!JSON.stringify(history.data.entries).includes('Второй проект'));
    assert.ok(!JSON.stringify(history.data.entries).includes('Чужая задача'));
    assert.equal(history.data.total, history.data.entries.length);
  } finally {
    await api.close();
  }
});

test('trash restores deleted projects/tasks and purges old items after retention', async () => {
  const api = await startApiServer();
  try {
    const admin = await api.login('admin', 'admin');
    const ivan = await createUser(api, admin.cookie, {
      login: 'ivan',
      password: 'ivanpass1',
    });
    const ivanId = ivan.data.user.id;
    const ivanSession = await api.login('ivan', 'ivanpass1');
    const direction = await createDirection(api, admin.cookie);
    const directionId = direction.data.direction.id;
    const created = await api.request('/api/projects', {
      method: 'POST',
      cookie: admin.cookie,
      body: projectPayload(directionId, {
        name: 'Проект в корзину',
        memberIds: ['admin', ivanId],
      }),
    });
    const project = created.data.project;
    const taskResponse = await api.request(`/api/projects/${project.id}/tasks`, {
      method: 'POST',
      cookie: admin.cookie,
      body: {
        expectedVersion: project.version,
        parentTaskId: null,
        task: {
          title: 'Родительская задача',
          description: '',
          baseCost: 2,
          startDate: addDays(-1),
          endDate: addDays(4),
          completed: false,
          assigneeIds: [ivanId],
        },
      },
    });
    const parentTask = taskResponse.data.project.tasks[0];
    const childTask = await api.request(`/api/projects/${project.id}/tasks`, {
      method: 'POST',
      cookie: admin.cookie,
      body: {
        expectedVersion: taskResponse.data.project.version,
        parentTaskId: parentTask.id,
        task: {
          title: 'Дочерняя задача',
          description: '',
          baseCost: 1,
          startDate: addDays(-1),
          endDate: addDays(4),
          completed: false,
          assigneeIds: [ivanId],
        },
      },
    });
    let version = childTask.data.project.version;

    // Task delete is soft: hidden from project, visible in admin trash, subtree restored.
    const deleteTask = await api.request(`/api/projects/${project.id}/tasks/${parentTask.id}`, {
      method: 'DELETE',
      cookie: admin.cookie,
      body: { expectedVersion: version },
    });
    assert.equal(deleteTask.status, 200);
    assert.equal(deleteTask.data.project.tasks.length, 0);
    version = deleteTask.data.project.version;
    assert.equal(
      (await api.request('/api/admin/trash', { cookie: ivanSession.cookie })).status,
      403,
    );
    const trashAfterTask = await api.request('/api/admin/trash', { cookie: admin.cookie });
    assert.equal(trashAfterTask.status, 200);
    assert.ok(trashAfterTask.data.retentionDays >= 0);
    assert.equal(trashAfterTask.data.tasks.length, 1);
    assert.equal(trashAfterTask.data.tasks[0].id, parentTask.id);
    const restoreTask = await api.request(`/api/admin/trash/tasks/${parentTask.id}/restore`, {
      method: 'POST',
      cookie: admin.cookie,
    });
    assert.equal(restoreTask.status, 200);
    const projectsAfterTaskRestore = await api.request('/api/projects', { cookie: admin.cookie });
    const restoredProject = projectsAfterTaskRestore.data.projects.find(
      (item) => item.id === project.id,
    );
    assert.equal(restoredProject.tasks.length, 1);
    assert.equal(restoredProject.tasks[0].children.length, 1);
    assert.equal(restoredProject.tasks[0].children[0].title, 'Дочерняя задача');

    // Project delete is soft: hidden from bootstrap and project endpoint, listed in trash.
    version = restoredProject.version;
    const deleteProject = await api.request(`/api/projects/${project.id}`, {
      method: 'DELETE',
      cookie: admin.cookie,
      body: { expectedVersion: version },
    });
    assert.equal(deleteProject.status, 200);
    const bootstrapDeleted = await api.request('/api/bootstrap', { cookie: admin.cookie });
    assert.ok(!bootstrapDeleted.data.projects.some((item) => item.id === project.id));
    assert.equal(
      (await api.request(`/api/projects/${project.id}`, { cookie: admin.cookie })).status,
      404,
    );
    const trashAfterProject = await api.request('/api/admin/trash', { cookie: admin.cookie });
    assert.ok(trashAfterProject.data.projects.some((item) => item.id === project.id));
    const restoreProject = await api.request(`/api/admin/trash/projects/${project.id}/restore`, {
      method: 'POST',
      cookie: admin.cookie,
    });
    assert.equal(restoreProject.status, 200);
    const bootstrapRestored = await api.request('/api/bootstrap', { cookie: admin.cookie });
    const afterRestore = bootstrapRestored.data.projects.find((item) => item.id === project.id);
    assert.ok(afterRestore);
    assert.equal(afterRestore.tasks.length, 1);
    assert.equal(afterRestore.tasks[0].children.length, 1);

    // Old deleted items are purged by cleanupHistory according to TRASH_RETENTION_DAYS.
    const secondProject = await api.request('/api/projects', {
      method: 'POST',
      cookie: admin.cookie,
      body: projectPayload(directionId, { name: 'Старая корзина' }),
    });
    await api.request(`/api/projects/${secondProject.data.project.id}`, {
      method: 'DELETE',
      cookie: admin.cookie,
      body: { expectedVersion: secondProject.data.project.version },
    });
    api.db
      .prepare('UPDATE projects SET deleted_at = ? WHERE id = ?')
      .run('2020-01-01T00:00:00.000Z', secondProject.data.project.id);
    api.middleware.cleanupHistory(new Date());
    const trashPurged = await api.request('/api/admin/trash', { cookie: admin.cookie });
    assert.ok(!trashPurged.data.projects.some((item) => item.id === secondProject.data.project.id));
  } finally {
    await api.close();
  }
});
