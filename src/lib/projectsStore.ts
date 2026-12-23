import { getDurationDays, getTodayAnchor } from '../data/projects.ts';

export interface TaskRecord {
  id: string;
  title: string;
  description: string;
  /** Base task cost ("базовая стоимость"), 1–10; a multiplier of the project's sum. */
  baseCost: number;
  /** ISO date, YYYY-MM-DD. */
  startDate: string;
  /** ISO date, YYYY-MM-DD; must not be earlier than startDate. */
  endDate: string;
  /** A completed task is never shown as overdue. */
  completed: boolean;
  /** System auto task (e.g. «Возврат проекта в работу») that cannot be edited or resumed. */
  locked: boolean;
  /** Account id of the task owner (the account that created the task). */
  creatorId: string | null;
  /** Account ids of everyone assigned to the task (project members only). */
  assigneeIds: string[];
  /** Legacy single-assignee mirror (= assigneeIds[0] ?? null). */
  assigneeId: string | null;
  createdAt: string;
  children: TaskRecord[];
}

export type TaskInput = Pick<
  TaskRecord,
  'title' | 'description' | 'baseCost' | 'startDate' | 'endDate' | 'completed' | 'assigneeIds'
>;

export interface ProjectRecord {
  id: string;
  name: string;
  categoryId: string;
  description: string;
  startDate: string;
  endDate: string | null;
  importance: number;
  /** Account id of the project owner; only the owner (or admin) can complete it. */
  ownerId: string;
  /** True after the owner pressed «Завершить»; completion date is stored in endDate. */
  completed: boolean;
  /** Optional customer name for the project. */
  customer: string;
  /** Account ids linked to the project; only they can be assigned to its tasks. */
  memberIds: string[];
  createdAt: string;
  /** Server optimistic-lock version; increments on every project/task change. */
  version: number;
  tasks: TaskRecord[];
}

export type ProjectInput = Pick<
  ProjectRecord,
  | 'name'
  | 'categoryId'
  | 'description'
  | 'startDate'
  | 'endDate'
  | 'importance'
  | 'ownerId'
  | 'customer'
  | 'memberIds'
>;

export type WorkStatus = 'active' | 'completed' | 'overdue';

export const STATUS_LABELS: Record<WorkStatus, string> = {
  active: 'В работе',
  completed: 'Завершено',
  overdue: 'Просрочено',
};

