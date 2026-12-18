import { useEffect, useMemo, useRef, useState } from 'react';
import { formatDate } from '../data/projects';
import { toLocalIsoDate } from '../lib/projectsStore';
import { CalendarIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon } from './icons';

interface DatePickerProps {
  id: string;
  value: string;
  onChange: (isoDate: string) => void;
  placeholder?: string;
  minDate?: string;
  clearable?: boolean;
  invalid?: boolean;
  describedBy?: string;
  dialogLabel?: string;
}

const MONTHS_NOMINATIVE = [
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

const MONTHS_GENITIVE = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
];

const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

interface CalendarCell {
  iso: string;
  day: number;
  month: number;
  year: number;
  inCurrentMonth: boolean;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function makeIso(year: number, monthIndex: number, day: number): string {
  return `${year}-${pad(monthIndex + 1)}-${pad(day)}`;
}

function parseIso(iso: string): { year: number; monthIndex: number; day: number } | null {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const day = Number(match[3]);
  if (monthIndex < 0 || monthIndex > 11 || day < 1 || day > 31) return null;
  return { year, monthIndex, day };
}

function buildCells(year: number, monthIndex: number): CalendarCell[] {
  const firstDay = new Date(year, monthIndex, 1);
  // Monday-first week: JS Sunday = 0 → shift so Monday = 0.
  const offset = (firstDay.getDay() + 6) % 7;
  const cells: CalendarCell[] = [];

  for (let index = 0; index < 42; index += 1) {
    const date = new Date(year, monthIndex, 1 - offset + index);
    const cellYear = date.getFullYear();
    const cellMonth = date.getMonth();
    const cellDay = date.getDate();
    cells.push({
      iso: makeIso(cellYear, cellMonth, cellDay),
      day: cellDay,
      month: cellMonth,
      year: cellYear,
      inCurrentMonth: cellMonth === monthIndex && cellYear === year,
    });
  }

  return cells;
}

export function DatePicker({
  id,
  value,
  onChange,
  placeholder = 'дд.мм.гггг',
  minDate,
  clearable = false,
  invalid = false,
  describedBy,
  dialogLabel = 'Выбор даты',
}: DatePickerProps) {
  const todayIso = useMemo(() => toLocalIsoDate(), []);
  const todayParts = useMemo(() => parseIso(todayIso), [todayIso]);
  const [open, setOpen] = useState(false);
  const [placement, setPlacement] = useState<'below' | 'above'>('below');
  const [viewMode, setViewMode] = useState<'days' | 'months' | 'years'>('days');

  const initialView = useMemo(() => {
    const parsed = parseIso(value);
    if (parsed) return { year: parsed.year, monthIndex: parsed.monthIndex };
    const today = parseIso(todayIso);
    return { year: today?.year ?? 2026, monthIndex: today?.monthIndex ?? 0 };
  }, [value, todayIso]);

  const [viewYear, setViewYear] = useState(initialView.year);
  const [viewMonth, setViewMonth] = useState(initialView.monthIndex);
  const [yearPageStart, setYearPageStart] = useState(initialView.year - 5);

  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const cells = useMemo(() => buildCells(viewYear, viewMonth), [viewYear, viewMonth]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [open]);

  const openCalendar = () => {
    const parsed = parseIso(value);
    if (parsed) {
      setViewYear(parsed.year);
      setViewMonth(parsed.monthIndex);
      setYearPageStart(parsed.year - 5);
    } else {
      const today = parseIso(todayIso);
      if (today) {
        setViewYear(today.year);
        setViewMonth(today.monthIndex);
        setYearPageStart(today.year - 5);
      }
    }
    setViewMode('days');

    // Open upwards when the trigger sits close to the bottom of the viewport.
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      const spaceBelow = window.innerHeight - rect.bottom;
      const spaceAbove = rect.top;
      setPlacement(spaceBelow < 400 && spaceAbove > spaceBelow ? 'above' : 'below');
    }

    setOpen(true);
  };

  const toggleCalendar = () => {
    if (open) setOpen(false);
    else openCalendar();
  };

  const shiftMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  const shiftYear = (delta: number) => {
    setViewYear((current) => current + delta);
  };

  const openMonthsView = () => {
    setYearPageStart(viewYear - 5);
    setViewMode('months');
  };

  const openYearsView = () => {
    setYearPageStart(viewYear - 5);
    setViewMode('years');
  };

  const isMonthDisabled = (year: number, monthIndex: number) => {
    if (!minDate) return false;
    const lastDay = new Date(year, monthIndex + 1, 0).getDate();
    return makeIso(year, monthIndex, lastDay) < minDate;
  };

  const isYearDisabled = (year: number) => Boolean(minDate && `${year}-12-31` < minDate);

