import type { Category, TileInk } from '../data/projects';
import { createId, type ProjectRecord } from './projectsStore';

export interface DirectionColor {
  id: string;
  label: string;
  hue: number;
  saturation: number;
  lightness: number;
  ink: TileInk;
}

/**
 * Направления задаёт сам пользователь. Палитра ограничена фирменными
 * оттенками (синий / лайм / оранжевый и их соседние тона), чтобы плитки
 * на витрине оставались контрастными и в одном стиле.
 */
export const DIRECTION_COLORS: readonly DirectionColor[] = [
  { id: 'blue', label: 'Синий', hue: 226, saturation: 54, lightness: 37, ink: 'light' },
  { id: 'sky', label: 'Голубой', hue: 212, saturation: 62, lightness: 43, ink: 'light' },
  { id: 'navy', label: 'Тёмно-синий', hue: 232, saturation: 48, lightness: 29, ink: 'light' },
  { id: 'teal', label: 'Бирюзовый', hue: 178, saturation: 52, lightness: 36, ink: 'light' },
  { id: 'lime', label: 'Лаймовый', hue: 68, saturation: 68, lightness: 50, ink: 'dark' },
  { id: 'olive', label: 'Оливковый', hue: 78, saturation: 55, lightness: 44, ink: 'dark' },
  { id: 'orange', label: 'Оранжевый', hue: 42, saturation: 90, lightness: 55, ink: 'dark' },
  { id: 'amber', label: 'Янтарный', hue: 32, saturation: 88, lightness: 55, ink: 'dark' },
];

export const DEFAULT_DIRECTION_COLOR_ID = DIRECTION_COLORS[0].id;
export const MAX_DIRECTION_NAME_LENGTH = 40;

export interface DirectionRecord {
  id: string;
  name: string;
  colorId: string;
  createdAt: string;
  version: number;
}

const DIRECTIONS_KEY = 'project-showcase:directions:v1';

/** Названия и цвета направлений из прежней версии — только для миграции старых проектов. */
const LEGACY_DIRECTIONS: Record<string, { name: string; colorId: string }> = {
  digital: { name: 'Цифровизация', colorId: 'blue' },
  people: { name: 'Команда', colorId: 'lime' },
  innovation: { name: 'Инновации', colorId: 'orange' },
  efficiency: { name: 'Эффективность', colorId: 'olive' },
  clients: { name: 'Клиенты', colorId: 'sky' },
  infrastructure: { name: 'Инфраструктура', colorId: 'navy' },
};

export function getDirectionColor(colorId: string): DirectionColor {
  return DIRECTION_COLORS.find((color) => color.id === colorId) ?? DIRECTION_COLORS[0];
}

export function isValidDirectionColorId(colorId: string): boolean {
  return DIRECTION_COLORS.some((color) => color.id === colorId);
}

/** Яркий акцент для точек, чипов и образцов цвета. */
export function getDirectionAccent(colorId: string): string {
  const color = getDirectionColor(colorId);
  return `hsl(${color.hue} ${Math.min(color.saturation + 12, 85)}% 62%)`;
}

/** Преобразует пользовательское направление в формат, который понимает витрина. */
export function directionToCategory(direction: DirectionRecord): Category {
  const color = getDirectionColor(direction.colorId);
  return {
    id: direction.id,
    name: direction.name,
    hue: color.hue,
    saturation: color.saturation,
    lightness: color.lightness,
    ink: color.ink,
  };
}

export function normalizeDirectionName(value: string): string {
  return value.trim().replace(/\s+/g, ' ').slice(0, MAX_DIRECTION_NAME_LENGTH);
}

export function isDirectionNameTaken(
  directions: readonly DirectionRecord[],
  name: string,
  excludeId?: string,
): boolean {
  const normalized = normalizeDirectionName(name).toLocaleLowerCase('ru-RU');
  if (!normalized) return false;
  return directions.some(
    (direction) =>
      direction.id !== excludeId &&
      direction.name.toLocaleLowerCase('ru-RU') === normalized,
  );
}

