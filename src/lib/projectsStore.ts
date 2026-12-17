import { getDurationDays, getTodayAnchor } from '../data/projects';

export interface TaskRecord {
  id: string;
  title: string;
  description: string;
  /** Base task cost ("базовая стоимость"), 1–10; a multiplier of the project's sum and weight. */
  baseCost: number;
  /** ISO date, YYYY-MM-DD. */
  startDate: string;
  /** ISO date, YYYY-MM-DD; must not be earlier than startDate. */
  endDate: string;
  /** A completed task is never shown as overdue. */
  completed: boolean;
  /** Account id of the task owner (the account that created the task). */
  creatorId: string | null;
  /** Account ids of everyone assigned to the task (project members only). */
  assigneeIds: string[];
  /**
   * Legacy single-assignee mirror (= assigneeIds[0] ?? null). Kept so old
   * localStorage data, backups and external scripts stay readable.
   */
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
  'name' | 'categoryId' | 'description' | 'startDate' | 'endDate' | 'importance' | 'ownerId' | 'customer' | 'memberIds'
>;

export type WorkStatus = 'active' | 'completed' | 'overdue';

export const STATUS_LABELS: Record<WorkStatus, string> = {
  active: 'В работе',
  completed: 'Завершено',
  overdue: 'Просрочено',
};

/** Project status: completed if confirmed by owner, overdue after its end date, otherwise active. */
export function getProjectStatus(
  project: Pick<ProjectRecord, 'completed' | 'endDate'>,
  todayIso: string = toLocalIsoDate(),
): WorkStatus {
  if (project.completed) return 'completed';
  if (project.endDate && project.endDate < todayIso) return 'overdue';
  return 'active';
}

/** Task status: completed if confirmed, overdue after endDate, otherwise active. */
export function getTaskStatus(
  task: Pick<TaskRecord, 'completed' | 'endDate'>,
  todayIso: string = toLocalIsoDate(),
): WorkStatus {
  if (task.completed) return 'completed';
  if (task.endDate && task.endDate < todayIso) return 'overdue';
  return 'active';
}

const PROJECTS_KEY = 'project-showcase:projects:v1';
const MAX_TASK_DEPTH = 40;

export function createId(prefix: 'project' | 'task' | 'direction'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Local calendar date in YYYY-MM-DD (does not shift across timezones). */
export function toLocalIsoDate(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function isIsoDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function isoDateToUtc(isoDate: string): number {
  const [year, month, day] = isoDate.split('-').map(Number);
  return Date.UTC(year, month - 1, day);
}

function localIsoFromTimestamp(value: unknown): string {
  if (typeof value === 'string') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return toLocalIsoDate(parsed);
  }
  return toLocalIsoDate();
}

function sanitizeTask(raw: unknown, depth = 0): TaskRecord | null {
  if (!raw || typeof raw !== 'object' || depth > MAX_TASK_DEPTH) return null;

  const candidate = raw as Partial<TaskRecord>;
  const title = typeof candidate.title === 'string' ? candidate.title.trim() : '';
  if (!title) return null;

  const rawChildren = Array.isArray(candidate.children) ? candidate.children : [];
  const children: TaskRecord[] = [];
  for (const child of rawChildren) {
    const sanitized = sanitizeTask(child, depth + 1);
    if (sanitized) children.push(sanitized);
  }

  const createdAt =
    typeof candidate.createdAt === 'string' ? candidate.createdAt : new Date().toISOString();
  const todayIso = toLocalIsoDate();
  const startDate = isIsoDate(candidate.startDate)
    ? candidate.startDate
    : localIsoFromTimestamp(createdAt);

  let endDate: string;
  if (isIsoDate(candidate.endDate)) {
    endDate = candidate.endDate < startDate ? startDate : candidate.endDate;
  } else {
    // Legacy tasks had no dates: cover the period from creation through today.
    endDate = todayIso >= startDate ? todayIso : startDate;
  }

  const rawAssigneeIds = Array.isArray(candidate.assigneeIds)
    ? candidate.assigneeIds
    : typeof candidate.assigneeId === 'string' && candidate.assigneeId.trim().length > 0
      ? [candidate.assigneeId]
      : [];
  const assigneeIds = [
    ...new Set(
      rawAssigneeIds.filter(
        (id): id is string => typeof id === 'string' && id.trim().length > 0,
      ),
    ),
  ];

  return {
    id:
      typeof candidate.id === 'string' && candidate.id.length > 0
        ? candidate.id
        : createId('task'),
    title,
    description:
      typeof candidate.description === 'string' ? candidate.description.trim() : '',
    // Older saved tasks have no baseCost yet; default to 5.
    baseCost: Math.round(clampNumber(candidate.baseCost, 5, 1, 10)),
    startDate,
    endDate,
    completed: typeof candidate.completed === 'boolean' ? candidate.completed : false,
    creatorId:
      typeof candidate.creatorId === 'string' && candidate.creatorId.trim().length > 0
        ? candidate.creatorId
        : null,
    assigneeIds,
    assigneeId: assigneeIds[0] ?? null,
    createdAt,
    children,
  };
}

function sanitizeProject(raw: unknown): ProjectRecord | null {
  if (!raw || typeof raw !== 'object') return null;

  const candidate = raw as Partial<ProjectRecord>;
  const name = typeof candidate.name === 'string' ? candidate.name.trim() : '';
  if (!name) return null;

  const startDate = isIsoDate(candidate.startDate) ? candidate.startDate : toLocalIsoDate();
  const endDate = isIsoDate(candidate.endDate) ? candidate.endDate : null;

  const rawTasks = Array.isArray(candidate.tasks) ? candidate.tasks : [];
  const tasks: TaskRecord[] = [];
  for (const task of rawTasks) {
    const sanitized = sanitizeTask(task);
    if (sanitized) tasks.push(sanitized);
  }

  const memberIds = Array.isArray(candidate.memberIds)
    ? [
        ...new Set(
          candidate.memberIds.filter(
            (id): id is string => typeof id === 'string' && id.trim().length > 0,
          ),
        ),
      ]
    : [];
  const ownerId =
    typeof candidate.ownerId === 'string' && candidate.ownerId.trim().length > 0
      ? candidate.ownerId
      : (memberIds[0] ?? 'admin');

  return {
    id:
      typeof candidate.id === 'string' && candidate.id.length > 0
        ? candidate.id
        : createId('project'),
    name,
    categoryId: typeof candidate.categoryId === 'string' ? candidate.categoryId : '',
    description:
      typeof candidate.description === 'string' ? candidate.description.trim() : '',
    startDate,
    endDate,
    importance: Math.round(clampNumber(candidate.importance, 5, 1, 10) * 10) / 10,
    ownerId,
    completed: typeof candidate.completed === 'boolean' ? candidate.completed : false,
    customer:
      typeof candidate.customer === 'string' ? candidate.customer.trim().slice(0, 160) : '',
    memberIds,
    createdAt:
      typeof candidate.createdAt === 'string' ? candidate.createdAt : new Date().toISOString(),
    version:
      typeof candidate.version === 'number' && Number.isFinite(candidate.version)
        ? Math.max(1, Math.round(candidate.version))
        : 1,
    tasks,
  };
}

export function loadProjects(): ProjectRecord[] {
  try {
    const raw = window.localStorage.getItem(PROJECTS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    const projects: ProjectRecord[] = [];
    for (const item of parsed) {
      const sanitized = sanitizeProject(item);
      if (sanitized) projects.push(sanitized);
    }
    return projects;
  } catch {
    return [];
  }
}

export function saveProjects(projects: readonly ProjectRecord[]): void {
  try {
    window.localStorage.setItem(PROJECTS_KEY, JSON.stringify(projects));
  } catch {
    // Storage may be unavailable; the current session keeps working in memory.
  }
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
 * the importance coefficient alone (1–10). Task base costs and duration
 * no longer affect the tile size.
 */
export function getProjectShowcaseWeight(
  project: Pick<ProjectRecord, 'importance'>,
): number {
  return Math.max(0.1, project.importance);
}

export type ProjectPeriod = 'month' | 'quarter' | 'year' | 'all';
export type ProjectDateSort = 'date-desc' | 'date-asc';

/** Earliest date included in the selected period (null means "all time"). */
export function getPeriodStartIso(
  period: ProjectPeriod,
  todayAnchor: number = getTodayAnchor(),
): string | null {
  if (period === 'all') return null;
  const daysBack = period === 'month' ? 30 : period === 'quarter' ? 91 : 365;
  const date = new Date(todayAnchor - daysBack * 86_400_000);
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${date.getUTCFullYear()}-${month}-${day}`;
}

/**
 * Ongoing projects (no end date) are always shown; finished projects are shown
 * when they ended within the selected period (or later).
 */
export function filterProjectsByPeriod(
  projects: readonly ProjectRecord[],
  period: ProjectPeriod,
  todayAnchor: number = getTodayAnchor(),
): ProjectRecord[] {
  const startIso = getPeriodStartIso(period, todayAnchor);
  if (!startIso) return [...projects];
  return projects.filter(
    (project) => project.endDate === null || project.endDate >= startIso,
  );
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

interface TreeMutation {
  tasks: TaskRecord[];
  changed: boolean;
}

function insertTaskIntoTree(
  tasks: readonly TaskRecord[],
  parentTaskId: string | null,
  newTask: TaskRecord,
): TreeMutation {
  if (parentTaskId === null) {
    return { tasks: [...tasks, newTask], changed: true };
  }

  let changed = false;
  const nextTasks = tasks.map((task) => {
    if (task.id === parentTaskId) {
      changed = true;
      return { ...task, children: [...task.children, newTask] };
    }

    const nested = insertTaskIntoTree(task.children, parentTaskId, newTask);
    if (nested.changed) {
      changed = true;
      return { ...task, children: nested.tasks };
    }

    return task;
  });

  return { tasks: changed ? nextTasks : (tasks as TaskRecord[]), changed };
}

/** Adds a task to the project root (parentTaskId = null) or inside any nested task. */
export function insertTask(
  tasks: readonly TaskRecord[],
  parentTaskId: string | null,
  newTask: TaskRecord,
): TaskRecord[] {
  const result = insertTaskIntoTree(tasks, parentTaskId, newTask);
  return result.changed ? result.tasks : [...tasks];
}

function updateTaskInTree(
  tasks: readonly TaskRecord[],
  taskId: string,
  updater: (task: TaskRecord) => TaskRecord,
): TreeMutation {
  let changed = false;

  const nextTasks = tasks.map((task) => {
    if (task.id === taskId) {
      changed = true;
      return updater(task);
    }

    const nested = updateTaskInTree(task.children, taskId, updater);
    if (nested.changed) {
      changed = true;
      return { ...task, children: nested.tasks };
    }

    return task;
  });

  return { tasks: changed ? nextTasks : (tasks as TaskRecord[]), changed };
}

export function updateTask(
  tasks: readonly TaskRecord[],
  taskId: string,
  patch: TaskInput,
): TaskRecord[] {
  const result = updateTaskInTree(tasks, taskId, (task) => ({
    ...task,
    ...patch,
    assigneeIds: [...patch.assigneeIds],
    assigneeId: patch.assigneeIds[0] ?? null,
  }));
  return result.changed ? result.tasks : [...tasks];
}

export function setTaskCompleted(
  tasks: readonly TaskRecord[],
  taskId: string,
  completed: boolean,
): TaskRecord[] {
  const result = updateTaskInTree(tasks, taskId, (task) => ({ ...task, completed }));
  return result.changed ? result.tasks : [...tasks];
}

/** Days past the task's end date; completed tasks are never overdue. */
export function getTaskOverdueDays(
  task: Pick<TaskRecord, 'endDate' | 'completed'>,
  todayIso: string = toLocalIsoDate(),
): number {
  if (task.completed || !isIsoDate(task.endDate) || !isIsoDate(todayIso)) return 0;
  const diff = Math.round((isoDateToUtc(todayIso) - isoDateToUtc(task.endDate)) / 86_400_000);
  return diff > 0 ? diff : 0;
}

function removeTaskFromTree(tasks: readonly TaskRecord[], taskId: string): TreeMutation {
  const filtered = tasks.filter((task) => task.id !== taskId);
  let changed = filtered.length !== tasks.length;

  const nextTasks = filtered.map((task) => {
    const nested = removeTaskFromTree(task.children, taskId);
    if (nested.changed) {
      changed = true;
      return { ...task, children: nested.tasks };
    }
    return task;
  });

  return { tasks: changed ? nextTasks : (tasks as TaskRecord[]), changed };
}

/** Removes a task together with all of its nested subtasks. */
export function removeTask(tasks: readonly TaskRecord[], taskId: string): TaskRecord[] {
  const result = removeTaskFromTree(tasks, taskId);
  return result.changed ? result.tasks : [...tasks];
}

function clearAssigneesInTree(
  tasks: readonly TaskRecord[],
  userIds: ReadonlySet<string>,
): TreeMutation {
  let changed = false;

  const nextTasks = tasks.map((task) => {
    const currentIds =
      task.assigneeIds ?? (task.assigneeId ? [task.assigneeId] : []);
    const nextIds = currentIds.filter((id) => !userIds.has(id));
    const ownChanged = nextIds.length !== currentIds.length;
    const nested = clearAssigneesInTree(task.children, userIds);
    if (nested.changed) changed = true;
    if (!ownChanged && !nested.changed) return task;
    changed = true;
    return {
      ...task,
      assigneeIds: ownChanged ? nextIds : currentIds,
      assigneeId: ownChanged ? (nextIds[0] ?? null) : task.assigneeId,
      children: nested.changed ? nested.tasks : task.children,
    };
  });

  return { tasks: changed ? nextTasks : (tasks as TaskRecord[]), changed };
}

/** Unassigns tasks (including nested ones) assigned to any of the given accounts. */
export function clearTaskAssignees(
  tasks: readonly TaskRecord[],
  userIds: Iterable<string>,
): TaskRecord[] {
  const set = new Set(userIds);
  if (set.size === 0) return [...tasks];
  const result = clearAssigneesInTree(tasks, set);
  return result.changed ? result.tasks : [...tasks];
}

/**
 * Removes an account from project teams and clears its task assignments.
 * Used when the administrator deletes a user.
 */
export function removeUserFromProjects(
  projects: readonly ProjectRecord[],
  userId: string,
): ProjectRecord[] {
  return projects.map((project) => {
    const wasMember = project.memberIds.includes(userId);
    const nextMemberIds = wasMember
      ? project.memberIds.filter((memberId) => memberId !== userId)
      : project.memberIds;
    const ownerChanged = project.ownerId === userId;
    const tasks = clearTaskAssignees(project.tasks, [userId]);
    if (!wasMember && !ownerChanged && tasks.every((task, index) => task === project.tasks[index])) {
      return project;
    }
    return {
      ...project,
      ownerId: ownerChanged ? (nextMemberIds[0] ?? 'admin') : project.ownerId,
      memberIds: nextMemberIds,
      tasks,
    };
  });
}