  const selectDate = (iso: string) => {
    if (minDate && iso < minDate) return;
    onChange(iso);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const clearDate = () => {
    onChange('');
    setOpen(false);
    triggerRef.current?.focus();
  };

  const isDayDisabled = (iso: string) => Boolean(minDate && iso < minDate);
  const todayDisabled = isDayDisabled(todayIso);

  return (
    <div className="date-picker" ref={rootRef}>
      <button
        type="button"
        id={id}
        ref={triggerRef}
        className={`form-input date-picker__trigger${open ? ' is-open' : ''}${invalid ? ' is-invalid' : ''}`}
        onClick={toggleCalendar}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-invalid={invalid}
        aria-describedby={describedBy}
      >
        <span className={value ? 'date-picker__value' : 'date-picker__placeholder'}>
          {value ? formatDate(value) : placeholder}
        </span>
        <CalendarIcon className="date-picker__icon" />
      </button>

      {open ? (
        <div
          className={`date-picker__popover${placement === 'above' ? ' date-picker__popover--above' : ''}`}
          role="dialog"
          aria-label={dialogLabel}
        >
          <div className="date-picker__header">
            <button
              type="button"
              className="date-picker__nav"
              onClick={() => {
                if (viewMode === 'days') shiftMonth(-1);
                else if (viewMode === 'months') shiftYear(-1);
                else setYearPageStart((current) => current - 12);
              }}
              aria-label={
                viewMode === 'days'
                  ? 'Предыдущий месяц'
                  : viewMode === 'months'
                    ? 'Предыдущий год'
                    : 'Предыдущие годы'
              }
            >
              <ChevronLeftIcon />
            </button>

            {viewMode === 'days' ? (
              <button
                type="button"
                className="date-picker__title date-picker__title-button"
                data-year={viewYear}
                data-month={viewMonth + 1}
                aria-live="polite"
                aria-label="Выбрать месяц и год"
                title="Выбрать месяц и год"
                onClick={openMonthsView}
              >
                <span>
                  {MONTHS_NOMINATIVE[viewMonth]} {viewYear}
                </span>
                <ChevronDownIcon className="date-picker__title-caret" />
              </button>
            ) : viewMode === 'months' ? (
              <button
                type="button"
                className="date-picker__title date-picker__title-button"
                data-year={viewYear}
                data-month={viewMonth + 1}
                aria-live="polite"
                aria-label="Выбрать год"
                title="Выбрать год"
                onClick={openYearsView}
              >
                <span>{viewYear}</span>
                <ChevronDownIcon className="date-picker__title-caret" />
              </button>
            ) : (
              <div className="date-picker__title" aria-live="polite">
                {yearPageStart} — {yearPageStart + 11}
              </div>
            )}

            <button
              type="button"
              className="date-picker__nav"
              onClick={() => {
                if (viewMode === 'days') shiftMonth(1);
                else if (viewMode === 'months') shiftYear(1);
                else setYearPageStart((current) => current + 12);
              }}
              aria-label={
                viewMode === 'days'
                  ? 'Следующий месяц'
                  : viewMode === 'months'
                    ? 'Следующий год'
                    : 'Следующие годы'
              }
            >
              <ChevronRightIcon />
            </button>
          </div>

          {viewMode === 'days' ? (
            <>
              <div className="date-picker__weekdays" aria-hidden="true">
                {WEEKDAYS.map((weekday) => (
                  <span key={weekday} className="date-picker__weekday">
                    {weekday}
                  </span>
                ))}
              </div>

              <div className="date-picker__grid" role="grid">
                {cells.map((cell) => {
                  const selected = cell.iso === value;
                  const isToday = cell.iso === todayIso;
                  const disabled = isDayDisabled(cell.iso);
                  const classNames = [
                    'date-picker__day',
                    cell.inCurrentMonth ? '' : 'is-outside',
                    selected ? 'is-selected' : '',
                    isToday ? 'is-today' : '',
                  ]
                    .filter(Boolean)
                    .join(' ');

                  return (
                    <button
                      key={cell.iso}
                      type="button"
                      className={classNames}
                      data-date={cell.iso}
                      disabled={disabled}
                      onClick={() => selectDate(cell.iso)}
                      aria-label={`${cell.day} ${MONTHS_GENITIVE[cell.month]} ${cell.year}`}
                      aria-pressed={selected}
                      tabIndex={cell.inCurrentMonth ? 0 : -1}
                    >
                      {cell.day}
                    </button>
                  );
                })}
              </div>
            </>
          ) : viewMode === 'months' ? (
            <div className="date-picker__month-grid" role="group" aria-label="Выбор месяца">
              {MONTHS_NOMINATIVE.map((monthName, monthIndex) => {
                const selected = viewMonth === monthIndex;
                const disabled = isMonthDisabled(viewYear, monthIndex);
                const isToday =
                  todayParts?.year === viewYear &&
                  todayParts.monthIndex === monthIndex &&
                  !selected;
                const classNames = [
                  'date-picker__month',
                  selected ? 'is-selected' : '',
                  isToday ? 'is-today' : '',
                ]
                  .filter(Boolean)
                  .join(' ');
                return (
                  <button
                    key={monthName}
                    type="button"
                    className={classNames}
                    data-month={monthIndex + 1}
                    disabled={disabled}
                    aria-label={`${monthName} ${viewYear}`}
                    aria-pressed={selected}
                    onClick={() => {
                      setViewMonth(monthIndex);
                      setViewMode('days');
                    }}
                  >
                    {monthName}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="date-picker__year-grid" role="group" aria-label="Выбор года">
              {Array.from({ length: 12 }, (_, index) => yearPageStart + index).map((year) => {
                const selected = viewYear === year;
                const disabled = isYearDisabled(year);
                const isToday = todayParts?.year === year && !selected;
                const classNames = [
                  'date-picker__year',
                  selected ? 'is-selected' : '',
                  isToday ? 'is-today' : '',
                ]
                  .filter(Boolean)
                  .join(' ');
                return (
                  <button
                    key={year}
                    type="button"
                    className={classNames}
                    data-year={year}
                    disabled={disabled}
                    aria-label={`${year} год`}
                    aria-pressed={selected}
                    onClick={() => {
                      setViewYear(year);
                      setViewMode('months');
                    }}
                  >
                    {year}
                  </button>
                );
              })}
            </div>
          )}

          <div className="date-picker__footer">
            <button
              type="button"
              className="date-picker__action"
              onClick={() => selectDate(todayIso)}
              disabled={todayDisabled}
            >
              Сегодня
            </button>
            {clearable && value ? (
              <button type="button" className="date-picker__action" onClick={clearDate}>
                Очистить
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
