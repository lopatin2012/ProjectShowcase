import { type CSSProperties, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  type Category,
  formatDurationLabel,
  formatInteger,
  getDurationDays,
  getPeriodLabel,
} from '../data/projects';
import type { AccountOption } from '../lib/auth';
import { type DirectionRecord, directionToCategory } from '../lib/directionsStore';
import {
  countTasks,
  getProjectCalculatedSum,
  getProjectShowcaseWeight,
  getProjectStatus,
  type ProjectDateSort,
  type ProjectRecord,
  sortProjectsByDate,
  STATUS_LABELS,
  sumTaskBaseCosts,
  toLocalIsoDate,
} from '../lib/projectsStore';
import { AvatarStack } from './UserAvatar';

interface ProjectShowcaseProps {
  projects: ProjectRecord[];
  directions: DirectionRecord[];
  accounts: AccountOption[];
  sort: ProjectDateSort;
  todayAnchor: number;
  onOpenProject: (projectId: string) => void;
}

interface PositionedTile {
  project: ProjectRecord;
  cols: number;
  columnStart: number;
  rowStart: number;
}

/** Проекты, оставшиеся без существующего направления, не теряются на витрине. */
const UNASSIGNED_CATEGORY: Category = {
  id: 'unassigned',
  name: 'Без направления',
  hue: 220,
  saturation: 30,
  lightness: 34,
  ink: 'light',
};

