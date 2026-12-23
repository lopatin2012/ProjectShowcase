import { httpError } from './http.mjs';

const DIRECTION_COLOR_IDS = new Set([
  'blue',
  'sky',
  'navy',
  'teal',
  'lime',
  'olive',
  'orange',
  'amber',
  'gold',
  'coral',
  'rose',
  'magenta',
  'violet',
  'indigo',
  'cyan',
  'emerald',
  'mint',
]);

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function requiredString(value, maxLength, fieldName) {
  if (typeof value !== 'string') throw httpError(400, `Некорректное поле: ${fieldName}`);
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength) {
    throw httpError(400, `Некорректное поле: ${fieldName}`);
  }
  return trimmed;
}

function optionalString(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLength);
}

function isValidIsoDate(value) {
  return typeof value === 'string' && ISO_DATE_RE.test(value);
}

function uniqueStringIds(value, maxItems = 500) {
  if (!Array.isArray(value)) return [];
  const ids = [];
  const seen = new Set();
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const id = item.trim();
    if (!id || id.length > 120 || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
    if (ids.length >= maxItems) break;
  }
  return ids;
}

export function sanitizeTaskServer(raw, depth = 0) {
  if (!isPlainObject(raw) || depth > 40) throw httpError(400, 'Некорректная задача');
  const title = requiredString(raw.title, 300, 'task.title');
  const id = requiredString(raw.id, 120, 'task.id');
  const startDate = isValidIsoDate(raw.startDate) ? raw.startDate : null;
  const endDate = isValidIsoDate(raw.endDate) ? raw.endDate : null;
  if (!startDate || !endDate) throw httpError(400, 'Некорректные даты задачи');
  const baseCost = Number(raw.baseCost);
  if (!Number.isFinite(baseCost)) throw httpError(400, 'Некорректная стоимость задачи');
  const assigneeIds = uniqueStringIds(raw.assigneeIds ?? (raw.assigneeId ? [raw.assigneeId] : []));
  const childrenRaw = Array.isArray(raw.children) ? raw.children : [];
  if (childrenRaw.length > 500) throw httpError(400, 'Слишком много подзадач');
  const children = childrenRaw.map((child) => sanitizeTaskServer(child, depth + 1));
  return {
    id,
    title,
    description: optionalString(raw.description, 2000),
    baseCost: Math.min(10, Math.max(1, Math.round(baseCost))),
    startDate,
    // biome-ignore lint/complexity/useMathMinMax: ISO date strings compare lexicographically
    endDate: endDate < startDate ? startDate : endDate,
    completed: Boolean(raw.completed),
    locked: Boolean(raw.locked),
    creatorId:
      typeof raw.creatorId === 'string' && raw.creatorId.trim()
        ? raw.creatorId.trim().slice(0, 120)
        : null,
    assigneeIds,
    assigneeId: assigneeIds[0] ?? null,
    createdAt: optionalString(raw.createdAt, 80) || new Date().toISOString(),
    children,
  };
}

export function sanitizeProjectServer(raw) {
  if (!isPlainObject(raw)) throw httpError(400, 'Некорректный проект');
  const id = requiredString(raw.id, 120, 'project.id');
  const name = requiredString(raw.name, 200, 'project.name');
  const categoryId = typeof raw.categoryId === 'string' ? raw.categoryId.trim().slice(0, 120) : '';
  const startDate = isValidIsoDate(raw.startDate) ? raw.startDate : null;
  const endDate =
    raw.endDate === null || raw.endDate === undefined
      ? null
      : isValidIsoDate(raw.endDate)
        ? raw.endDate
        : null;
  if (!startDate) throw httpError(400, 'Некорректная дата начала проекта');
  const importance = Number(raw.importance);
  if (!Number.isFinite(importance) || importance < 1 || importance > 10) {
    throw httpError(400, 'Некорректная важность проекта');
  }
  const memberIds = uniqueStringIds(raw.memberIds);
  const ownerId =
    typeof raw.ownerId === 'string' && raw.ownerId.trim()
      ? raw.ownerId.trim().slice(0, 120)
      : (memberIds[0] ?? 'admin');
  const tasksRaw = Array.isArray(raw.tasks) ? raw.tasks : [];
  if (tasksRaw.length > 1000) throw httpError(400, 'Слишком много задач');
  const tasks = tasksRaw.map((task) => sanitizeTaskServer(task));
  return {
    id,
    name,
    categoryId,
    description: optionalString(raw.description, 2000),
    startDate,
    endDate,
    importance: Math.round(importance * 10) / 10,
    ownerId,
    completed: Boolean(raw.completed),
    customer: optionalString(raw.customer, 160),
    memberIds,
    createdAt: optionalString(raw.createdAt, 80) || new Date().toISOString(),
    tasks,
  };
}

export function sanitizeProjectsPayload(rawText) {
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw httpError(400, 'Некорректный JSON проектов');
  }
  if (!Array.isArray(parsed)) throw httpError(400, 'Проекты должны быть массивом');
  if (parsed.length > 2000) throw httpError(400, 'Слишком много проектов');
  const projects = parsed.map((project) => sanitizeProjectServer(project));
  const ids = new Set();
  for (const project of projects) {
    if (ids.has(project.id)) throw httpError(400, 'Дублирующийся id проекта');
    ids.add(project.id);
  }
  return projects;
}

export function sanitizeDirectionServer(raw) {
  if (!isPlainObject(raw)) throw httpError(400, 'Некорректное направление');
  const id = requiredString(raw.id, 120, 'direction.id');
  const name = requiredString(raw.name, 80, 'direction.name');
  if (!DIRECTION_COLOR_IDS.has(raw.colorId)) throw httpError(400, 'Некорректный цвет направления');
  return {
    id,
    name,
    colorId: raw.colorId,
    createdAt: optionalString(raw.createdAt, 80) || new Date().toISOString(),
  };
}

export function sanitizeDirectionsPayload(rawText) {
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw httpError(400, 'Некорректный JSON направлений');
  }
  if (!Array.isArray(parsed)) throw httpError(400, 'Направления должны быть массивом');
  if (parsed.length > 500) throw httpError(400, 'Слишком много направлений');
  const directions = parsed.map((direction) => sanitizeDirectionServer(direction));
  const ids = new Set();
  for (const direction of directions) {
    if (ids.has(direction.id)) throw httpError(400, 'Дублирующийся id направления');
    ids.add(direction.id);
  }
  return directions;
}

export function assertAssigneesInMembers(project, task) {
  if (!Array.isArray(task.assigneeIds)) return;
  for (const id of task.assigneeIds) {
    if (!project.memberIds.includes(id)) {
      throw httpError(403, 'Исполнитель должен быть участником проекта');
    }
  }
}

/* ── Proxy trust & client IP ───────────────────────────────────── */
