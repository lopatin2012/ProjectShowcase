import { formatDate, getDurationDays } from '../data/projects.ts';
import type { AccountOption } from './auth';
import type { DirectionRecord } from './directionsStore';
import {
  countTasks,
  getProjectCalculatedSum,
  getProjectStatus,
  getTaskStatus,
  type ProjectRecord,
  STATUS_LABELS,
  sumTaskBaseCosts,
  type TaskRecord,
} from './projectsStore.ts';

function getAccountDisplayName(account: AccountOption): string {
  const fullName = [account.lastName, account.firstName, account.middleName]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(' ');
  return fullName || account.login;
}

export function csvEscape(value: string | number): string {
  const text = String(value ?? '');
  if (/[";\r\n]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
  return text;
}

export function buildProjectsCsv(
  projects: readonly ProjectRecord[],
  directions: readonly DirectionRecord[],
  accounts: readonly AccountOption[],
  todayAnchor: number,
  todayIso: string,
): string {
  const directionName = (id: string) =>
    directions.find((direction) => direction.id === id)?.name ?? 'Без направления';
  const accountName = (id: string | null) => {
    if (!id) return '';
    const account = accounts.find((item) => item.id === id);
    return account ? getAccountDisplayName(account) : id;
  };
  const header = [
    'Направление',
    'Проект',
    'Статус проекта',
    'Автор проекта',
    'Заказчик',
    'Начало проекта',
    'Окончание проекта',
    'Длительность, дней',
    'Важность',
    'Расчётная сумма',
    'Задач в проекте',
    'База задач',
    'Задача',
    'Статус задачи',
    'Начало задачи',
    'Окончание задачи',
    'Базовая стоимость',
    'Исполнители задачи',
    'Создатель задачи',
  ];
  const rows: string[][] = [];
  const walkTasks = (
    tasks: readonly TaskRecord[],
    project: ProjectRecord,
    direction: string,
    statusLabel: string,
    taskPrefix = '',
  ) => {
    for (const task of tasks) {
      const assignees = (task.assigneeIds ?? [])
        .map((id) => accountName(id))
        .filter(Boolean)
        .join(', ');
      rows.push([
        direction,
        project.name,
        statusLabel,
        accountName(project.ownerId),
        project.customer || '',
        formatDate(project.startDate),
        project.endDate ? formatDate(project.endDate) : 'по н.в.',
        String(getDurationDays(project, todayAnchor)),
        String(project.importance),
        String(getProjectCalculatedSum(project, todayAnchor)),
        String(countTasks(project.tasks)),
        String(sumTaskBaseCosts(project.tasks)),
        `${taskPrefix}${task.title}`,
        STATUS_LABELS[getTaskStatus(task, todayIso)],
        formatDate(task.startDate),
        formatDate(task.endDate),
        String(task.baseCost),
        assignees,
        accountName(task.creatorId),
      ]);
      walkTasks(task.children, project, direction, statusLabel, `${taskPrefix}${task.title} / `);
    }
  };
  for (const project of projects) {
    const direction = directionName(project.categoryId);
    const statusLabel = STATUS_LABELS[getProjectStatus(project, todayIso)];
    if (project.tasks.length === 0) {
      rows.push([
        direction,
        project.name,
        statusLabel,
        accountName(project.ownerId),
        project.customer || '',
        formatDate(project.startDate),
        project.endDate ? formatDate(project.endDate) : 'по н.в.',
        String(getDurationDays(project, todayAnchor)),
        String(project.importance),
        String(getProjectCalculatedSum(project, todayAnchor)),
        '0',
        '0',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
      ]);
    } else {
      walkTasks(project.tasks, project, direction, statusLabel);
    }
  }
  const lines = [header, ...rows].map((row) => row.map(csvEscape).join(';'));
  return `\ufeff${lines.join('\r\n')}\r\n`;
}
