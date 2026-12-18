export function parseAuditDetails(raw) {
  try {
    const parsed = JSON.parse(raw || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function mapAuditRow(row) {
  return {
    id: row.id,
    createdAt: row.created_at,
    actorId: row.actor_id,
    actorLogin: row.actor_login,
    actorName: row.actor_name,
    action: row.action,
    entityType: row.entity_type,
    entityId: row.entity_id,
    entityName: row.entity_name,
    summary: row.summary,
    details: parseAuditDetails(row.details),
    ip: row.ip,
  };
}

export function normalizeAuditDateBound(raw, endOfDay) {
  const value = String(raw || '').trim();
  if (!value) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return `${value}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? '' : parsed.toISOString();
}

export function buildAuditFilter(url) {
  const action = (url.searchParams.get('action') || '').trim();
  const query = (url.searchParams.get('q') || '').trim().slice(0, 120);
  const actor = (url.searchParams.get('actor') || '').trim().slice(0, 120);
  const from = normalizeAuditDateBound(url.searchParams.get('from'), false);
  const to = normalizeAuditDateBound(url.searchParams.get('to'), true);
  const where = [];
  const params = [];
  if (action) {
    where.push('action = ?');
    params.push(action);
  }
  if (query) {
    const like = `%${query}%`;
    where.push('(summary LIKE ? OR actor_login LIKE ? OR actor_name LIKE ? OR entity_name LIKE ?)');
    params.push(like, like, like, like);
  }
  if (actor) {
    const like = `%${actor}%`;
    where.push('(actor_login LIKE ? OR actor_name LIKE ?)');
    params.push(like, like);
  }
  if (from) {
    where.push('created_at >= ?');
    params.push(from);
  }
  if (to) {
    where.push('created_at <= ?');
    params.push(to);
  }
  return { whereSql: where.length > 0 ? `WHERE ${where.join(' AND ')}` : '', params };
}

export function csvCell(value) {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
