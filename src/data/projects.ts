export type TileInk = 'light' | 'dark';

export interface Category {
  id: string;
  name: string;
  /** Base hue of the category tiles, degrees (HSL). */
  hue: number;
  saturation: number;
  lightness: number;
  /** Text color on tiles: light on dark blue tiles, dark navy on lime/orange tiles. */
  ink: TileInk;
}

export const ONGOING_LABEL = 'по н.в.';

export interface ProjectSchedule {
  startDate: string;
  endDate: string | null;
}

const MS_PER_DAY = 86_400_000;

function isoDateToUtc(isoDate: string): number {
  const [year, month, day] = isoDate.split('-').map(Number);
  return Date.UTC(year, month - 1, day);
}

/** Formats an ISO date as DD.MM.YYYY without relying on the runtime timezone. */
export function formatDate(isoDate: string): string {
  const [year, month, day] = isoDate.split('-');
  return `${day}.${month}.${year}`;
}

export function formatEndDate(endDate: string | null): string {
  return endDate ? formatDate(endDate) : ONGOING_LABEL;
}

/** Today's local calendar date expressed as a UTC midnight, safe for day arithmetic. */
export function getTodayAnchor(now: Date = new Date()): number {
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
}

/**
 * Days the project has already been running (for ongoing projects) or the
 * number of days it took from start to finish (for completed ones).
 */
export function getDurationDays(
  project: ProjectSchedule,
  todayAnchor: number = getTodayAnchor(),
): number {
  const start = isoDateToUtc(project.startDate);
  const end = project.endDate ? isoDateToUtc(project.endDate) : todayAnchor;
  return Math.max(0, Math.round((end - start) / MS_PER_DAY));
}

/** Formats an integer with Russian thousands separators: 58234 → "58 234". */
export function formatInteger(value: number): string {
  return Math.max(0, Math.round(value)).toLocaleString('ru-RU');
}

function pluralizeDays(count: number): string {
  const absolute = Math.abs(Math.round(count));
  const lastTwo = absolute % 100;
  const lastOne = absolute % 10;

  if (lastTwo >= 11 && lastTwo <= 14) return 'дней';
  if (lastOne === 1) return 'день';
  if (lastOne >= 2 && lastOne <= 4) return 'дня';
  return 'дней';
}

/** Example: "405 дней" / "1 048 дней" with a non-breaking space before the word. */
export function formatDurationLabel(days: number): string {
  const rounded = Math.max(0, Math.round(days));
  return `${rounded.toLocaleString('ru-RU')}\u00A0${pluralizeDays(rounded)}`;
}

/** One-line period: "17.03.2025 — по н.в." or "05.11.2024 — 15.12.2025". */
export function getPeriodLabel(project: ProjectSchedule): string {
  return `${formatDate(project.startDate)} — ${formatEndDate(project.endDate)}`;
}
