import { useMemo, useState } from 'react';
import { formatDate } from '../data/projects';
import type { ProjectRecord, TaskRecord } from '../lib/projectsStore';
import { ChevronLeftIcon, ChevronRightIcon } from './icons';

const MONTHS = [
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь',
];
const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

interface CalendarEvent {
  id: string;
  kind: 'project' | 'task';
  date: string;
  title: string;
  projectId: string;
  projectName: string;
}

interface DeadlinesCalendarProps {
  projects: readonly ProjectRecord[];
  todayIso: string;
  onOpenProject: (projectId: string) => void;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function makeIso(year: number, monthIndex: number, day: number): string {
  return `${year}-${pad(monthIndex + 1)}-${pad(day)}`;
}

function parseMonth(iso: string): { year: number; monthIndex: number } {
  const parts = iso.split('-').map(Number);
  if (parts.length === 3 && parts.every(Number.isFinite)) {
    return { year: parts[0], monthIndex: Math.max(0, Math.min(11, parts[1] - 1)) };
  }
  const now = new Date();
  return { year: now.getFullYear(), monthIndex: now.getMonth() };
}

function collectTaskEvents(
  tasks: readonly TaskRecord[],
  project: ProjectRecord,
  events: CalendarEvent[],
) {
  for (const task of tasks) {
    if (!task.completed && task.endDate) {
      events.push({
        id: `task:${task.id}`,
        kind: 'task',
        date: task.endDate,
        title: task.title,
        projectId: project.id,
        projectName: project.name,
      });
    }
    collectTaskEvents(task.children, project, events);
  }
}

export function DeadlinesCalendar({ projects, todayIso, onOpenProject }: DeadlinesCalendarProps) {
  const today = useMemo(() => parseMonth(todayIso), [todayIso]);
  const [viewYear, setViewYear] = useState(today.year);
  const [viewMonth, setViewMonth] = useState(today.monthIndex);
  const [selectedDate, setSelectedDate] = useState(todayIso);

  const events = useMemo(() => {
    const list: CalendarEvent[] = [];
    for (const project of projects) {
      if (!project.completed && project.endDate) {
        list.push({
          id: `project:${project.id}`,
          kind: 'project',
          date: project.endDate,
          title: project.name,
          projectId: project.id,
          projectName: project.name,
        });
      }
      collectTaskEvents(project.tasks, project, list);
    }
    return list;
  }, [projects]);

  const eventsByDate = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const event of events) {
      if (!map.has(event.date)) map.set(event.date, []);
      map.get(event.date)?.push(event);
    }
    for (const list of map.values()) {
      list.sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === 'project' ? -1 : 1;
        return a.title.localeCompare(b.title, 'ru');
      });
    }
    return map;
  }, [events]);

  const cells = useMemo(() => {
    const firstDay = new Date(viewYear, viewMonth, 1);
    const offset = (firstDay.getDay() + 6) % 7;
    return Array.from({ length: 42 }, (_, index) => {
      const date = new Date(viewYear, viewMonth, 1 - offset + index);
      const year = date.getFullYear();
      const monthIndex = date.getMonth();
      const day = date.getDate();
      return {
        iso: makeIso(year, monthIndex, day),
        day,
        inMonth: monthIndex === viewMonth && year === viewYear,
      };
    });
  }, [viewYear, viewMonth]);

  const shiftMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  const goToday = () => {
    setViewYear(today.year);
    setViewMonth(today.monthIndex);
    setSelectedDate(todayIso);
  };

  const selectedEvents = selectedDate ? (eventsByDate.get(selectedDate) ?? []) : [];

  return (
    <section className="deadlines-card" aria-labelledby="deadlines-calendar-title">
      <div className="deadlines-card__head">
        <div>
          <h2 id="deadlines-calendar-title">Календарь сроков</h2>
          <p>Дедлайны активных проектов и незавершённых задач.</p>
        </div>
        <button type="button" className="btn btn--ghost btn--sm" onClick={goToday}>
          Сегодня
        </button>
      </div>

      <div className="deadlines-calendar__header">
        <button
          type="button"
          className="date-picker__nav"
          onClick={() => shiftMonth(-1)}
          aria-label="Предыдущий месяц"
        >
          <ChevronLeftIcon />
        </button>
        <strong className="deadlines-calendar__title">
          {MONTHS[viewMonth]} {viewYear}
        </strong>
        <button
          type="button"
          className="date-picker__nav"
          onClick={() => shiftMonth(1)}
          aria-label="Следующий месяц"
        >
          <ChevronRightIcon />
        </button>
      </div>

      <div className="deadlines-calendar__weekdays" aria-hidden="true">
        {WEEKDAYS.map((weekday) => (
          <span key={weekday}>{weekday}</span>
        ))}
      </div>

      <div className="deadlines-calendar__grid" role="grid" aria-label="Календарь сроков">
        {cells.map((cell) => {
          const dayEvents = eventsByDate.get(cell.iso) ?? [];
          const selected = cell.iso === selectedDate;
          const isToday = cell.iso === todayIso;
          const className = [
            'deadlines-calendar__day',
            cell.inMonth ? '' : 'is-outside',
            selected ? 'is-selected' : '',
            isToday ? 'is-today' : '',
            dayEvents.length > 0 ? 'has-events' : '',
          ]
            .filter(Boolean)
            .join(' ');
          const [year, month, day] = cell.iso.split('-');
          return (
            <button
              key={cell.iso}
              type="button"
              className={className}
              data-date={cell.iso}
              onClick={() => setSelectedDate(cell.iso)}
              aria-label={`${Number(day)}.${month}.${year}, сроков: ${dayEvents.length}`}
              aria-pressed={selected}
            >
              <span className="deadlines-calendar__day-number">{cell.day}</span>
              {dayEvents.length > 0 ? (
                <span className="deadlines-calendar__dots" aria-hidden="true">
                  {dayEvents.slice(0, 3).map((event) => (
                    <span
                      key={event.id}
                      className={`deadlines-calendar__dot deadlines-calendar__dot--${event.kind}`}
                    />
                  ))}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      <div className="deadlines-calendar__selected">
        <h3 className="deadlines-calendar__selected-title">
          {selectedDate ? formatDate(selectedDate) : 'Выберите день'}
          {selectedEvents.length > 0 ? ` · сроков: ${selectedEvents.length}` : ''}
        </h3>
        {selectedEvents.length > 0 ? (
          <ul className="deadline-events">
            {selectedEvents.map((event) => (
              <li key={event.id}>
                <button
                  type="button"
                  className={`deadline-event deadline-event--${event.kind}`}
                  onClick={() => onOpenProject(event.projectId)}
                >
                  <span className="deadline-event__kind">
                    {event.kind === 'project' ? 'Проект' : 'Задача'}
                  </span>
                  <span className="deadline-event__title">{event.title}</span>
                  {event.kind === 'task' ? (
                    <span className="deadline-event__project">{event.projectName}</span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="deadlines-calendar__empty">На этот день сроков нет.</p>
        )}
      </div>
    </section>
  );
}
