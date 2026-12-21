import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addDays,
  createDirection,
  createUser,
  startApiServer,
  toLocalIsoDate,
} from '../helpers/api-server.mjs';

const SMTP_ENV_KEYS = [
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_SECURE',
  'SMTP_USER',
  'SMTP_PASS',
  'SMTP_FROM',
  'SMTP_REQUIRE_TLS',
  'ALERT_EMAIL_TO',
];

function saveEnv(keys) {
  const saved = {};
  for (const key of keys) saved[key] = process.env[key];
  return () => {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  };
}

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
      startDate: addDays(-5),
      endDate: addDays(5),
      completed: false,
      assigneeIds: [],
      ...overrides,
    },
  };
}

test('notification preferences, deletion, clear-read and pagination', async () => {
  const restoreEnv = saveEnv(SMTP_ENV_KEYS);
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
      email: 'petr@example.com',
    });
    const ivanId = ivan.data.user.id;
    const petrId = petr.data.user.id;
    const ivanSession = await api.login('ivan', 'ivanpass1');
    const direction = await createDirection(api, admin.cookie);
    const directionId = direction.data.direction.id;

    const initialPrefs = await api.request('/api/notifications/preferences', {
      cookie: ivanSession.cookie,
    });
    assert.equal(initialPrefs.status, 200);
    assert.deepEqual(initialPrefs.data.preferences, {
      inApp: true,
      email: true,
      digest: false,
      mutedTypes: [],
    });
    assert.ok(initialPrefs.data.availableTypes.includes('reminder'));

    process.env.SMTP_HOST = '127.0.0.1';
    process.env.SMTP_PORT = '1';
    process.env.SMTP_SECURE = 'false';
    process.env.SMTP_FROM = 'showcase@example.com';
    process.env.SMTP_REQUIRE_TLS = 'false';

    const countIvan = async () =>
      api.db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ?').get(ivanId).c;
    const baseline = await countIvan();

    // Muted category produces neither in-app nor email notification.
    const muted = await api.request('/api/notifications/preferences', {
      method: 'PATCH',
      cookie: ivanSession.cookie,
      body: { mutedTypes: ['project'] },
    });
    assert.equal(muted.status, 200);
    assert.deepEqual(muted.data.preferences.mutedTypes, ['project']);
    const firstProject = await api.request('/api/projects', {
      method: 'POST',
      cookie: admin.cookie,
      body: projectBody(directionId, ivanId, [ivanId, petrId], { name: 'Тихий проект' }),
    });
    assert.equal(firstProject.status, 201);
    assert.equal(await countIvan(), baseline);
    assert.equal(
      api.db
        .prepare(
          "SELECT COUNT(*) AS c FROM email_outbox WHERE to_email = 'ivan@example.com' AND subject LIKE '%Новый проект%'",
        )
        .get().c,
      0,
    );

    // inApp disabled + email enabled: email queued, no in-app row.
    await api.request('/api/notifications/preferences', {
      method: 'PATCH',
      cookie: ivanSession.cookie,
      body: { mutedTypes: [], inApp: false, email: true },
    });
    const secondProject = await api.request('/api/projects', {
      method: 'POST',
      cookie: admin.cookie,
      body: projectBody(directionId, ivanId, [ivanId, petrId], { name: 'Почтовый проект' }),
    });
    assert.equal(secondProject.status, 201);
    assert.equal(await countIvan(), baseline);
    assert.ok(
      api.db
        .prepare(
          "SELECT COUNT(*) AS c FROM email_outbox WHERE to_email = 'ivan@example.com' AND subject LIKE '%Новый проект%'",
        )
        .get().c >= 1,
    );

    // Back to in-app enabled: notification arrives; second project notification for pagination.
    await api.request('/api/notifications/preferences', {
      method: 'PATCH',
      cookie: ivanSession.cookie,
      body: { inApp: true, email: true, mutedTypes: [] },
    });
    const thirdProject = await api.request('/api/projects', {
      method: 'POST',
      cookie: admin.cookie,
      body: projectBody(directionId, ivanId, [ivanId, petrId], { name: 'Третий проект' }),
    });
    assert.equal(thirdProject.status, 201);
    assert.equal(await countIvan(), baseline + 1);

    const list = await api.request('/api/notifications?limit=1&offset=0', {
      cookie: ivanSession.cookie,
    });
    assert.equal(list.status, 200);
    assert.equal(list.data.notifications.length, 1);
    assert.ok(list.data.total >= 2);
    const pageTwo = await api.request('/api/notifications?limit=1&offset=1', {
      cookie: ivanSession.cookie,
    });
    assert.equal(pageTwo.data.notifications.length, 1);
    assert.notEqual(pageTwo.data.notifications[0].id, list.data.notifications[0].id);

    const notifId = list.data.notifications[0].id;
    const read = await api.request(`/api/notifications/${notifId}/read`, {
      method: 'POST',
      cookie: ivanSession.cookie,
    });
    assert.equal(read.status, 200);
    assert.ok(read.data.notification.readAt);

    const removed = await api.request(`/api/notifications/${notifId}`, {
      method: 'DELETE',
      cookie: ivanSession.cookie,
    });
    assert.equal(removed.status, 200);
    assert.equal(removed.data.total, list.data.total - 1);

    const all = await api.request('/api/notifications?limit=100', { cookie: ivanSession.cookie });
    assert.ok(all.data.notifications.length >= 1);
    await api.request(`/api/notifications/${all.data.notifications[0].id}/read`, {
      method: 'POST',
      cookie: ivanSession.cookie,
    });
    const cleared = await api.request('/api/notifications/clear-read', {
      method: 'POST',
      cookie: ivanSession.cookie,
    });
    assert.equal(cleared.status, 200);
    assert.ok(cleared.data.removed >= 1);
    const afterClear = await api.request('/api/notifications', { cookie: ivanSession.cookie });
    assert.ok(afterClear.data.notifications.every((item) => !item.readAt));

    // Digest mode accumulates notifications and sends one combined HTML email.
    await api.request('/api/notifications/preferences', {
      method: 'PATCH',
      cookie: ivanSession.cookie,
      body: { inApp: true, email: true, digest: true, mutedTypes: [] },
    });
    const digestProject = await api.request('/api/projects', {
      method: 'POST',
      cookie: admin.cookie,
      body: projectBody(directionId, ivanId, [ivanId, petrId], { name: 'Дайджест-проект' }),
    });
    assert.equal(digestProject.status, 201);
    assert.equal(
      api.db
        .prepare(
          "SELECT COUNT(*) AS c FROM email_outbox WHERE to_email = 'ivan@example.com' AND subject LIKE '%Дайджест%'",
        )
        .get().c,
      0,
    );
    assert.ok(
      api.db.prepare('SELECT COUNT(*) AS c FROM email_digest_queue WHERE user_id = ?').get(ivanId)
        .c >= 1,
    );
    const digests = api.middleware.processEmailDigests();
    assert.ok(digests >= 1);
    const digestOutbox = api.db
      .prepare(
        "SELECT * FROM email_outbox WHERE to_email = 'ivan@example.com' AND subject LIKE '%Дайджест уведомлений%' ORDER BY created_at DESC LIMIT 1",
      )
      .get();
    assert.ok(digestOutbox);
    assert.match(digestOutbox.subject, /Дайджест уведомлений/);
    assert.match(digestOutbox.html, /Дайджест-проект/);
    assert.match(digestOutbox.html, /<!doctype html>/i);
    assert.equal(
      api.db.prepare('SELECT COUNT(*) AS c FROM email_digest_queue WHERE user_id = ?').get(ivanId)
        .c,
      0,
    );

    const prefsAudit = await api.request('/api/audit?action=notification.preferences_updated', {
      cookie: admin.cookie,
    });
    assert.ok(prefsAudit.data.entries.length >= 1);
  } finally {
    await api.close();
    restoreEnv();
  }
});

