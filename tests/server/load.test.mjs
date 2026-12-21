import assert from 'node:assert/strict';
import test from 'node:test';
import { addDays, createDirection, startApiServer } from '../helpers/api-server.mjs';

test('load: 120 projects and a 15-level task tree work through the API', async () => {
  const api = await startApiServer();
  try {
    const admin = await api.login('admin', 'admin');
    const direction = await createDirection(api, admin.cookie);
    const directionId = direction.data.direction.id;

    const startedAt = performance.now();
    const createProject = (index) =>
      api.request('/api/projects', {
        method: 'POST',
        cookie: admin.cookie,
        body: {
          name: `Нагрузочный проект ${index + 1}`,
          categoryId: directionId,
          description: 'Проверка большого портфеля',
          startDate: addDays(-30 - (index % 20)),
          endDate: index % 4 === 0 ? addDays(-1) : null,
          importance: (index % 10) + 1,
          ownerId: 'admin',
          customer: `Заказчик ${index % 3}`,
          memberIds: ['admin'],
        },
      });
    const created = await Promise.all(
      Array.from({ length: 120 }, (_, index) => createProject(index)),
    );
    assert.ok(created.every((result) => result.status === 201));
    const createElapsedMs = performance.now() - startedAt;
    assert.ok(
      createElapsedMs < 15000,
      `creating 120 projects took ${createElapsedMs.toFixed(1)} ms`,
    );

    const firstProject = created[0].data.project;
    let version = firstProject.version;
    let parentTaskId = null;
    for (let depth = 0; depth < 15; depth += 1) {
      const response = await api.request(`/api/projects/${firstProject.id}/tasks`, {
        method: 'POST',
        cookie: admin.cookie,
        body: {
          expectedVersion: version,
          parentTaskId,
          task: {
            title: `Уровень ${depth + 1}`,
            description: '',
            baseCost: 1,
            startDate: addDays(-1),
            endDate: addDays(10),
            completed: false,
            assigneeIds: [],
          },
        },
      });
      assert.equal(response.status, 201);
      // Find the last inserted child on the current branch.
      let task = response.data.project.tasks.at(-1);
      for (let level = 0; level < depth; level += 1) {
        task = task.children.at(-1);
      }
      parentTaskId = task.id;
      version = response.data.project.version;
    }

    const bootstrapStartedAt = performance.now();
    const bootstrap = await api.request('/api/bootstrap', { cookie: admin.cookie });
    const bootstrapElapsedMs = performance.now() - bootstrapStartedAt;
    assert.equal(bootstrap.status, 200);
    assert.equal(bootstrap.data.projects.length, 120);
    assert.ok(bootstrapElapsedMs < 5000, `bootstrap took ${bootstrapElapsedMs.toFixed(1)} ms`);
    const project = bootstrap.data.projects.find((item) => item.id === firstProject.id);
    assert.ok(project);
    let deepest = project.tasks[0];
    let depth = 1;
    while (deepest?.children?.length) {
      deepest = deepest.children[0];
      depth += 1;
    }
    assert.equal(depth, 15);
  } finally {
    await api.close();
  }
});
