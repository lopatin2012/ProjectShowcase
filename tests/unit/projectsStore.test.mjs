import assert from 'node:assert/strict';
import test from 'node:test';
import { DIRECTION_COLORS } from '../../src/lib/directionsStore.ts';
import {
  countTasks,
  filterProjects,
  filterProjectsByPeriod,
  filterTaskTree,
  getPeriodYears,
  getProjectCalculatedSum,
  getProjectStatus,
  getProjectShowcaseWeight,
  getTaskOverdueDays,
  getTaskStatus,
  sortProjectsByDate,
  sumTaskBaseCosts,
} from '../../src/lib/projectsStore.ts';

function makeTask(overrides = {}) {
  return {
    id: 'task-1',
    title: 'Задача',
    description: '',
    baseCost: 2,
    startDate: '2026-01-01',
    endDate: '2026-01-10',
    completed: false,
    creatorId: 'admin',
    assigneeIds: ['ivan'],
    assigneeId: 'ivan',
    createdAt: '2026-01-01T00:00:00.000Z',
    children: [],
    ...overrides,
  };
}

function makeProject(overrides = {}) {
  return {
    id: 'project-1',
    name: 'Проект',
    categoryId: 'direction-1',
    description: 'Описание',
    startDate: '2026-01-01',
    endDate: null,
    importance: 5,
    ownerId: 'admin',
    completed: false,
    customer: '',
    memberIds: ['admin'],
    createdAt: '2026-01-01T00:00:00.000Z',
    version: 1,
    tasks: [],
    ...overrides,
  };
}

test('project/task statuses, overdue days and sums', () => {
  const today = '2026-02-01';
  assert.equal(getProjectStatus({ completed: true, endDate: '2026-01-01' }, today), 'completed');
  assert.equal(getProjectStatus({ completed: false, endDate: '2026-01-31' }, today), 'overdue');
  assert.equal(getProjectStatus({ completed: false, endDate: '2026-02-02' }, today), 'active');
  assert.equal(getProjectStatus({ completed: false, endDate: null }, today), 'active');
  assert.equal(getTaskStatus({ completed: true, endDate: '2026-01-01' }, today), 'completed');
  assert.equal(getTaskStatus({ completed: false, endDate: '2026-01-30' }, today), 'overdue');
  assert.equal(getTaskOverdueDays(makeTask({ endDate: '2026-01-30' }), today), 2);
  assert.equal(getTaskOverdueDays(makeTask({ endDate: '2026-01-30', completed: true }), today), 0);

  const tasks = [
    makeTask({
      id: 'a',
      baseCost: 3,
      children: [makeTask({ id: 'b', baseCost: 4 })],
    }),
    makeTask({ id: 'c', baseCost: 2 }),
  ];
  assert.equal(countTasks(tasks), 3);
  assert.equal(sumTaskBaseCosts(tasks), 9);
  const project = makeProject({
    startDate: '2026-01-01',
    endDate: '2026-01-11',
    importance: 2,
    tasks,
  });
  assert.equal(getProjectCalculatedSum(project, Date.UTC(2026, 1, 1)), 180);
  assert.equal(getProjectShowcaseWeight({ importance: 7 }), 7);
  assert.deepEqual(
    filterProjectsByPeriod(
      [
        makeProject({ id: 'old', endDate: '2025-01-01' }),
        makeProject({ id: 'fresh', endDate: '2026-01-20' }),
        makeProject({ id: 'ongoing', endDate: null }),
      ],
      'month',
      Date.UTC(2026, 1, 1),
    ).map((project) => project.id),
    ['fresh', 'ongoing'],
  );

  const historical = [
    makeProject({ id: '2024', startDate: '2024-03-01', endDate: '2024-12-31' }),
    makeProject({ id: 'span', startDate: '2024-06-01', endDate: '2025-03-01' }),
    makeProject({ id: 'current', startDate: '2026-01-15', endDate: null }),
    makeProject({ id: 'future', startDate: '2027-01-01', endDate: null }),
  ];
  assert.deepEqual(
    filterProjectsByPeriod(historical, 'year:2024', Date.UTC(2026, 1, 1)).map((p) => p.id),
    ['2024', 'span'],
  );
  assert.deepEqual(
    filterProjectsByPeriod(historical, 'year:2025', Date.UTC(2026, 1, 1)).map((p) => p.id),
    ['span'],
  );
  assert.deepEqual(
    filterProjectsByPeriod(historical, 'year:2026', Date.UTC(2026, 1, 1)).map((p) => p.id),
    ['current'],
  );
  const years = getPeriodYears(historical, 2026);
  assert.ok(years.includes(2027));
  assert.ok(years.includes(2026));
  assert.ok(years.includes(2025));
  assert.ok(years.includes(2024));
  assert.deepEqual(
    years,
    [...years].sort((a, b) => b - a),
  );
});

test('project filters by query, direction, status and task assignee', () => {
  const today = '2026-02-01';
  const projects = [
    makeProject({
      id: 'p1',
      name: 'Альфа',
      categoryId: 'dir-a',
      customer: 'Отдел продаж',
      tasks: [
        makeTask({
          id: 't1',
          children: [makeTask({ id: 't2', assigneeIds: ['petr'] })],
        }),
      ],
    }),
    makeProject({
      id: 'p2',
      name: 'Бета',
      categoryId: 'dir-b',
      completed: true,
      tasks: [makeTask({ id: 't3', assigneeIds: ['ivan'] })],
    }),
    makeProject({
      id: 'p3',
      name: 'Гамма',
      categoryId: 'dir-a',
      endDate: '2026-01-10',
      description: 'Просроченный проект',
      tasks: [],
    }),
  ];
  assert.deepEqual(
    filterProjects(projects, { query: 'продаж' }, today).map((p) => p.id),
    ['p1'],
  );
  assert.deepEqual(
    filterProjects(projects, { directionId: 'dir-a' }, today).map((p) => p.id),
    ['p1', 'p3'],
  );
  assert.deepEqual(
    filterProjects(projects, { status: 'completed' }, today).map((p) => p.id),
    ['p2'],
  );
  assert.deepEqual(
    filterProjects(projects, { status: 'overdue' }, today).map((p) => p.id),
    ['p3'],
  );
  assert.deepEqual(
    filterProjects(projects, { assigneeId: 'petr' }, today).map((p) => p.id),
    ['p1'],
  );
  assert.deepEqual(
    filterProjects(projects, { assigneeId: 'ivan' }, today).map((p) => p.id),
    ['p1', 'p2'],
  );
});

