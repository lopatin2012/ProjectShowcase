import type { Category, TileInk } from '../data/projects';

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
  { id: 'gold', label: 'Золотой', hue: 49, saturation: 86, lightness: 52, ink: 'dark' },
  { id: 'coral', label: 'Коралловый', hue: 14, saturation: 78, lightness: 44, ink: 'light' },
  { id: 'rose', label: 'Розовый', hue: 344, saturation: 66, lightness: 44, ink: 'light' },
  { id: 'magenta', label: 'Пурпурный', hue: 318, saturation: 58, lightness: 44, ink: 'light' },
  { id: 'violet', label: 'Фиолетовый', hue: 266, saturation: 54, lightness: 43, ink: 'light' },
  { id: 'indigo', label: 'Индиго', hue: 244, saturation: 56, lightness: 40, ink: 'light' },
  { id: 'cyan', label: 'Бирюзово-голубой', hue: 192, saturation: 62, lightness: 38, ink: 'light' },
  { id: 'emerald', label: 'Изумрудный', hue: 134, saturation: 46, lightness: 34, ink: 'light' },
  { id: 'mint', label: 'Мятный', hue: 158, saturation: 50, lightness: 36, ink: 'light' },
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
      direction.id !== excludeId && direction.name.toLocaleLowerCase('ru-RU') === normalized,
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
