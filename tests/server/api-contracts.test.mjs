import assert from 'node:assert/strict';
import test from 'node:test';
import { API_ROUTES, apiProjectPath, VERSION_CONFLICT_CODE } from '../../shared/api-contracts.ts';
import { addDays, createDirection, startApiServer } from '../helpers/api-server.mjs';

test('shared API contracts match actual server routes and payloads', async () => {
  const api = await startApiServer();
  try {
    const health = await api.request(API_ROUTES.health);
    assert.equal(health.status, 200);
    assert.equal(health.data.ok, true);
    assert.equal(health.data.storage, 'sqlite');
    assert.equal(typeof health.data.uptimeSeconds, 'number');

    const login = await api.request(API_ROUTES.authLogin, {
      method: 'POST',
      body: { login: 'admin', password: 'admin', remember: false },
    });
    assert.equal(login.status, 200);
    const cookie = login.response.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie);
    assert.equal(login.data.session.login, 'admin');

    const bootstrap = await api.request(API_ROUTES.bootstrap, { cookie });
    assert.equal(bootstrap.status, 200);
    assert.ok(Array.isArray(bootstrap.data.projects));
    assert.ok(Array.isArray(bootstrap.data.directions));
    for (const key of ['projects', 'directions', 'notifications']) {
      assert.equal(typeof bootstrap.data.revision[key], 'number');
    }

    const revision = await api.request(API_ROUTES.revision, { cookie });
    assert.equal(revision.status, 200);
    assert.deepEqual(Object.keys(revision.data.revision).sort(), [
      'directions',
      'notifications',
      'projects',
    ]);

    const direction = await createDirection(api, cookie);
    assert.equal(direction.status, 201);
    const directionId = direction.data.direction.id;
    const project = await api.request(API_ROUTES.projects, {
      method: 'POST',
      cookie,
      body: {
        name: 'Контрактный проект',
        categoryId: directionId,
        description: '',
        startDate: addDays(-1),
        endDate: null,
        importance: 5,
        ownerId: 'admin',
        customer: '',
        memberIds: ['admin'],
      },
    });
    assert.equal(project.status, 201);
    assert.equal(typeof project.data.project.version, 'number');
    assert.deepEqual(Object.keys(project.data.revision).sort(), [
      'directions',
      'notifications',
      'projects',
    ]);

    const conflict = await api.request(apiProjectPath(project.data.project.id), {
      method: 'PATCH',
      cookie,
      body: { expectedVersion: 999, patch: { name: 'Конфликт' } },
    });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.data.code, VERSION_CONFLICT_CODE);
    assert.equal(conflict.data.currentProject.id, project.data.project.id);
  } finally {
    await api.close();
  }
});