test('multi-select filters use OR within a dimension and AND across dimensions', () => {
  const today = '2026-02-01';
  const projects = [
    makeProject({
      id: 'p1',
      categoryId: 'dir-a',
      tasks: [makeTask({ id: 't1', assigneeIds: ['petr'] })],
    }),
    makeProject({
      id: 'p2',
      categoryId: 'dir-b',
      completed: true,
      tasks: [makeTask({ id: 't2', assigneeIds: ['ivan'] })],
    }),
    makeProject({
      id: 'p3',
      categoryId: 'dir-a',
      endDate: '2026-01-15',
      tasks: [
        makeTask({
          id: 't3',
          assigneeIds: ['petr'],
          children: [makeTask({ id: 't4', assigneeIds: ['ivan'] })],
        }),
      ],
    }),
    makeProject({ id: 'p4', categoryId: 'dir-c', tasks: [] }),
  ];
  assert.deepEqual(
    filterProjects(projects, { directionIds: ['dir-a', 'dir-b'] }, today).map((p) => p.id),
    ['p1', 'p2', 'p3'],
  );
  assert.deepEqual(
    filterProjects(projects, { statuses: ['completed', 'overdue'] }, today).map((p) => p.id),
    ['p2', 'p3'],
  );
  assert.deepEqual(
    filterProjects(projects, { assigneeIds: ['ivan', 'petr'] }, today).map((p) => p.id),
    ['p1', 'p2', 'p3'],
  );
  assert.deepEqual(
    filterProjects(
      projects,
      { directionIds: ['dir-a'], statuses: ['active', 'overdue'], assigneeIds: ['petr'] },
      today,
    ).map((p) => p.id),
    ['p1', 'p3'],
  );
  assert.deepEqual(
    filterProjects(projects, { directionIds: ['dir-a'], statuses: ['completed'] }, today),
    [],
  );

  const tasks = [
    makeTask({
      id: 'parent',
      assigneeIds: ['ivan'],
      children: [
        makeTask({ id: 'done-petr', completed: true, assigneeIds: ['petr'] }),
        makeTask({ id: 'active-petr', endDate: '2026-02-10', assigneeIds: ['petr'] }),
      ],
    }),
    makeTask({ id: 'overdue-ivan', endDate: '2026-01-20', assigneeIds: ['ivan'] }),
  ];
  const filtered = filterTaskTree(
    tasks,
    { statuses: ['completed', 'overdue'], assigneeIds: ['ivan', 'petr'] },
    today,
  );
  assert.deepEqual(
    filtered.map((task) => task.id),
    ['parent', 'overdue-ivan'],
  );
  assert.deepEqual(
    filtered[0].children.map((task) => task.id),
    ['done-petr'],
  );
});

test('project date sorting and direction palette', () => {
  const items = [
    makeProject({ id: 'old', name: 'Старый', startDate: '2025-01-01' }),
    makeProject({ id: 'new', name: 'Новый', startDate: '2026-01-01' }),
  ];
  assert.deepEqual(
    sortProjectsByDate(items, 'date-desc').map((p) => p.id),
    ['new', 'old'],
  );
  assert.deepEqual(
    sortProjectsByDate(items, 'date-asc').map((p) => p.id),
    ['old', 'new'],
  );
  assert.ok(DIRECTION_COLORS.length >= 16);
  assert.equal(new Set(DIRECTION_COLORS.map((color) => color.id)).size, DIRECTION_COLORS.length);
  assert.ok(DIRECTION_COLORS.some((color) => color.id === 'violet'));
  assert.ok(DIRECTION_COLORS.some((color) => color.id === 'gold'));
});

test('task tree filter keeps ancestor context and filters children', () => {
  const today = '2026-02-01';
  const tasks = [
    makeTask({
      id: 'parent',
      title: 'Родительская задача',
      assigneeIds: ['ivan'],
      children: [
        makeTask({
          id: 'child-done',
          title: 'Сделано',
          completed: true,
          assigneeIds: ['ivan'],
        }),
        makeTask({
          id: 'child-petr',
          title: 'Для Петра',
          assigneeIds: ['petr'],
        }),
      ],
    }),
    makeTask({ id: 'other', title: 'Другая', assigneeIds: ['petr'] }),
  ];
  const byAssignee = filterTaskTree(tasks, { assigneeId: 'ivan' }, today);
  assert.equal(byAssignee.length, 1);
  assert.equal(byAssignee[0].id, 'parent');
  assert.deepEqual(
    byAssignee[0].children.map((task) => task.id),
    ['child-done'],
  );
  const completed = filterTaskTree(tasks, { status: 'completed' }, today);
  assert.equal(completed.length, 1);
  assert.equal(completed[0].id, 'parent');
  assert.deepEqual(
    completed[0].children.map((task) => task.id),
    ['child-done'],
  );
  const query = filterTaskTree(tasks, { query: 'другая' }, today);
  assert.deepEqual(
    query.map((task) => task.id),
    ['other'],
  );
});
