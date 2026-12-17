import { useMemo, type CSSProperties } from 'react';
import {
  formatDurationLabel,
  formatInteger,
  getDurationDays,
  getPeriodLabel,
  type Category,
} from '../data/projects';
import type { AccountOption } from '../lib/auth';
import { directionToCategory, type DirectionRecord } from '../lib/directionsStore';
import {
  countTasks,
  getProjectCalculatedSum,
  getProjectShowcaseWeight,
  getProjectStatus,
  STATUS_LABELS,
  sumTaskBaseCosts,
  toLocalIsoDate,
  type ProjectDateSort,
  type ProjectRecord,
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
  rows: number;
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

function sortProjectsByDate(items: ProjectRecord[], sort: ProjectDateSort): ProjectRecord[] {
  const direction = sort === 'date-asc' ? 1 : -1;
  return [...items].sort((a, b) => {
    const startDelta = a.startDate.localeCompare(b.startDate);
    if (startDelta !== 0) return startDelta * direction;
    const createdDelta = a.createdAt.localeCompare(b.createdAt);
    if (createdDelta !== 0) return createdDelta * direction;
    return a.name.localeCompare(b.name, 'ru') * direction;
  });
}

/**
 * Lays out one direction block row by row in display order (date-sorted).
 * Tile size depends only on the importance coefficient: inside a pair the
 * more important project gets the wider block (5…7 of 12 columns), and rows
 * with projects of importance ≥ 6 are twice as tall as compact rows.
 */
function layoutGroupTiles(items: ProjectRecord[]): PositionedTile[] {
  const tiles: PositionedTile[] = [];
  let rowStart = 1;

  for (let index = 0; index < items.length; index += 2) {
    const first = items[index];
    const second = items[index + 1];
    const firstImportance = getProjectShowcaseWeight(first);

    if (!second) {
      const rows = firstImportance >= 6 ? 2 : 1;
      tiles.push({ project: first, cols: 12, rows, columnStart: 1, rowStart });
      rowStart += rows;
      continue;
    }

    const secondImportance = getProjectShowcaseWeight(second);
    const total = firstImportance + secondImportance;
    const firstCols = clamp(Math.round((12 * firstImportance) / total), 5, 7);
    const secondCols = 12 - firstCols;
    const rows = Math.max(firstImportance, secondImportance) >= 6 ? 2 : 1;

    tiles.push({ project: first, cols: firstCols, rows, columnStart: 1, rowStart });
    tiles.push({
      project: second,
      cols: secondCols,
      rows,
      columnStart: 1 + firstCols,
      rowStart,
    });
    rowStart += rows;
  }

  return tiles;
}

/** Grouped project blocks: the "live" version of the demo mosaic. */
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

  return (
    <div className="showcase-groups">
      {grouped.map(({ category, tiles }) => {
        const groupStyle = {
          '--group-h': category.hue.toFixed(1),
          '--group-s': `${category.saturation.toFixed(1)}%`,
          '--group-l': `${category.lightness.toFixed(1)}%`,
        } as CSSProperties;
        const count = tiles.length;

        return (
          <section
            key={category.id}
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
              {tiles.map(({ project, cols, rows, columnStart, rowStart }) => (
                <ShowcaseTile
                  key={project.id}
                  project={project}
                  category={category}
                  cols={cols}
                  rows={rows}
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
  rows: number;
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
  rows,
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
    gridRow: `${rowStart} / span ${rows}`,
  } as CSSProperties;

  return (
    <button
      type="button"
      className={`showcase-tile${cols <= 5 ? ' showcase-tile--narrow' : ''}${rows >= 2 ? ' showcase-tile--tall' : ''}`}
      data-ink={category.ink}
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
