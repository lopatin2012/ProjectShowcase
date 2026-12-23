import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { openDatabase } from '../../server/database.mjs';

test('schema migrations are versioned, applied once and reported by openDatabase', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'showcase-migrations-'));
  const dbPath = path.join(dir, 'test.sqlite');
  try {
    const first = openDatabase(dbPath);
    assert.equal(first.schemaVersion, 9);
    const rows = first.db
      .prepare('SELECT version, name FROM schema_migrations ORDER BY version ASC')
      .all();
    assert.deepEqual(
      rows.map((row) => [row.version, row.name]),
      [
        [1, 'initial_schema'],
        [2, 'users_email'],
        [3, 'email_outbox_retry_and_html'],
        [4, 'notification_preferences_digest'],
        [5, 'filter_presets'],
        [6, 'soft_delete_projects_and_tasks'],
        [7, 'project_comments'],
        [8, 'project_attachments'],
        [9, 'locked_reopen_tasks'],
      ],
    );
    const userColumns = first.db
      .prepare('PRAGMA table_info(users)')
      .all()
      .map((row) => row.name);
    assert.ok(userColumns.includes('email'));
    const outboxColumns = first.db
      .prepare('PRAGMA table_info(email_outbox)')
      .all()
      .map((row) => row.name);
    assert.ok(outboxColumns.includes('next_attempt_at'));
    assert.ok(outboxColumns.includes('html'));
    const prefColumns = first.db
      .prepare('PRAGMA table_info(notification_preferences)')
      .all()
      .map((row) => row.name);
    assert.ok(prefColumns.includes('digest'));
    const projectColumns = first.db
      .prepare('PRAGMA table_info(projects)')
      .all()
      .map((row) => row.name);
    assert.ok(projectColumns.includes('deleted_at'));
    assert.ok(projectColumns.includes('deleted_by'));
    const taskColumns = first.db
      .prepare('PRAGMA table_info(tasks)')
      .all()
      .map((row) => row.name);
    assert.ok(taskColumns.includes('deleted_at'));
    assert.ok(taskColumns.includes('deleted_by'));
    assert.ok(taskColumns.includes('locked'));
    const presetTable = first.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'filter_presets'")
      .get();
    assert.ok(presetTable);
    const commentsTable = first.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'project_comments'")
      .get();
    assert.ok(commentsTable);
    const commentColumns = first.db
      .prepare('PRAGMA table_info(project_comments)')
      .all()
      .map((row) => row.name);
    assert.ok(commentColumns.includes('attachment_id'));
    const attachmentsTable = first.db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'project_attachments'",
      )
      .get();
    assert.ok(attachmentsTable);
    const appliedCount = rows.length;
    first.db.close();

    // Re-opening the same database must not re-apply already recorded migrations.
    const second = openDatabase(dbPath);
    const again = second.db.prepare('SELECT COUNT(*) AS count FROM schema_migrations').get();
    assert.equal(again.count, appliedCount);
    assert.equal(second.schemaVersion, 9);
    second.db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