test('deadline reminders are generated once per day and notify assignees', async () => {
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
    const project = await api.request('/api/projects', {
      method: 'POST',
      cookie: admin.cookie,
      body: projectBody(directionId, 'admin', ['admin', ivanId], {
        name: 'Проект со сроками',
      }),
    });
    assert.equal(project.status, 201);
    let version = project.data.project.version;
    const projectId = project.data.project.id;
    const createTask = async (title, endDate) => {
      const response = await api.request(`/api/projects/${projectId}/tasks`, {
        method: 'POST',
        cookie: admin.cookie,
        body: taskBody(version, {
          title,
          startDate: addDays(-5),
          endDate,
          assigneeIds: [ivanId],
        }),
      });
      assert.equal(response.status, 201);
      version = response.data.project.version;
    };
    const today = toLocalIsoDate();
    await createTask('Задача сегодня', today);
    await createTask('Задача завтра', addDays(1));
    await createTask('Задача просрочена', addDays(-1));

    const overdueProject = await api.request('/api/projects', {
      method: 'POST',
      cookie: admin.cookie,
      body: projectBody(directionId, 'admin', ['admin', ivanId], {
        name: 'Просроченный проект',
        endDate: addDays(-1),
      }),
    });
    assert.equal(overdueProject.status, 201);

    const created = api.middleware.generateDeadlineReminders(new Date());
    assert.ok(created >= 4);
    const list = await api.request('/api/notifications?limit=100', {
      cookie: ivanSession.cookie,
    });
    const titles = list.data.notifications.map((item) => item.title);
    // Ivan is a task assignee: he gets task reminders, but not project reminders
    // because he is not the project author.
    assert.ok(titles.includes('Срок задачи сегодня'));
    assert.ok(titles.includes('Срок задачи завтра'));
    assert.ok(titles.includes('Задача просрочена'));
    assert.ok(!titles.includes('Проект просрочен'));

    // Admin is the project author (but not a task assignee/creator): only the project reminder.
    const adminList = await api.request('/api/notifications?limit=100', {
      cookie: admin.cookie,
    });
    const adminTitles = adminList.data.notifications.map((item) => item.title);
    assert.ok(adminTitles.includes('Проект просрочен'));
    assert.ok(!adminTitles.includes('Задача просрочена'));
    assert.ok(!adminTitles.includes('Срок задачи сегодня'));
    assert.ok(!adminTitles.includes('Срок задачи завтра'));
    const countBefore = list.data.total;

    const secondRun = api.middleware.generateDeadlineReminders(new Date());
    assert.equal(secondRun, 0);
    const listAfter = await api.request('/api/notifications?limit=100', {
      cookie: ivanSession.cookie,
    });
    assert.equal(listAfter.data.total, countBefore);
  } finally {
    await api.close();
  }
});

