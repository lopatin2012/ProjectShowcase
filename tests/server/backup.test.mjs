import assert from 'node:assert/strict';
import test from 'node:test';
import { createDirection, createUser, startApiServer } from '../helpers/api-server.mjs';

test('full SQLite backup and restore', async () => {
  const api = await startApiServer();
  try {
    const admin = await api.login('admin', 'admin');
    await createUser(api, admin.cookie, { login: 'ivan', password: 'ivanpass1' });
    const direction = await createDirection(api, admin.cookie);
    const directionId = direction.data.direction.id;

    const createdProject = await api.request('/api/projects', {
      method: 'POST',
      cookie: admin.cookie,
      body: {
        name: 'До бэкапа',
        categoryId: directionId,
        description: '',
        startDate: '2026-01-01',
        endDate: null,
        importance: 5,
        ownerId: 'admin',
        customer: '',
        memberIds: ['admin'],
      },
    });
    assert.equal(createdProject.status, 201);

    const userSession = await api.login('ivan', 'ivanpass1');
    assert.equal(userSession.status, 200);

    const forbidden = await fetch(`${api.baseUrl}/api/admin/backup`, {
      headers: { Cookie: userSession.cookie },
    });
    assert.equal(forbidden.status, 403);
    await forbidden.arrayBuffer();

    const backupResponse = await fetch(`${api.baseUrl}/api/admin/backup`, {
      headers: { Cookie: admin.cookie },
    });
    assert.equal(backupResponse.status, 200);
    assert.match(backupResponse.headers.get('content-disposition') || '', /\.sqlite/);
    const backup = Buffer.from(await backupResponse.arrayBuffer());
    assert.equal(backup.subarray(0, 16).toString('latin1'), 'SQLite format 3\u0000');

    const extra = await api.request('/api/projects', {
      method: 'POST',
      cookie: admin.cookie,
      body: {
        name: 'После бэкапа',
        categoryId: directionId,
        description: '',
        startDate: '2026-01-01',
        endDate: null,
        importance: 5,
        ownerId: 'admin',
        customer: '',
        memberIds: ['admin'],
      },
    });
    assert.equal(extra.status, 201);

    const invalid = await api.request('/api/admin/restore', {
      method: 'POST',
      cookie: admin.cookie,
      body: Buffer.from('not a sqlite database'),
      headers: { 'Content-Type': 'application/octet-stream' },
    });
    assert.equal(invalid.status, 400);

    const restore = await api.request('/api/admin/restore', {
      method: 'POST',
      cookie: admin.cookie,
      body: backup,
      headers: { 'Content-Type': 'application/octet-stream' },
    });
    assert.equal(restore.status, 200);
    assert.equal(restore.data.ok, true);

    const bootstrap = await api.request('/api/bootstrap', { cookie: admin.cookie });
    assert.equal(bootstrap.status, 200);
    assert.deepEqual(
      bootstrap.data.projects.map((project) => project.name),
      ['До бэкапа'],
    );
    assert.equal(
      (await api.request('/api/accounts', { cookie: userSession.cookie })).status,
      401,
      'other user sessions are revoked on restore',
    );
    assert.equal(
      (await api.request('/api/auth/me', { cookie: admin.cookie })).data.session.role,
      'admin',
    );
  } finally {
    await api.close();
  }
});
