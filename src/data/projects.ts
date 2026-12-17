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

export interface Project {
  id: string;
  categoryId: string;
  name: string;
  /** ISO date, YYYY-MM-DD. */
  startDate: string;
  /** ISO date, YYYY-MM-DD. `null` means the project is still running ("по н.в."). */
  endDate: string | null;
  /** Importance coefficient on a 1–10 scale; one of the size multipliers. */
  importance: number;
  /** Reward / base task cost on a 1–10 scale; also a size multiplier. */
  reward: number;
}

export const ONGOING_LABEL = 'по н.в.';

/**
 * Palette follows logo_en.png: brand blue / lime / orange plus white ink.
 * Order matters for the full layout: every two neighbouring directions share
 * a column, so totals of neighbouring pairs are kept close to each other.
 */
export const CATEGORIES: readonly Category[] = [
  { id: 'digital', name: 'Цифровизация', hue: 226, saturation: 54, lightness: 37, ink: 'light' },
  { id: 'people', name: 'Команда', hue: 68, saturation: 68, lightness: 50, ink: 'dark' },
  { id: 'innovation', name: 'Инновации', hue: 42, saturation: 90, lightness: 55, ink: 'dark' },
  { id: 'efficiency', name: 'Эффективность', hue: 74, saturation: 55, lightness: 43, ink: 'dark' },
  { id: 'clients', name: 'Клиенты', hue: 217, saturation: 60, lightness: 40, ink: 'light' },
  {
    id: 'infrastructure',
    name: 'Инфраструктура',
    hue: 224,
    saturation: 48,
    lightness: 30,
    ink: 'light',
  },
];

