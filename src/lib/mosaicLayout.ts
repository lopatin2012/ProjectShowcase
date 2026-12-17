import type { Category, Project, TileInk } from '../data/projects';
import { insetRect, type Rect } from './geometry';

export interface GroupVisual {
  id: string;
  name: string;
  rect: Rect;
  headerHeight: number;
  hue: number;
  saturation: number;
  lightness: number;
}

export interface TileVisual {
  id: string;
  categoryId: string;
  rect: Rect;
  hue: number;
  saturation: number;
  lightness: number;
  ink: TileInk;
}

export interface MosaicLayout {
  width: number;
  height: number;
  groups: GroupVisual[];
  tiles: TileVisual[];
}

export interface MosaicLayoutParams {
  width: number;
  height: number;
  categories: readonly Category[];
  projects: readonly Project[];
  weights: Readonly<Record<string, number>>;
  compact?: boolean;
}

export interface MosaicMetrics {
  outerPadding: number;
  groupGap: number;
  tileGap: number;
  contentPadding: number;
  headerHeight: number;
}

type InnerPatternId = 'cols-2-3' | 'cols-3-2' | 'rows-1-2-2' | 'stack';

interface PatternSpec {
  orientation: 'rows' | 'cols';
  /** Indexes into projects sorted by base importance; one array per row/column. */
  lines: number[][];
}

interface WeightedProject {
  project: Project;
  weight: number;
}

interface CategoryBlock {
  category: Category;
  projects: WeightedProject[];
  weight: number;
}

interface ArrangedBlock {
  block: CategoryBlock;
  groupRect: Rect;
  contentRect: Rect;
}

/**
 * Each direction has its own fixed slice topology. Every split has at most two
 * or three tiles per line, while widths are kept near equal (see balancedShares)
 * so the unified "period + days" footer always has room for a single line.
 */
const PATTERNS: Readonly<Record<InnerPatternId, PatternSpec>> = {
  'cols-2-3': {
    orientation: 'cols',
    lines: [
      [0, 1],
      [2, 3, 4],
    ],
  },
  'cols-3-2': {
    orientation: 'cols',
    lines: [
      [2, 3, 4],
      [0, 1],
    ],
  },
  'rows-1-2-2': {
    orientation: 'rows',
    lines: [[0], [1, 2], [3, 4]],
  },
  stack: {
    orientation: 'rows',
    lines: [[0], [1], [2]],
  },
};

const CATEGORY_PATTERNS: Readonly<Record<string, InnerPatternId>> = {
  digital: 'cols-2-3',
  people: 'rows-1-2-2',
  clients: 'cols-3-2',
  innovation: 'rows-1-2-2',
  efficiency: 'cols-2-3',
  infrastructure: 'cols-3-2',
};

/**
 * Width share bounds: ±6% around an equal split keeps every tile wide enough
 * for the single-line footer. Height shares may vary wider (±30%), so tile
 * area still clearly follows the combined project weight.
 */
const MIN_WIDTH_SHARE_FACTOR = 0.94;
const MAX_WIDTH_SHARE_FACTOR = 1.06;
const MIN_HEIGHT_SHARE_FACTOR = 0.7;
const MAX_HEIGHT_SHARE_FACTOR = 1.3;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

export function getMosaicMetrics(height: number, compact = false): MosaicMetrics {
  return {
    outerPadding: compact ? 4 : 8,
    groupGap: compact ? 5 : 8,
    tileGap: compact ? 3 : 5,
    contentPadding: compact ? 3 : 5,
    headerHeight: Math.round(
      clamp(height * (compact ? 0.03 : 0.032), compact ? 19 : 21, compact ? 24 : 28),
    ),
  };
}

