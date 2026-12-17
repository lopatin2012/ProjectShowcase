import assert from 'node:assert/strict';
import test from 'node:test';
import { createUser, startApiServer } from '../helpers/api-server.mjs';

test('login, default-password flag and self password change', async () => {
  const api = await startApiServer();
  try {
    const bad = await api.login('admin', 'wrong');
    assert.equal(bad.status, 401);

    const admin = await api.login('admin', 'admin');
    assert.equal(admin.status, 200);
    assert.ok(admin.cookie);
    assert.equal(admin.data.isDefaultAdminPassword, true);

    const me = await api.request('/api/auth/me', { cookie: admin.cookie });
    assert.equal(me.data.isDefaultAdminPassword, true);

    const wrongCurrent = await api.request('/api/auth/change-password', {
      method: 'POST',
      cookie: admin.cookie,
      body: { currentPassword: 'wrong', newPassword: 'adminpass1' },
    });
    assert.equal(wrongCurrent.status, 400);

    const tooShort = await api.request('/api/auth/change-password', {
      method: 'POST',
      cookie: admin.cookie,
      body: { currentPassword: 'admin', newPassword: 'short' },
    });
    assert.equal(tooShort.status, 400);

    const changed = await api.request('/api/auth/change-password', {
      method: 'POST',
      cookie: admin.cookie,
      body: { currentPassword: 'admin', newPassword: 'adminpass1' },
    });
    assert.equal(changed.status, 200);
    assert.equal((await api.login('admin', 'admin')).status, 401);
    const next = await api.login('admin', 'adminpass1');
    assert.equal(next.status, 200);
    assert.equal(next.data.isDefaultAdminPassword, false);
  } finally {
    await api.close();
  }
});

test('admin creates user, resets password and user changes own password', async () => {
  const api = await startApiServer();
  try {
    const admin = await api.login('admin', 'admin');
    const shortPassword = await createUser(api, admin.cookie, { password: 'short' });
    assert.equal(shortPassword.status, 400);

    const created = await createUser(api, admin.cookie);
    assert.equal(created.status, 201);
    const userId = created.data.user.id;
    assert.equal('password' in created.data.user, false);

    const user = await api.login('ivan', 'ivanpass1');
    assert.equal(user.status, 200);
    const otherSession = await api.login('ivan', 'ivanpass1');

    const reset = await api.request(`/api/users/${encodeURIComponent(userId)}`, {
      method: 'PATCH',
      cookie: admin.cookie,
      body: {
        lastName: 'Иванов',
        firstName: 'Иван',
        middleName: '',
        avatar: null,
        role: 'developer',
        password: 'resetpass1',
      },
    });
    assert.equal(reset.status, 200);
    assert.equal(reset.data.passwordChanged, true);
    assert.equal(
      (await api.request('/api/auth/me', { cookie: user.cookie })).data.session,
      null,
    );
    assert.equal(
      (await api.request('/api/auth/me', { cookie: otherSession.cookie })).data.session,
      null,
    );
    assert.equal((await api.login('ivan', 'ivanpass1')).status, 401);

    const relogin = await api.login('ivan', 'resetpass1');
    assert.equal(relogin.status, 200);
    const shortChange = await api.request('/api/auth/change-password', {
      method: 'POST',
      cookie: relogin.cookie,
      body: { currentPassword: 'resetpass1', newPassword: '1234567' },
    });
    assert.equal(shortChange.status, 400);
    const changed = await api.request('/api/auth/change-password', {
      method: 'POST',
      cookie: relogin.cookie,
      body: { currentPassword: 'resetpass1', newPassword: 'newpass123' },
    });
    assert.equal(changed.status, 200);
    assert.equal((await api.login('ivan', 'resetpass1')).status, 401);
    assert.equal((await api.login('ivan', 'newpass123')).status, 200);
  } finally {
    await api.close();
  }
});

test('login rate limit blocks after five failed attempts', async () => {
  const api = await startApiServer();
  try {
    for (let i = 0; i < 5; i += 1) {
      const attempt = await api.login('ghost', 'wrong');
      assert.equal(attempt.status, 401);
    }
    const blocked = await api.login('ghost', 'wrong');
    assert.equal(blocked.status, 429);
    assert.match(blocked.data.error, /Слишком много попыток/);
  } finally {
    await api.close();
  }
});