function hashString(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Same subtle shade variation as the old mosaic tiles. */
function tileTone(category: Category, projectId: string) {
  const hash = hashString(projectId);
  const hueShift = ((hash % 7) - 3) * 1.5;
  const saturationShift = (((hash >>> 3) % 5) - 2) * 1.7;
  const lightnessShift = (((hash >>> 6) % 7) - 3) * 0.7;

  return {
    hue: category.hue + hueShift,
    saturation: clamp(category.saturation + saturationShift, 30, 94),
    lightness: clamp(category.lightness + lightnessShift, 24, 59),
  };
}

/**
 * Lays out one direction block row by row in display order (date-sorted).
 * Each row stays compact (one grid track tall) so blocks with important
 * projects do not get oversized empty tiles. Tile width depends only on the
 * importance coefficient: inside a pair the more important project gets the
 * wider block (5…7 of 12 columns), a lone tile spans the full width.
 */
function layoutGroupTiles(items: ProjectRecord[]): PositionedTile[] {
  const tiles: PositionedTile[] = [];
  let rowStart = 1;

  for (let index = 0; index < items.length; index += 2) {
    const first = items[index];
    const second = items[index + 1];
    const firstImportance = getProjectShowcaseWeight(first);

    if (!second) {
      tiles.push({ project: first, cols: 12, columnStart: 1, rowStart });
      rowStart += 1;
      continue;
    }

    const secondImportance = getProjectShowcaseWeight(second);
    const total = firstImportance + secondImportance;
    const firstCols = clamp(Math.round((12 * firstImportance) / total), 5, 7);
    const secondCols = 12 - firstCols;

    tiles.push({ project: first, cols: firstCols, columnStart: 1, rowStart });
    tiles.push({
      project: second,
      cols: secondCols,
      columnStart: 1 + firstCols,
      rowStart,
    });
    rowStart += 1;
  }

  return tiles;
}

const MIN_GROUP_COLUMN_WIDTH = 520;
const GROUP_GAP = 16;
const MOBILE_BREAKPOINT = 720;

interface GroupPlacement {
  column: number;
  rowStart: number;
  rowSpan: number;
}

function getGroupColumnCount(width: number): number {
  if (width <= MOBILE_BREAKPOINT) return 1;
  return Math.max(1, Math.floor((width + GROUP_GAP) / (MIN_GROUP_COLUMN_WIDTH + GROUP_GAP)));
}

function samePlacements(
  current: Record<string, GroupPlacement>,
  next: Record<string, GroupPlacement>,
): boolean {
  const keys = Object.keys(next);
  if (Object.keys(current).length !== keys.length) return false;
  return keys.every((key) => {
    const a = current[key];
    const b = next[key];
    return (
      Boolean(a) && a.column === b.column && a.rowStart === b.rowStart && a.rowSpan === b.rowSpan
    );
  });
}

/** Grouped project blocks packed into dynamic masonry columns. */
export function ProjectShowcase({
  projects,
  directions,
  accounts,
  sort,
  todayAnchor,
  onOpenProject,
}: ProjectShowcaseProps) {
  const grouped = useMemo(() => {
    const knownDirectionIds = new Set(directions.map((direction) => direction.id));
    const groups: Array<{ category: Category; tiles: PositionedTile[] }> = [];

    const addGroup = (category: Category, items: ProjectRecord[]) => {
      if (items.length === 0) return;
      groups.push({
        category,
        tiles: layoutGroupTiles(sortProjectsByDate(items, sort)),
      });
    };

    for (const direction of directions) {
      addGroup(
        directionToCategory(direction),
        projects.filter((project) => project.categoryId === direction.id),
      );
    }

    addGroup(
      UNASSIGNED_CATEGORY,
      projects.filter((project) => !knownDirectionIds.has(project.categoryId)),
    );

    return groups;
  }, [projects, directions, sort]);

  const containerRef = useRef<HTMLDivElement>(null);
  const groupElementsRef = useRef(new Map<string, HTMLElement>());
  const [columnCount, setColumnCount] = useState(1);
  const [placements, setPlacements] = useState<Record<string, GroupPlacement>>({});

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const updateColumns = () => {
      setColumnCount(getGroupColumnCount(container.clientWidth));
    };
    updateColumns();
    const observer = new ResizeObserver(updateColumns);
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const measure = () => {
      const columnHeights = new Array<number>(columnCount).fill(0);
      const next: Record<string, GroupPlacement> = {};
      for (const { category } of grouped) {
        const element = groupElementsRef.current.get(category.id);
        // offsetHeight ignores the entry transform/scale animation and gives stable layout size.
        const height = Math.max(1, element?.offsetHeight ?? 168);
        let targetColumn = 0;
        for (let column = 1; column < columnCount; column += 1) {
          if (columnHeights[column] < columnHeights[targetColumn]) targetColumn = column;
        }
        next[category.id] = {
          column: targetColumn + 1,
          rowStart: Math.round(columnHeights[targetColumn]) + 1,
          rowSpan: height,
        };
        columnHeights[targetColumn] += height + GROUP_GAP;
      }
      setPlacements((current) => (samePlacements(current, next) ? current : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    for (const element of groupElementsRef.current.values()) {
      observer.observe(element);
    }
    return () => observer.disconnect();
  }, [grouped, columnCount]);

  return (
    <div
      ref={containerRef}
      className="showcase-groups"
      style={{ '--showcase-columns': columnCount } as CSSProperties}
    >
      {grouped.map(({ category, tiles }) => {
        const placement = placements[category.id];
        const groupStyle = {
          '--group-h': category.hue.toFixed(1),
          '--group-s': `${category.saturation.toFixed(1)}%`,
          '--group-l': `${category.lightness.toFixed(1)}%`,
          gridColumn: placement ? `${placement.column}` : undefined,
          gridRow: placement ? `${placement.rowStart} / span ${placement.rowSpan}` : undefined,
        } as CSSProperties;
        const count = tiles.length;

        return (
          <section
            key={category.id}
            ref={(element) => {
              if (element) groupElementsRef.current.set(category.id, element);
              else groupElementsRef.current.delete(category.id);
            }}
            className="showcase-group"
            style={groupStyle}
            aria-labelledby={`showcase-group-${category.id}`}
          >
            <header className="showcase-group__header">
              <span className="showcase-group__dot" aria-hidden="true" />
              <h2 className="showcase-group__title" id={`showcase-group-${category.id}`}>
                {category.name}
              </h2>
              <span className="showcase-group__count">
                {count} {count === 1 ? 'проект' : count < 5 ? 'проекта' : 'проектов'}
              </span>
            </header>

            <div className="showcase-group__tiles">
              {tiles.map(({ project, cols, columnStart, rowStart }) => (
                <ShowcaseTile
                  key={project.id}
                  project={project}
                  category={category}
                  cols={cols}
                  columnStart={columnStart}
                  rowStart={rowStart}
                  accounts={accounts}
                  todayAnchor={todayAnchor}
                  onOpen={() => onOpenProject(project.id)}
                />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

interface ShowcaseTileProps {
  project: ProjectRecord;
  category: Category;
  cols: number;
  columnStart: number;
  rowStart: number;
  accounts: AccountOption[];
  todayAnchor: number;
  onOpen: () => void;
}

function ShowcaseTile({
  project,
  category,
  cols,
  columnStart,
  rowStart,
  accounts,
  todayAnchor,
  onOpen,
}: ShowcaseTileProps) {
  const members = project.memberIds
    .map((memberId) => accounts.find((account) => account.id === memberId))
    .filter((account): account is AccountOption => Boolean(account));
  const tone = tileTone(category, project.id);
  const period = getPeriodLabel(project);
  const duration = formatDurationLabel(getDurationDays(project, todayAnchor));
  const calculatedSum = formatInteger(getProjectCalculatedSum(project, todayAnchor));
  const importance = project.importance.toLocaleString('ru-RU', { maximumFractionDigits: 1 });
  const tasksCount = countTasks(project.tasks);
  const baseCostPool = sumTaskBaseCosts(project.tasks);
  const status = getProjectStatus(project, toLocalIsoDate());

  const style = {
    '--tile-h': tone.hue.toFixed(1),
    '--tile-s': `${tone.saturation.toFixed(1)}%`,
    '--tile-l': `${tone.lightness.toFixed(1)}%`,
    '--tile-l-hi': `${Math.min(tone.lightness + 4.5, 62).toFixed(1)}%`,
    '--tile-l-lo': `${Math.max(tone.lightness - 4.5, 20).toFixed(1)}%`,
    gridColumn: `${columnStart} / span ${cols}`,
    gridRow: `${rowStart} / span 1`,
  } as CSSProperties;

  return (
    <button
      type="button"
      className={`showcase-tile${cols <= 5 ? ' showcase-tile--narrow' : ''}`}
      data-ink={category.ink}
      data-status={status}
      style={style}
      onClick={onOpen}
      aria-label={`Открыть проект «${project.name}»`}
    >
      <span className="showcase-tile__face">
        <span className="showcase-tile__spot" aria-hidden="true" />
        <span className="showcase-tile__inner">
          <span className="showcase-tile__top">
            <span className="showcase-tile__name">{project.name}</span>
            <span className="showcase-tile__side">
              <span className="showcase-tile__sum">
                <span className="showcase-tile__sum-sign" aria-hidden="true">
                  ∑
                </span>
                {calculatedSum}
              </span>
              <span
                className={`showcase-tile__status showcase-tile__status--${status}`}
                data-status={status}
              >
                {STATUS_LABELS[status]}
              </span>
            </span>
          </span>

          {project.description ? (
            <span className="showcase-tile__desc">{project.description}</span>
          ) : null}

          <span className="showcase-tile__metrics">
            <span className="showcase-tile__metric">Важность {importance}</span>
            <span className="showcase-tile__metric showcase-tile__metric--orange">
              База задач {baseCostPool}
            </span>
            <span className="showcase-tile__metric">Задач {tasksCount}</span>
          </span>

          <span className="showcase-tile__meta">
            <span className="showcase-tile__meta-info">
              <span>{period}</span>
              {members.length > 0 ? (
                <AvatarStack
                  accounts={members}
                  max={3}
                  size="xs"
                  label="Участники проекта"
                  className="showcase-tile__people"
                />
              ) : null}
            </span>
            <strong>{duration}</strong>
          </span>
        </span>
      </span>
    </button>
  );
}