test('general IP login limit blocks password spraying across different logins', async () => {
  const api = await startApiServer();
  try {
    for (let index = 0; index < 25; index += 1) {
      const attempt = await api.login(`spray-${index}`, 'wrong-password');
      assert.equal(attempt.status, 401);
    }
    const blocked = await api.login('spray-new-login', 'wrong-password');
    assert.equal(blocked.status, 429);
    assert.match(blocked.data.error, /с этого IP/);
  } finally {
    await api.close();
  }
});

test('audit logs 403/400, supports actor/date filters and CSV/JSON export', async () => {
  const api = await startApiServer();
  try {
    const admin = await api.login('admin', 'admin');
    await createUser(api, admin.cookie, {
      login: 'ivan',
      password: 'ivanpass1',
    });
    const ivanSession = await api.login('ivan', 'ivanpass1');

    const forbidden = await api.request('/api/users', { cookie: ivanSession.cookie });
    assert.equal(forbidden.status, 403);
    const invalid = await api.request('/api/directions', {
      method: 'POST',
      cookie: admin.cookie,
      body: { name: 'Плохой цвет', colorId: 'not-a-color' },
    });
    assert.equal(invalid.status, 400);

    const denied = await api.request('/api/audit?action=security.access_denied', {
      cookie: admin.cookie,
    });
    assert.equal(denied.status, 200);
    assert.ok(denied.data.entries.length >= 1);
    assert.equal(denied.data.entries[0].actorLogin, 'ivan');
    assert.equal(denied.data.entries[0].details.status, 403);

    const validation = await api.request('/api/audit?action=validation.error', {
      cookie: admin.cookie,
    });
    assert.ok(validation.data.entries.some((entry) => entry.details.status === 400));

    const byActor = await api.request('/api/audit?actor=ivan', { cookie: admin.cookie });
    assert.ok(byActor.data.entries.length >= 1);
    assert.ok(
      byActor.data.entries.every(
        (entry) => entry.actorLogin === 'ivan' || entry.actorName.includes('Иван'),
      ),
    );

    const future = await api.request('/api/audit?from=2099-01-01', { cookie: admin.cookie });
    assert.equal(future.data.total, 0);
    const past = await api.request('/api/audit?from=2020-01-01', { cookie: admin.cookie });
    assert.ok(past.data.total >= 1);
    const untilPast = await api.request('/api/audit?to=2020-01-01', { cookie: admin.cookie });
    assert.equal(untilPast.data.total, 0);

    assert.equal(
      (await api.request('/api/audit/export?format=csv', { cookie: ivanSession.cookie })).status,
      403,
    );

    const csvResponse = await fetch(
      `${api.baseUrl}/api/audit/export?format=csv&action=security.access_denied`,
      { headers: { Cookie: admin.cookie } },
    );
    assert.equal(csvResponse.status, 200);
    assert.match(csvResponse.headers.get('content-type') || '', /text\/csv/);
    assert.match(csvResponse.headers.get('content-disposition') || '', /\.csv/);
    const csvBuffer = Buffer.from(await csvResponse.arrayBuffer());
    assert.equal(csvBuffer.subarray(0, 3).toString('hex'), 'efbbbf');
    const csvText = csvBuffer.toString('utf8');
    assert.match(csvText, /createdAt,actorLogin/);
    assert.match(csvText, /security\.access_denied/);

    const jsonResponse = await fetch(`${api.baseUrl}/api/audit/export?format=json&actor=ivan`, {
      headers: { Cookie: admin.cookie },
    });
    assert.equal(jsonResponse.status, 200);
    const json = await jsonResponse.json();
    assert.ok(Array.isArray(json.entries));
    assert.ok(json.entries.length >= 1);

    const exportAudit = await api.request('/api/audit?action=audit.exported', {
      cookie: admin.cookie,
    });
    assert.ok(exportAudit.data.entries.length >= 2);
  } finally {
    await api.close();
  }
});