function hashString(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** Deterministic, subtle shade variation inside a category. */
function tileTone(category: Category, projectId: string) {
  const hash = hashString(projectId);
  const hueShift = ((hash % 7) - 3) * 1.5;
  const saturationShift = (((hash >>> 3) % 5) - 2) * 1.7;
  const lightnessShift = (((hash >>> 6) % 7) - 3) * 0.7;

  return {
    hue: category.hue + hueShift,
    saturation: clamp(category.saturation + saturationShift, 30, 94),
    lightness: clamp(category.lightness + lightnessShift, 24, 59),
    ink: category.ink,
  };
}

function chooseColumnCount(
  categoryCount: number,
  width: number,
  height: number,
  compact: boolean,
): number {
  if (categoryCount <= 1) return 1;
  if (categoryCount === 2) return width >= height * 1.1 ? 2 : 1;

  if (compact) {
    // Compact screens: phones stack directions vertically, wider screens use 3 columns.
    return width >= 760 ? 3 : 1;
  }

  return width >= 860 ? 3 : 2;
}

/** Splits items into sequential chunks, distributing the remainder over the first chunks. */
function chunk<T>(items: readonly T[], columnCount: number): T[][] {
  const columns: T[][] = [];
  const perColumn = Math.ceil(items.length / columnCount);

  for (let start = 0; start < items.length; start += perColumn) {
    columns.push(items.slice(start, start + perColumn));
  }

  return columns;
}

/** Turns weights into shares that sum to 1, staying inside the given bounds. */
function balancedShares(weights: readonly number[], minShare: number, maxShare: number): number[] {
  const count = weights.length;
  if (count === 0) return [];

  const total = sum(weights);
  const raw = total > 0 ? weights.map((weight) => weight / total) : weights.map(() => 1 / count);
  const clamped = raw.map((share) => clamp(share, minShare, maxShare));
  const clampedTotal = sum(clamped);

  return clampedTotal > 0
    ? clamped.map((share) => share / clampedTotal)
    : weights.map(() => 1 / count);
}

function splitWidthShares(weights: readonly number[]): number[] {
  const count = weights.length;
  if (count === 0) return [];
  if (count === 1) return [1];

  return balancedShares(
    weights,
    MIN_WIDTH_SHARE_FACTOR / count,
    MAX_WIDTH_SHARE_FACTOR / count,
  );
}

function splitHeightShares(weights: readonly number[]): number[] {
  const count = weights.length;
  if (count === 0) return [];
  if (count === 1) return [1];

  return balancedShares(
    weights,
    MIN_HEIGHT_SHARE_FACTOR / count,
    MAX_HEIGHT_SHARE_FACTOR / count,
  );
}

function getPatternSpec(categoryId: string, count: number, compact: boolean): PatternSpec {
  // Compact screens use full-width stacked tiles: maximum room for the footer.
  if (compact) {
    return {
      orientation: 'rows',
      lines: Array.from({ length: count }, (_, index) => [index]),
    };
  }

  if (count === 5) return PATTERNS[CATEGORY_PATTERNS[categoryId] ?? 'cols-2-3'];
  if (count === 1) return { orientation: 'rows', lines: [[0]] };
  if (count === 2) return { orientation: 'cols', lines: [[0], [1]] };
  if (count === 3) return PATTERNS.stack;
  return {
    orientation: 'rows',
    lines: Array.from({ length: count }, (_, index) => [index]),
  };
}

function buildPatternLines(
  items: readonly WeightedProject[],
  pattern: PatternSpec,
): WeightedProject[][] {
  const lines: WeightedProject[][] = [];

  for (const indexes of pattern.lines) {
    const line: WeightedProject[] = [];
    for (const index of indexes) {
      const item = items[index];
      if (item) line.push(item);
    }
    if (line.length > 0) lines.push(line);
  }

  if (lines.length === 0 && items.length > 0) {
    return [items.slice()];
  }

  return lines;
}

/** Rows weighted by the combined project weight; widths stay near equal. */
function layoutRows(rect: Rect, lines: readonly WeightedProject[][]): Map<string, Rect> {
  const result = new Map<string, Rect>();
  const lineWeights = lines.map((line) => sum(line.map((item) => item.weight)));
  const rowShares = splitHeightShares(lineWeights);
  let y = rect.y;

  lines.forEach((line, lineIndex) => {
    const isLastLine = lineIndex === lines.length - 1;
    const height = isLastLine ? rect.y + rect.h - y : rect.h * rowShares[lineIndex];

    const shares = splitWidthShares(line.map((item) => item.weight));
    let x = rect.x;

    line.forEach((item, itemIndex) => {
      const isLastItem = itemIndex === line.length - 1;
      const width = isLastItem ? rect.x + rect.w - x : rect.w * shares[itemIndex];

      result.set(item.project.id, {
        x,
        y,
        w: Math.max(0, width),
        h: Math.max(0, height),
      });
      x += width;
    });

    y += height;
  });

  return result;
}

/** Columns weighted by the combined project weight; widths stay near equal. */
function layoutColumns(rect: Rect, lines: readonly WeightedProject[][]): Map<string, Rect> {
  const result = new Map<string, Rect>();
  const columnWeights = lines.map((column) => sum(column.map((item) => item.weight)));
  const widthShares = splitWidthShares(columnWeights);
  let x = rect.x;

  lines.forEach((column, columnIndex) => {
    const isLastColumn = columnIndex === lines.length - 1;
    const width = isLastColumn ? rect.x + rect.w - x : rect.w * widthShares[columnIndex];

    const heightShares = splitHeightShares(column.map((item) => item.weight));
    let y = rect.y;

    column.forEach((item, itemIndex) => {
      const isLastItem = itemIndex === column.length - 1;
      const height = isLastItem ? rect.y + rect.h - y : rect.h * heightShares[itemIndex];

      result.set(item.project.id, {
        x,
        y,
        w: Math.max(0, width),
        h: Math.max(0, height),
      });
      y += height;
    });

    x += width;
  });

  return result;
}

function layoutWithinCategory(
  rect: Rect,
  items: readonly WeightedProject[],
  pattern: PatternSpec,
): Map<string, Rect> {
  if (items.length === 1) return new Map([[items[0].project.id, { ...rect }]]);

  const lines = buildPatternLines(items, pattern);
  return pattern.orientation === 'rows' ? layoutRows(rect, lines) : layoutColumns(rect, lines);
}

function buildBlocks(
  categories: readonly Category[],
  projects: readonly Project[],
  weights: Readonly<Record<string, number>>,
): CategoryBlock[] {
  const blocks: CategoryBlock[] = [];

  for (const category of categories) {
    const categoryProjects = projects
      .filter((project) => project.categoryId === category.id)
      .map((project) => {
        const value = weights[project.id];
        return {
          project,
          weight: Number.isFinite(value) && value > 0 ? value : 1,
        };
      })
      .sort(
        (a, b) =>
          b.project.importance - a.project.importance ||
          a.project.id.localeCompare(b.project.id),
      );

    if (categoryProjects.length === 0) continue;

    blocks.push({
      category,
      projects: categoryProjects,
      weight: sum(categoryProjects.map((item) => item.weight)),
    });
  }

  return blocks;
}

/** Splits bounds into direction columns and then into panels proportional to weights. */
function arrangeBlocks(
  bounds: Rect,
  blocks: readonly CategoryBlock[],
  columnCount: number,
  metrics: MosaicMetrics,
): ArrangedBlock[] {
  const arranged: ArrangedBlock[] = [];
  const columns = chunk(blocks, columnCount).filter((column) => column.length > 0);
  if (columns.length === 0) return arranged;

  const columnWeights = columns.map((column) => sum(column.map((block) => block.weight)));
  const columnShares = splitWidthShares(columnWeights);
  const groupGapInset = metrics.groupGap / 2;
  let columnX = bounds.x;

  columns.forEach((column, columnIndex) => {
    const isLastColumn = columnIndex === columns.length - 1;
    const columnWidth = isLastColumn
      ? bounds.x + bounds.w - columnX
      : bounds.w * columnShares[columnIndex];

    const panelShares = splitHeightShares(column.map((block) => block.weight));
    let groupY = bounds.y;

    column.forEach((block, blockIndex) => {
      const isLastBlock = blockIndex === column.length - 1;
      const blockHeight = isLastBlock ? bounds.y + bounds.h - groupY : bounds.h * panelShares[blockIndex];

      const groupRect = insetRect(
        { x: columnX, y: groupY, w: columnWidth, h: blockHeight },
        groupGapInset,
      );

      const contentRect: Rect = {
        x: groupRect.x + metrics.contentPadding,
        y: groupRect.y + metrics.headerHeight + 1,
        w: Math.max(0, groupRect.w - metrics.contentPadding * 2),
        h: Math.max(0, groupRect.h - metrics.headerHeight - 1 - metrics.contentPadding),
      };

      arranged.push({ block, groupRect, contentRect });
      groupY += blockHeight;
    });

    columnX += columnWidth;
  });

  return arranged;
}

/**
 * Continuous proportional mosaic.
 *
 * Direction columns, panels and tiles follow the combined project weights
 * (reward × importance × duration factor). Widths of split lines stay within
 * ±6% of an equal split so every tile keeps room for the single-line footer
 * and sum badge; heights and panel shares stay within ±30% of an equal split
 * so sizes clearly follow the weights without becoming unreadable slivers.
 * All boundaries are continuous functions of the weights: no overlaps or gaps
 * on any animation frame.
 */
export function computeMosaicLayout({
  width,
  height,
  categories,
  projects,
  weights,
  compact = false,
}: MosaicLayoutParams): MosaicLayout {
  const metrics = getMosaicMetrics(height, compact);
  const bounds: Rect = {
    x: metrics.outerPadding,
    y: metrics.outerPadding,
    w: Math.max(0, width - metrics.outerPadding * 2),
    h: Math.max(0, height - metrics.outerPadding * 2),
  };

  const groups: GroupVisual[] = [];
  const tiles: TileVisual[] = [];

  if (bounds.w <= 0 || bounds.h <= 0) {
    return { width, height, groups, tiles };
  }

  const blocks = buildBlocks(categories, projects, weights);
  if (blocks.length === 0) {
    return { width, height, groups, tiles };
  }

  const columnCount = Math.min(
    blocks.length,
    chooseColumnCount(blocks.length, bounds.w, bounds.h, compact),
  );
  const arrangement = arrangeBlocks(bounds, blocks, columnCount, metrics);
  const tileGapInset = metrics.tileGap / 2;

  for (const { block, groupRect, contentRect } of arrangement) {
    groups.push({
      id: block.category.id,
      name: block.category.name,
      rect: groupRect,
      headerHeight: metrics.headerHeight,
      hue: block.category.hue,
      saturation: block.category.saturation,
      lightness: block.category.lightness,
    });

    const pattern = getPatternSpec(block.category.id, block.projects.length, compact);
    const innerRects = layoutWithinCategory(contentRect, block.projects, pattern);

    for (const item of block.projects) {
      const innerRect = innerRects.get(item.project.id);
      if (!innerRect) continue;

      tiles.push({
        id: item.project.id,
        categoryId: block.category.id,
        rect: insetRect(innerRect, tileGapInset),
        ...tileTone(block.category, item.project.id),
      });
    }
  }

  return { width, height, groups, tiles };
}
