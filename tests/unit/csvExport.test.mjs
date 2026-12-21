import assert from 'node:assert/strict';
import test from 'node:test';
import { buildProjectsCsv, csvEscape } from '../../src/lib/csvExport.ts';

test('CSV export includes project and task rows with Excel-friendly escaping', () => {
  const projects = [
    {
      id: 'p1',
      name: 'Проект "Альфа"; тест',
      categoryId: 'dir-1',
      description: '',
      startDate: '2026-01-01',
      endDate: '2026-01-11',
      importance: 2,
      ownerId: 'u1',
      completed: false,
      customer: 'Заказчик',
      memberIds: ['u1', 'u2'],
      createdAt: '2026-01-01T00:00:00.000Z',
      version: 1,
      tasks: [
        {
          id: 't1',
          title: 'Задача',
          description: '',
          baseCost: 3,
          startDate: '2026-01-01',
          endDate: '2026-01-05',
          completed: false,
          creatorId: 'u1',
          assigneeIds: ['u2'],
          assigneeId: 'u2',
          createdAt: '2026-01-01T00:00:00.000Z',
          children: [],
        },
      ],
    },
  ];
  const directions = [
    { id: 'dir-1', name: 'Направление', colorId: 'blue', createdAt: '', version: 1 },
  ];
  const accounts = [
    {
      id: 'u1',
      login: 'ivan',
      role: 'developer',
      lastName: 'Иванов',
      firstName: 'Иван',
      middleName: '',
      email: '',
      avatar: null,
    },
    {
      id: 'u2',
      login: 'petr',
      role: 'engineer',
      lastName: 'Петров',
      firstName: 'Пётр',
      middleName: '',
      email: '',
      avatar: null,
    },
  ];
  const csv = buildProjectsCsv(projects, directions, accounts, Date.UTC(2026, 0, 1), '2026-01-01');
  assert.ok(csv.startsWith('\ufeff'));
  assert.match(csv, /Направление;Проект;Статус проекта/);
  assert.match(csv, /"Проект ""Альфа""; тест"/);
  assert.match(csv, /Задача;В работе/);
  assert.match(csv, /Петров Пётр/);
  assert.equal(csvEscape('a;b'), '"a;b"');
  assert.equal(csvEscape('quote"here'), '"quote""here"');
});