export const PROJECTS: readonly Project[] = [
  // Цифровизация
  {
    id: 'self-service-portal',
    categoryId: 'digital',
    name: 'Единый портал самообслуживания',
    startDate: '2025-02-10',
    endDate: null,
    importance: 9.6,
    reward: 9,
  },
  {
    id: 'ai-operator-assistant',
    categoryId: 'digital',
    name: 'ИИ-ассистент оператора',
    startDate: '2025-09-01',
    endDate: '2026-12-30',
    importance: 8.1,
    reward: 7,
  },
  {
    id: 'mobile-app',
    categoryId: 'digital',
    name: 'Мобильное приложение',
    startDate: '2024-04-15',
    endDate: '2025-11-20',
    importance: 6.8,
    reward: 6,
  },
  {
    id: 'data-warehouse',
    categoryId: 'digital',
    name: 'Единое хранилище данных',
    startDate: '2025-06-03',
    endDate: '2027-03-31',
    importance: 5.5,
    reward: 8,
  },
  {
    id: 'paperless-flow',
    categoryId: 'digital',
    name: 'Безбумажные процессы',
    startDate: '2024-10-01',
    endDate: '2026-06-30',
    importance: 4.2,
    reward: 4,
  },

  // Клиенты
  {
    id: 'loyalty-program',
    categoryId: 'clients',
    name: 'Программа лояльности «Вектор»',
    startDate: '2025-03-17',
    endDate: null,
    importance: 9.2,
    reward: 8,
  },
  {
    id: 'contact-center',
    categoryId: 'clients',
    name: 'Обновление контакт-центра',
    startDate: '2025-05-12',
    endDate: '2026-09-30',
    importance: 7.4,
    reward: 6,
  },
  {
    id: 'voice-analytics',
    categoryId: 'clients',
    name: 'Речевая аналитика обращений',
    startDate: '2024-11-05',
    endDate: '2025-12-15',
    importance: 6.1,
    reward: 5,
  },
  {
    id: 'feedback-hub',
    categoryId: 'clients',
    name: 'Единое окно обратной связи',
    startDate: '2025-08-01',
    endDate: null,
    importance: 4.9,
    reward: 4,
  },
  {
    id: 'service-scenarios',
    categoryId: 'clients',
    name: 'Сервисные сценарии 2.0',
    startDate: '2026-01-19',
    endDate: null,
    importance: 3.8,
    reward: 3,
  },

  // Эффективность
  {
    id: 'lean-office',
    categoryId: 'efficiency',
    name: 'Программа «Бережливый офис»',
    startDate: '2024-02-01',
    endDate: null,
    importance: 9.0,
    reward: 7,
  },
  {
    id: 'procurement',
    categoryId: 'efficiency',
    name: 'Оптимизация закупочных процедур',
    startDate: '2024-06-10',
    endDate: '2025-12-29',
    importance: 7.6,
    reward: 6,
  },
  {
    id: 'management-reporting',
    categoryId: 'efficiency',
    name: 'Автоматизация отчётности',
    startDate: '2025-04-07',
    endDate: '2026-11-30',
    importance: 6.4,
    reward: 5,
  },
  {
    id: 'warehouse-twin',
    categoryId: 'efficiency',
    name: 'Цифровой двойник склада',
    startDate: '2025-10-01',
    endDate: '2027-06-30',
    importance: 5.2,
    reward: 6,
  },
  {
    id: 'energy-efficiency',
    categoryId: 'efficiency',
    name: 'Снижение энергозатрат',
    startDate: '2024-09-02',
    endDate: null,
    importance: 4.0,
    reward: 4,
  },

  // Инфраструктура
  {
    id: 'import-substitution',
    categoryId: 'infrastructure',
    name: 'Суверенный ИТ-ландшафт',
    startDate: '2024-03-11',
    endDate: '2027-12-31',
    importance: 8.4,
    reward: 10,
  },
  {
    id: 'private-cloud',
    categoryId: 'infrastructure',
    name: 'Частная облачная платформа',
    startDate: '2025-01-20',
    endDate: null,
    importance: 6.9,
    reward: 7,
  },
  {
    id: 'it-service-model',
    categoryId: 'infrastructure',
    name: 'Сервисная модель ИТ',
    startDate: '2024-08-19',
    endDate: '2026-08-31',
    importance: 5.6,
    reward: 5,
  },
  {
    id: 'data-security',
    categoryId: 'infrastructure',
    name: 'Контур защиты данных',
    startDate: '2025-07-01',
    endDate: null,
    importance: 4.6,
    reward: 5,
  },
  {
    id: 'network-upgrade',
    categoryId: 'infrastructure',
    name: 'Развитие сети площадок',
    startDate: '2026-03-02',
    endDate: '2027-11-30',
    importance: 3.7,
    reward: 4,
  },

  // Команда
  {
    id: 'talent-pool',
    categoryId: 'people',
    name: 'Кадровый резерв нового поколения',
    startDate: '2025-01-15',
    endDate: null,
    importance: 7.8,
    reward: 6,
  },
  {
    id: 'mentoring-academy',
    categoryId: 'people',
    name: 'Академия наставничества',
    startDate: '2024-09-16',
    endDate: '2026-07-15',
    importance: 6.0,
    reward: 4,
  },
  {
    id: 'internal-comms',
    categoryId: 'people',
    name: 'Единая платформа коммуникаций',
    startDate: '2025-11-10',
    endDate: null,
    importance: 4.8,
    reward: 3,
  },
  {
    id: 'employee-care',
    categoryId: 'people',
    name: 'Забота о сотрудниках',
    startDate: '2026-02-02',
    endDate: '2026-12-28',
    importance: 3.9,
    reward: 4,
  },
  {
    id: 'digital-onboarding',
    categoryId: 'people',
    name: 'Цифровой онбординг',
    startDate: '2025-04-21',
    endDate: '2025-10-31',
    importance: 3.2,
    reward: 3,
  },

  // Инновации
  {
    id: 'rnd-materials',
    categoryId: 'innovation',
    name: 'НИОКР: новые материалы',
    startDate: '2024-05-06',
    endDate: '2027-04-30',
    importance: 8.8,
    reward: 9,
  },
  {
    id: 'ai-competence-center',
    categoryId: 'innovation',
    name: 'Центр компетенций по ИИ',
    startDate: '2025-06-02',
    endDate: null,
    importance: 7.0,
    reward: 6,
  },
  {
    id: 'predictive-maintenance',
    categoryId: 'innovation',
    name: 'Предиктивный мониторинг',
    startDate: '2025-02-24',
    endDate: '2026-10-30',
    importance: 5.9,
    reward: 5,
  },
  {
    id: 'drone-logistics',
    categoryId: 'innovation',
    name: 'Пилот беспилотной логистики',
    startDate: '2025-09-15',
    endDate: '2026-08-31',
    importance: 4.7,
    reward: 4,
  },
  {
    id: 'idea-factory',
    categoryId: 'innovation',
    name: 'Фабрика идей',
    startDate: '2024-12-02',
    endDate: null,
    importance: 3.6,
    reward: 3,
  },
];

