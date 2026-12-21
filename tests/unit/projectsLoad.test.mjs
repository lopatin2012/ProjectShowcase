import assert from 'node:assert/strict';
import test from 'node:test';
import {
  countTasks,
  filterProjects,
  filterTaskTree,
  getProjectCalculatedSum,
  getProjectStatus,
  sumTaskBaseCosts,
} from '../../src/lib/projectsStore.ts';

function makeTask(index, overrides = {}) {
  return {
    id: `task-${index}`,
    title: `Задача ${index}`,
    description: '',
    baseCost: 2,
    startDate: '2026-01-01',
    endDate: '2026-02-01',
    completed: false,
    creatorId: 'admin',
    assigneeIds: ['user-1'],
    assigneeId: 'user-1',
    createdAt: '2026-01-01T00:00:00.000Z',
    children: [],
    ...overrides,
  };
}

function makeProject(index) {
  return {
    id: `project-${index}`,
    name: `Проект ${index}`,
    categoryId: `dir-${index % 4}`,
    description: `Описание проекта ${index}`,
    startDate: '2026-01-01',
    endDate: index % 3 === 0 ? '2026-01-15' : null,
    importance: (index % 10) + 1,
    ownerId: 'admin',
    completed: index % 5 === 0,
    customer: index % 2 === 0 ? `Заказчик ${index}` : '',
    memberIds: ['admin', 'user-1', 'user-2'],
    createdAt: '2026-01-01T00:00:00.000Z',
    version: 1,
    tasks: [
      makeTask(index * 10 + 1),
      makeTask(index * 10 + 2, {
        completed: true,
        assigneeIds: ['user-2'],
      }),
      makeTask(index * 10 + 3, {
        assigneeIds: ['user-3'],
        children: [makeTask(index * 10 + 4)],
      }),
    ],
  };
}

test('load: filtering, sorting and sums stay fast on 600 projects', () => {
  const projects = Array.from({ length: 600 }, (_, index) => makeProject(index));
  const startedAt = performance.now();
  const filtered = filterProjects(
    projects,
    {
      directionIds: ['dir-0', 'dir-1'],
      statuses: ['active', 'overdue'],
      assigneeIds: ['user-1', 'user-3'],
      query: 'Проект',
    },
    '2026-02-01',
  );
  const total = filtered.reduce(
    (sum, project) => sum + getProjectCalculatedSum(project, Date.UTC(2026, 1, 1)),
    0,
  );
  const elapsedMs = performance.now() - startedAt;
  assert.ok(filtered.length > 0);
  assert.ok(filtered.every((project) => ['dir-0', 'dir-1'].includes(project.categoryId)));
  assert.ok(filtered.every((project) => getProjectStatus(project, '2026-02-01') !== 'completed'));
  assert.ok(total >= 0);
  assert.ok(elapsedMs < 3000, `filtering 600 projects took ${elapsedMs.toFixed(1)} ms`);
});

test('load: deep task tree is counted, filtered and summed without stack issues', () => {
  let node = makeTask(0, { id: 'leaf', children: [] });
  for (let depth = 1; depth <= 25; depth += 1) {
    node = makeTask(depth, {
      id: `depth-${depth}`,
      children: [node],
      assigneeIds: depth % 2 === 0 ? ['user-1'] : ['user-2'],
    });
  }
  assert.equal(countTasks([node]), 26);
  assert.equal(sumTaskBaseCosts([node]), 52);
  const filtered = filterTaskTree([node], { assigneeIds: ['user-1'] }, '2026-02-01');
  assert.ok(filtered.length >= 1);
  assert.ok(JSON.stringify(filtered).includes('leaf'));
  const startedAt = performance.now();
  for (let index = 0; index < 200; index += 1) {
    countTasks([node]);
    filterTaskTree([node], { statuses: ['active'], assigneeIds: ['user-1'] }, '2026-02-01');
  }
  const elapsedMs = performance.now() - startedAt;
  assert.ok(elapsedMs < 1500, `deep tree operations took ${elapsedMs.toFixed(1)} ms`);
});
