import { randomUUID } from 'node:crypto';
import { httpError, readJsonBody, sendJson } from '../http.mjs';

const MAX_PRESETS_PER_USER = 30;
const MAX_PRESET_NAME_LENGTH = 80;
const PERIOD_RE = /^(month|quarter|year|all|year:\d{4})$/;
const STATUSES = new Set(['active', 'completed', 'overdue']);

function uniqueStrings(value, maxItems = 100) {
  if (!Array.isArray(value)) return [];
  const result = [];
  const seen = new Set();
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim().slice(0, 120);
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
    if (result.length >= maxItems) break;
  }
  return result;
}

function sanitizePresetFilters(raw) {
  const filters = raw && typeof raw === 'object' ? raw : {};
  const period =
    typeof filters.period === 'string' && PERIOD_RE.test(filters.period) ? filters.period : 'year';
  const sort = filters.sort === 'date-asc' ? 'date-asc' : 'date-desc';
  const query = typeof filters.query === 'string' ? filters.query.trim().slice(0, 120) : '';
  const directionIds = uniqueStrings(filters.directionIds);
  const statuses = uniqueStrings(filters.statuses)
    .filter((status) => STATUSES.has(status))
    .slice(0, 3);
  const assigneeIds = uniqueStrings(filters.assigneeIds);
  return { period, sort, query, directionIds, statuses, assigneeIds };
}

function mapPresetRow(row) {
  let filters;
  try {
    filters = sanitizePresetFilters(JSON.parse(row.filters || '{}'));
  } catch {
    filters = sanitizePresetFilters({});
  }
  return {
    id: row.id,
    name: row.name,
    filters,
    createdAt: row.created_at,
  };
}

export function FilterPresetsRoutes(ctx) {
  const { statements, nowIso, requireAuth } = ctx;
  return async function handleFilterPresetsRoutes(req, res, _url, method, pathname) {
    if (pathname === '/api/filter-presets' && method === 'GET') {
      const auth = requireAuth(req);
      const presets = statements.listFilterPresetsByUser.all(auth.user.id).map(mapPresetRow);
      sendJson(res, 200, { presets });
      return;
    }

    if (pathname === '/api/filter-presets' && method === 'POST') {
      const auth = requireAuth(req);
      const body = await readJsonBody(req);
      const name =
        typeof body.name === 'string' ? body.name.trim().slice(0, MAX_PRESET_NAME_LENGTH) : '';
      if (!name) throw httpError(400, 'Введите название сохранённого фильтра');
      const existing = statements.listFilterPresetsByUser.all(auth.user.id);
      if (existing.length >= MAX_PRESETS_PER_USER) {
        throw httpError(400, `Можно сохранить не более ${MAX_PRESETS_PER_USER} фильтров`);
      }
      if (existing.some((item) => item.name.toLowerCase() === name.toLowerCase())) {
        throw httpError(400, 'Фильтр с таким названием уже сохранён');
      }
      const id = `preset-${randomUUID()}`;
      const now = nowIso();
      const filters = sanitizePresetFilters(body.filters);
      statements.insertFilterPreset.run(id, auth.user.id, name, JSON.stringify(filters), now, now);
      sendJson(res, 201, { preset: { id, name, filters, createdAt: now } });
      return;
    }

    const presetMatch = pathname.match(/^\/api\/filter-presets\/([^/]+)$/);
    if (presetMatch && method === 'DELETE') {
      const auth = requireAuth(req);
      const presetId = decodeURIComponent(presetMatch[1]);
      const result = statements.deleteFilterPreset.run(presetId, auth.user.id);
      if ((result?.changes ?? 0) === 0) throw httpError(404, 'Сохранённый фильтр не найден');
      sendJson(res, 200, { ok: true });
      return;
    }

    return false;
  };
}