/** Local calendar date in YYYY-MM-DD (does not shift across timezones). */
export function toLocalIsoDate(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getProjectStatus(
  project: Pick<ProjectRecord, 'completed' | 'endDate'>,
  todayIso: string = toLocalIsoDate(),
): WorkStatus {
  if (project.completed) return 'completed';
  if (project.endDate && project.endDate < todayIso) return 'overdue';
  return 'active';
}

export function getTaskStatus(
  task: Pick<TaskRecord, 'completed' | 'endDate'>,
  todayIso: string = toLocalIsoDate(),
): WorkStatus {
  if (task.completed) return 'completed';
  if (task.endDate && task.endDate < todayIso) return 'overdue';
  return 'active';
}

/* ── Task tree helpers ─────────────────────────────────────────── */

export function countTasks(tasks: readonly TaskRecord[]): number {
  let total = 0;
  for (const task of tasks) {
    total += 1 + countTasks(task.children);
  }
  return total;
}

/** Sum of base costs of all tasks and nested subtasks. */
export function sumTaskBaseCosts(tasks: readonly TaskRecord[]): number {
  let total = 0;
  for (const task of tasks) {
    total += task.baseCost + sumTaskBaseCosts(task.children);
  }
  return total;
}

/**
 * Calculated sum of a real project:
 * importance × duration in days × sum of base costs of all its tasks.
 */
export function getProjectCalculatedSum(
  project: Pick<ProjectRecord, 'startDate' | 'endDate' | 'importance' | 'tasks'>,
  todayAnchor: number = getTodayAnchor(),
): number {
  const days = getDurationDays(project, todayAnchor);
  return Math.max(0, Math.round(project.importance * days * sumTaskBaseCosts(project.tasks)));
}

/**
 * Relative size weight for real project tiles on the showcase board:
 * the importance coefficient alone (1–10).
 */
export function getProjectShowcaseWeight(project: Pick<ProjectRecord, 'importance'>): number {
  return Math.max(0.1, project.importance);
}

export type ProjectPeriod = 'month' | 'quarter' | 'year' | 'all' | `year:${number}`;
export type ProjectDateSort = 'date-desc' | 'date-asc';

export function getPeriodYear(period: ProjectPeriod): number | null {
  const match = /^year:(\d{4})$/.exec(period);
  return match ? Number(match[1]) : null;
}

export function getPeriodYears(
  projects: readonly Pick<ProjectRecord, 'startDate' | 'endDate'>[],
  currentYear: number = new Date().getFullYear(),
): number[] {
  const years = new Set<number>();
  years.add(currentYear);
  for (let offset = 1; offset <= 4; offset += 1) years.add(currentYear - offset);
  for (const project of projects) {
    const startYear = Number(String(project.startDate || '').slice(0, 4));
    if (Number.isInteger(startYear) && startYear >= 1900 && startYear <= 9999) {
      years.add(startYear);
    }
    const endYear = project.endDate ? Number(String(project.endDate).slice(0, 4)) : null;
    if (endYear !== null && Number.isInteger(endYear) && endYear >= 1900 && endYear <= 9999) {
      years.add(endYear);
    }
  }
  return [...years].sort((a, b) => b - a);
}

/** Earliest date included in the selected period (null means "all time"). */
export function getPeriodStartIso(
  period: ProjectPeriod,
  todayAnchor: number = getTodayAnchor(),
): string | null {
  if (period === 'all') return null;
  const specificYear = getPeriodYear(period);
  if (specificYear !== null) return `${specificYear}-01-01`;
  const daysBack = period === 'month' ? 30 : period === 'quarter' ? 91 : 365;
  const date = new Date(todayAnchor - daysBack * 86_400_000);
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${date.getUTCFullYear()}-${month}-${day}`;
}

/**
 * Ongoing projects (no end date) are always shown; finished projects are shown
 * when they ended within the selected period (or later).
 * For a specific calendar year, projects that overlap that year are shown.
 */
export function filterProjectsByPeriod(
  projects: readonly ProjectRecord[],
  period: ProjectPeriod,
  todayAnchor: number = getTodayAnchor(),
): ProjectRecord[] {
  const specificYear = getPeriodYear(period);
  if (specificYear !== null) {
    const yearStart = `${specificYear}-01-01`;
    const yearEnd = `${specificYear}-12-31`;
    return projects.filter(
      (project) =>
        project.startDate <= yearEnd && (project.endDate === null || project.endDate >= yearStart),
    );
  }
  const startIso = getPeriodStartIso(period, todayAnchor);
  if (!startIso) return [...projects];
  return projects.filter((project) => project.endDate === null || project.endDate >= startIso);
}

export function sortProjectsByDate(
  items: readonly ProjectRecord[],
  sort: ProjectDateSort,
): ProjectRecord[] {
  const direction = sort === 'date-asc' ? 1 : -1;
  return [...items].sort((a, b) => {
    const startDelta = a.startDate.localeCompare(b.startDate);
    if (startDelta !== 0) return startDelta * direction;
    const createdDelta = a.createdAt.localeCompare(b.createdAt);
    if (createdDelta !== 0) return createdDelta * direction;
    return a.name.localeCompare(b.name, 'ru') * direction;
  });
}

export interface ProjectFilters {
  query?: string;
  /** Одиночные фильтры сохранены для совместимости; массивы имеют приоритет. */
  directionId?: string;
  status?: WorkStatus | '';
  assigneeId?: string;
  directionIds?: readonly string[];
  statuses?: readonly WorkStatus[];
  assigneeIds?: readonly string[];
}

function normalizeFilterValues<T extends string>(
  values: readonly T[] | undefined,
  single: T | '' | undefined,
): T[] {
  if (values && values.length > 0) return [...values];
  return single ? [single] : [];
}

export function filterProjects(
  projects: readonly ProjectRecord[],
  filters: ProjectFilters,
  todayIso: string = toLocalIsoDate(),
): ProjectRecord[] {
  const query = (filters.query ?? '').trim().toLowerCase();
  const directionIds = normalizeFilterValues(filters.directionIds, filters.directionId);
  const statuses = normalizeFilterValues(filters.statuses, filters.status);
  const assigneeIds = normalizeFilterValues(filters.assigneeIds, filters.assigneeId);
  const hasTaskAssignee = (tasks: readonly TaskRecord[]): boolean =>
    tasks.some(
      (task) =>
        (task.assigneeIds ?? []).some((assigneeId) => assigneeIds.includes(assigneeId)) ||
        hasTaskAssignee(task.children),
    );
  return projects.filter((project) => {
    if (directionIds.length > 0 && !directionIds.includes(project.categoryId)) return false;
    if (statuses.length > 0 && !statuses.includes(getProjectStatus(project, todayIso))) {
      return false;
    }
    if (assigneeIds.length > 0 && !hasTaskAssignee(project.tasks)) return false;
    if (query) {
      const haystack = [project.name, project.description, project.customer ?? '']
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
}

export interface TaskFilters {
  query?: string;
  status?: WorkStatus | '';
  assigneeId?: string;
  statuses?: readonly WorkStatus[];
  assigneeIds?: readonly string[];
}

export function filterTaskTree(
  tasks: readonly TaskRecord[],
  filters: TaskFilters,
  todayIso: string = toLocalIsoDate(),
): TaskRecord[] {
  const query = (filters.query ?? '').trim().toLowerCase();
  const statuses = normalizeFilterValues(filters.statuses, filters.status);
  const assigneeIds = normalizeFilterValues(filters.assigneeIds, filters.assigneeId);
  const matches = (task: TaskRecord): boolean => {
    if (statuses.length > 0 && !statuses.includes(getTaskStatus(task, todayIso))) return false;
    if (
      assigneeIds.length > 0 &&
      !(task.assigneeIds ?? []).some((assigneeId) => assigneeIds.includes(assigneeId))
    ) {
      return false;
    }
    if (query) {
      const haystack = `${task.title} ${task.description}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  };
  const walk = (list: readonly TaskRecord[]): TaskRecord[] => {
    const result: TaskRecord[] = [];
    for (const task of list) {
      const filteredChildren = walk(task.children);
      if (matches(task)) {
        result.push({ ...task, children: filteredChildren });
      } else if (filteredChildren.length > 0) {
        result.push({ ...task, children: filteredChildren });
      }
    }
    return result;
  };
  return walk(tasks);
}

export function getMaxTaskDepth(tasks: readonly TaskRecord[]): number {
  let maxDepth = 0;
  for (const task of tasks) {
    maxDepth = Math.max(maxDepth, 1 + getMaxTaskDepth(task.children));
  }
  return maxDepth;
}

export function findTask(tasks: readonly TaskRecord[], taskId: string): TaskRecord | null {
  for (const task of tasks) {
    if (task.id === taskId) return task;
    const found = findTask(task.children, taskId);
    if (found) return found;
  }
  return null;
}

function isIsoDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function isoDateToUtc(isoDate: string): number {
  const [year, month, day] = isoDate.split('-').map(Number);
  return Date.UTC(year, month - 1, day);
}

/** Days past the task's end date; completed tasks are never overdue. */
export function getTaskOverdueDays(
  task: Pick<TaskRecord, 'endDate' | 'completed'>,
  todayIso: string = toLocalIsoDate(),
): number {
  if (task.completed || !isIsoDate(task.endDate) || !isIsoDate(todayIso)) return 0;
  const diff = Math.round((isoDateToUtc(todayIso) - isoDateToUtc(task.endDate)) / 86_400_000);
  return Math.max(diff, 0);
}