/** Следующий цвет палитры: реже всего использованный, при равенстве — первый по списку. */
export function pickNextDirectionColorId(directions: readonly DirectionRecord[]): string {
  const usage = new Map<string, number>(DIRECTION_COLORS.map((color) => [color.id, 0]));
  for (const direction of directions) {
    const colorId = isValidDirectionColorId(direction.colorId)
      ? direction.colorId
      : DEFAULT_DIRECTION_COLOR_ID;
    usage.set(colorId, (usage.get(colorId) ?? 0) + 1);
  }

  let best = DIRECTION_COLORS[0].id;
  let bestCount = Number.POSITIVE_INFINITY;
  for (const color of DIRECTION_COLORS) {
    const count = usage.get(color.id) ?? 0;
    if (count < bestCount) {
      best = color.id;
      bestCount = count;
    }
  }
  return best;
}

function sanitizeDirection(raw: unknown): DirectionRecord | null {
  if (!raw || typeof raw !== 'object') return null;

  const candidate = raw as Partial<DirectionRecord>;
  const name = normalizeDirectionName(typeof candidate.name === 'string' ? candidate.name : '');
  if (!name) return null;

  return {
    id:
      typeof candidate.id === 'string' && candidate.id.length > 0
        ? candidate.id
        : createId('direction'),
    name,
    colorId:
      typeof candidate.colorId === 'string' && isValidDirectionColorId(candidate.colorId)
        ? candidate.colorId
        : DEFAULT_DIRECTION_COLOR_ID,
    createdAt:
      typeof candidate.createdAt === 'string' ? candidate.createdAt : new Date().toISOString(),
    version:
      typeof candidate.version === 'number' && Number.isFinite(candidate.version)
        ? Math.max(1, Math.round(candidate.version))
        : 1,
  };
}

export function loadDirections(): DirectionRecord[] {
  try {
    const raw = window.localStorage.getItem(DIRECTIONS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    const directions: DirectionRecord[] = [];
    const seenIds = new Set<string>();
    for (const item of parsed) {
      const sanitized = sanitizeDirection(item);
      if (sanitized && !seenIds.has(sanitized.id)) {
        seenIds.add(sanitized.id);
        directions.push(sanitized);
      }
    }
    return directions;
  } catch {
    return [];
  }
}

export function saveDirections(directions: readonly DirectionRecord[]): void {
  try {
    window.localStorage.setItem(DIRECTIONS_KEY, JSON.stringify(directions));
  } catch {
    // Storage may be unavailable; the current session keeps working in memory.
  }
}

/**
 * Гарантирует, что у каждого проекта есть направление в списке.
 * Нужно при первом запуске новой версии: старые проекты ссылались на
 * предустановленные направления, и мы переносим только реально используемые из них.
 */
export function reconcileDirections(
  directions: readonly DirectionRecord[],
  projects: readonly ProjectRecord[],
): { directions: DirectionRecord[]; changed: boolean } {
  const knownIds = new Set(directions.map((direction) => direction.id));
  const next = [...directions];
  const usedNames = new Set(next.map((direction) => direction.name.toLocaleLowerCase('ru-RU')));

  for (const project of projects) {
    const categoryId = project.categoryId;
    if (!categoryId || knownIds.has(categoryId)) continue;

    knownIds.add(categoryId);
    const legacy = LEGACY_DIRECTIONS[categoryId];

    let name = legacy?.name ?? 'Направление';
    if (!legacy && usedNames.has(name.toLocaleLowerCase('ru-RU'))) {
      let suffix = 2;
      while (usedNames.has(`Направление ${suffix}`.toLocaleLowerCase('ru-RU'))) suffix += 1;
      name = `Направление ${suffix}`;
    }
    usedNames.add(name.toLocaleLowerCase('ru-RU'));

    next.push({
      id: categoryId,
      name,
      colorId: legacy?.colorId ?? pickNextDirectionColorId(next),
      createdAt: project.createdAt,
      version: 1,
    });
  }

  return { directions: next, changed: next.length !== directions.length };
}