/** Formats an ISO date as DD.MM.YYYY without relying on the runtime timezone. */
export function formatDate(isoDate: string): string {
  const [year, month, day] = isoDate.split('-');
  return `${day}.${month}.${year}`;
}

export function formatEndDate(endDate: string | null): string {
  return endDate ? formatDate(endDate) : ONGOING_LABEL;
}

export type ProjectSchedule = Pick<Project, 'startDate' | 'endDate'>;
export type ProjectMetricsInput = Pick<Project, 'startDate' | 'endDate' | 'importance' | 'reward'>;

export const MS_PER_DAY = 86_400_000;

function isoDateToUtc(isoDate: string): number {
  const [year, month, day] = isoDate.split('-').map(Number);
  return Date.UTC(year, month - 1, day);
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

/**
 * Duration multiplier for the tile size: 0.8 for a project that has just
 * started and grows logarithmically with the project length in years
 * (1 year → 1.2, 3 years → 1.45, 4 years → 1.52 and so on).
 */
export function getDurationFactor(days: number): number {
  const years = Math.max(0, days) / 365;
  return 0.8 + 0.4 * Math.log2(1 + years);
}

/**
 * Effective size weight: reward (base task cost) × importance coefficient ×
 * duration factor. Used by the mosaic for the relative tile area.
 */
export function getProjectWeight(
  project: ProjectMetricsInput,
  todayAnchor: number = getTodayAnchor(),
): number {
  const days = getDurationDays(project, todayAnchor);
  return project.reward * project.importance * getDurationFactor(days);
}

/**
 * Calculated sum shown in the tile: base task cost (reward) multiplied by the
 * importance coefficient and the number of project days.
 */
export function getCalculatedSum(
  project: ProjectMetricsInput,
  todayAnchor: number = getTodayAnchor(),
): number {
  const days = getDurationDays(project, todayAnchor);
  return Math.max(0, Math.round(project.reward * project.importance * days));
}

/** Formats an integer with Russian thousands separators: 58234 → "58 234". */
export function formatInteger(value: number): string {
  return Math.max(0, Math.round(value)).toLocaleString('ru-RU');
}

export function pluralizeDays(count: number): string {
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

/** A compact subset of the portfolio for narrow and small screens. */
export const COMPACT_CATEGORY_IDS = ['digital', 'clients', 'efficiency'] as const;

/** Three leading projects of each compact direction: nine stacked tiles for compact multi-column layouts. */
export const COMPACT_PROJECT_IDS: readonly string[] = [
  'self-service-portal',
  'ai-operator-assistant',
  'mobile-app',
  'loyalty-program',
  'contact-center',
  'voice-analytics',
  'lean-office',
  'procurement',
  'management-reporting',
];

/** Two leading projects of each direction for narrow phones: six taller tiles stay readable. */
export const COMPACT_PHONE_PROJECT_IDS: readonly string[] = [
  'self-service-portal',
  'ai-operator-assistant',
  'loyalty-program',
  'contact-center',
  'lean-office',
  'procurement',
];
