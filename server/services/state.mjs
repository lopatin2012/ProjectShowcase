export function createStateService({ db, statements }) {
  function withTransaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function getRevisionValue(key) {
    const row = statements.getMeta.get(key);
    return row ? Number(row.value) || 0 : 0;
  }

  function bumpRevision(key) {
    const next = getRevisionValue(key) + 1;
    statements.setMeta.run(key, String(next));
    return next;
  }

  function getRevisions() {
    return {
      projects: getRevisionValue('projects_revision'),
      directions: getRevisionValue('directions_revision'),
      notifications: getRevisionValue('notifications_revision'),
    };
  }

  return { withTransaction, getRevisionValue, bumpRevision, getRevisions };
}
