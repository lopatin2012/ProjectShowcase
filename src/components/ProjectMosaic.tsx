import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import {
  CATEGORIES,
  COMPACT_CATEGORY_IDS,
  COMPACT_PHONE_PROJECT_IDS,
  COMPACT_PROJECT_IDS,
  PROJECTS,
  formatDurationLabel,
  formatInteger,
  getCalculatedSum,
  getDurationDays,
  getPeriodLabel,
  getProjectWeight,
  getTodayAnchor,
  type Category,
  type Project,
} from '../data/projects';
import { computeMosaicLayout, type MosaicLayout } from '../lib/mosaicLayout';

const COMPACT_QUERY = '(max-width: 1279px), (max-height: 699px)';
const PHONE_LAYOUT_QUERY = '(max-width: 759px)';
const GROUP_IDS: readonly string[] = COMPACT_CATEGORY_IDS;
const COMPACT_IDS: readonly string[] = COMPACT_PROJECT_IDS;
const PHONE_IDS: readonly string[] = COMPACT_PHONE_PROJECT_IDS;

/** Mosaic morphing is intentionally capped at 30 fps (15 fps on overloaded machines). */
const TARGET_FRAME_MS = 1000 / 30;
const SLOW_FRAME_MS = 1000 / 15;
const SLOW_FRAME_DELTA_MS = 38;

/** Weak laptops, remote desktops and data-saver sessions get a static mosaic. */
function isLowPowerDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { saveData?: boolean };
  };
  if (nav.connection?.saveData) return true;
  const cores = nav.hardwareConcurrency ?? 8;
  const memory = nav.deviceMemory ?? 8;
  return cores <= 4 || memory <= 4;
}

interface WeightTween {
  from: Record<string, number>;
  to: Record<string, number>;
  start: number;
  duration: number;
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState<boolean>(() =>
    typeof window === 'undefined' ? false : window.matchMedia(query).matches,
  );

  useEffect(() => {
    const mediaQuery = window.matchMedia(query);
    const handleChange = () => setMatches(mediaQuery.matches);

    handleChange();
    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, [query]);

  return matches;
}

function getViewport(): { width: number; height: number } {
  if (typeof window === 'undefined') return { width: 1440, height: 900 };
  return { width: window.innerWidth, height: window.innerHeight };
}

/** Base tile weight combines the project's importance coefficient and its duration. */
function createBaseWeights(
  projects: readonly Project[],
  todayAnchor: number,
): Record<string, number> {
  return Object.fromEntries(
    projects.map((project) => [project.id, getProjectWeight(project, todayAnchor)]),
  );
}

/**
 * Effective weight makes a bounded random walk around its base value (which
 * already includes duration and importance): every cycle some projects gain
 * weight while others lose it, so the mosaic keeps changing smoothly.
 */
function createNextWeights(
  current: Readonly<Record<string, number>>,
  projects: readonly Project[],
  baseWeights: Readonly<Record<string, number>>,
): Record<string, number> {
  const next: Record<string, number> = {};

  for (const project of projects) {
    const base = baseWeights[project.id] ?? getProjectWeight(project, getTodayAnchor());
    const value = current[project.id] ?? base;
    const pullToBase = (base - value) * 0.24;
    const drift = (Math.random() * 2 - 1) * base * 0.13;
    const excursion =
      Math.random() < 0.18 ? (Math.random() < 0.5 ? -1 : 1) * base * 0.08 : 0;

    next[project.id] = clamp(
      value + pullToBase + drift + excursion,
      base * 0.82,
      base * 1.22,
    );
  }

  return next;
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Full-screen living mosaic. It renders behind the login card, is purely
 * decorative for assistive technologies and changes smoothly over time:
 * relative tile area follows the project's importance coefficient multiplied
 * by its duration factor on every frame.
 */
export function ProjectMosaic() {
  const compact = useMediaQuery(COMPACT_QUERY);
  const phoneCompact = useMediaQuery(PHONE_LAYOUT_QUERY);
  const prefersReducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const [lowPower] = useState(isLowPowerDevice);
  const calm = prefersReducedMotion || lowPower;
  const modeKey = `${compact ? (phoneCompact ? 'phone' : 'compact') : 'full'}-${calm ? 'calm' : 'live'}`;

  return (
    <MosaicCanvas
      key={modeKey}
      compact={compact}
      phoneCompact={phoneCompact}
      reducedMotion={calm}
    />
  );
}

function MosaicCanvas({
  compact,
  phoneCompact,
  reducedMotion,
}: {
  compact: boolean;
  phoneCompact: boolean;
  reducedMotion: boolean;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const groupElsRef = useRef(new Map<string, HTMLDivElement>());
  const tileElsRef = useRef(new Map<string, HTMLDivElement>());
  const [isRevealed, setIsRevealed] = useState(false);

  const activeCategories = useMemo<readonly Category[]>(
    () =>
      compact
        ? CATEGORIES.filter((category) => GROUP_IDS.includes(category.id))
        : CATEGORIES,
    [compact],
  );

  const activeProjects = useMemo<readonly Project[]>(() => {
    if (!compact) return PROJECTS;
    const ids = phoneCompact ? PHONE_IDS : COMPACT_IDS;
    return PROJECTS.filter((project) => ids.includes(project.id));
  }, [compact, phoneCompact]);

  const projectById = useMemo(
    () => new Map(activeProjects.map((project) => [project.id, project])),
    [activeProjects],
  );

  // Freeze "today" for this mount so all tiles share the same reporting day.
  const todayAnchor = useMemo(() => getTodayAnchor(), []);

  const [initialLayout] = useState<MosaicLayout>(() => {
    const viewport = getViewport();
    return computeMosaicLayout({
      width: viewport.width,
      height: viewport.height,
      categories: activeCategories,
      projects: activeProjects,
      weights: createBaseWeights(activeProjects, todayAnchor),
      compact,
    });
  });

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    let disposed = false;
    const baseWeights = createBaseWeights(activeProjects, todayAnchor);
    const weights = { ...baseWeights };

    let tween: WeightTween | null = null;
    let rafId: number | null = null;
    let timerId: number | null = null;
    let resizeRafId: number | null = null;
    let morphingEnabled = !reducedMotion;
    let lastPaintTime = 0;
    let lastRafTime = 0;
    let averageFrameDelta = 0;
    let frameSamples = 0;

    function measureStage(): { width: number; height: number } {
      const box = stage!.getBoundingClientRect();
      if (box.width < 1 || box.height < 1) return getViewport();
      return { width: box.width, height: box.height };
    }

    function computeLayout(weightsToUse: Readonly<Record<string, number>>): MosaicLayout {
      const { width, height } = measureStage();
      return computeMosaicLayout({
        width,
        height,
        categories: activeCategories,
        projects: activeProjects,
        weights: weightsToUse,
        compact,
      });
    }

    function paintLayout(layout: MosaicLayout) {
      for (const group of layout.groups) {
        const element = groupElsRef.current.get(group.id);
        if (!element) continue;

        element.style.transform = `translate3d(${round(group.rect.x)}px, ${round(group.rect.y)}px, 0)`;
        element.style.width = `${round(group.rect.w)}px`;
        element.style.height = `${round(group.rect.h)}px`;
        element.style.setProperty('--group-header-height', `${group.headerHeight}px`);
      }

      for (const tile of layout.tiles) {
        const element = tileElsRef.current.get(tile.id);
        if (!element) continue;

        element.style.transform = `translate3d(${round(tile.rect.x)}px, ${round(tile.rect.y)}px, 0)`;
        element.style.width = `${round(tile.rect.w)}px`;
        element.style.height = `${round(tile.rect.h)}px`;
      }
    }

    function finishTween(activeTween: WeightTween) {
      for (const project of activeProjects) {
        weights[project.id] = activeTween.to[project.id] ?? baseWeights[project.id] ?? 1;
      }
      paintLayout(computeLayout(weights));
      rafId = null;
      tween = null;
    }

    function tick(now: number) {
      const activeTween = tween;
      if (!activeTween) {
        rafId = null;
        return;
      }

      if (lastRafTime > 0) {
        const delta = now - lastRafTime;
        if (delta > 0 && delta < 250) {
          averageFrameDelta = averageFrameDelta === 0 ? delta : averageFrameDelta * 0.86 + delta * 0.14;
          frameSamples += 1;
        }
      }
      lastRafTime = now;

      // If the machine cannot keep up even at the throttled rate, stop morphing
      // after this cycle so the page stays responsive.
      if (frameSamples > 8 && averageFrameDelta > SLOW_FRAME_DELTA_MS) {
        morphingEnabled = false;
        finishTween(activeTween);
        return;
      }

      const raw = clamp((now - activeTween.start) / activeTween.duration, 0, 1);
      if (raw >= 1) {
        finishTween(activeTween);
        return;
      }

      const frameInterval = averageFrameDelta > 21 ? SLOW_FRAME_MS : TARGET_FRAME_MS;
      if (lastPaintTime > 0 && now - lastPaintTime < frameInterval) {
        rafId = requestAnimationFrame(tick);
        return;
      }
      lastPaintTime = now;

      const eased = easeInOutCubic(raw);
      for (const project of activeProjects) {
        const from = activeTween.from[project.id] ?? baseWeights[project.id] ?? 1;
        const to = activeTween.to[project.id] ?? from;
        weights[project.id] = from + (to - from) * eased;
      }

      paintLayout(computeLayout(weights));
      rafId = requestAnimationFrame(tick);
    }

    function startMorph(duration: number) {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      lastPaintTime = 0;
      lastRafTime = 0;
      averageFrameDelta = 0;
      frameSamples = 0;

      tween = {
        from: { ...weights },
        to: createNextWeights(weights, activeProjects, baseWeights),
        start: performance.now(),
        duration,
      };
      rafId = requestAnimationFrame(tick);
    }

    function scheduleCycle(delay: number) {
      if (!morphingEnabled) return;
      if (timerId !== null) clearTimeout(timerId);
      timerId = window.setTimeout(runCycle, delay);
    }

    function runCycle() {
      timerId = null;
      if (disposed || !morphingEnabled) return;

      if (document.hidden) {
        scheduleCycle(2500);
        return;
      }

      if (tween) {
        scheduleCycle(400);
        return;
      }

      const duration = 2400 + Math.random() * 900;
      startMorph(duration);
      // Long idle pauses keep CPU/GPU usage low between short smooth morphs.
      scheduleCycle(duration + 6000 + Math.random() * 3500);
    }

    const handleVisibilityChange = () => {
      if (document.hidden) {
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        if (timerId !== null) {
          clearTimeout(timerId);
          timerId = null;
        }
        tween = null;
      } else if (morphingEnabled) {
        scheduleCycle(2200 + Math.random() * 1200);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    // Snap imperatively to the real stage size before the browser paints.
    const initialSize = measureStage();
    paintLayout(computeLayout(weights));
    setIsRevealed(true);

    let lastWidth = initialSize.width;
    let lastHeight = initialSize.height;

    const resizeObserver = new ResizeObserver(() => {
      if (resizeRafId !== null) cancelAnimationFrame(resizeRafId);
      resizeRafId = requestAnimationFrame(() => {
        resizeRafId = null;
        if (disposed) return;

        const nextSize = measureStage();
        if (
          Math.abs(nextSize.width - lastWidth) < 0.5 &&
          Math.abs(nextSize.height - lastHeight) < 0.5
        ) {
          return;
        }

        lastWidth = nextSize.width;
        lastHeight = nextSize.height;
        paintLayout(computeLayout(weights));
      });
    });
    resizeObserver.observe(stage);

    if (!reducedMotion) {
      scheduleCycle(3400 + Math.random() * 1800);
    }

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      resizeObserver.disconnect();
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (timerId !== null) clearTimeout(timerId);
      if (resizeRafId !== null) cancelAnimationFrame(resizeRafId);
    };
  }, [activeCategories, activeProjects, compact, reducedMotion, todayAnchor]);

  return (
    <div
      ref={stageRef}
      className={`mosaic${isRevealed ? ' is-revealed' : ''}`}
      data-layout={compact ? 'compact' : 'full'}
      data-motion={reducedMotion ? 'calm' : 'live'}
      aria-hidden="true"
    >
      {initialLayout.groups.map((group, index) => {
        const style = {
          '--group-h': group.hue.toFixed(1),
          '--group-s': `${group.saturation.toFixed(1)}%`,
          '--group-l': `${group.lightness.toFixed(1)}%`,
          '--group-header-height': `${group.headerHeight}px`,
          '--enter-index': index,
          transform: `translate3d(${round(group.rect.x)}px, ${round(group.rect.y)}px, 0)`,
          width: `${round(group.rect.w)}px`,
          height: `${round(group.rect.h)}px`,
        } as CSSProperties;

        return (
          <div
            key={group.id}
            ref={(node) => {
              if (node) groupElsRef.current.set(group.id, node);
              else groupElsRef.current.delete(group.id);
            }}
            className="mosaic__group"
            style={style}
          >
            <span className="mosaic__group-label">
              <span className="mosaic__group-dot" />
              <span className="mosaic__group-name">{group.name}</span>
            </span>
          </div>
        );
      })}

      {initialLayout.tiles.map((tile, index) => {
        const project = projectById.get(tile.id);
        if (!project) return null;

        const isOngoing = project.endDate === null;
        const period = getPeriodLabel(project);
        const durationDays = getDurationDays(project, todayAnchor);
        const duration = formatDurationLabel(durationDays);
        const calculatedSum = formatInteger(getCalculatedSum(project, todayAnchor));
        const style = {
          '--tile-h': tile.hue.toFixed(1),
          '--tile-s': `${tile.saturation.toFixed(1)}%`,
          '--tile-l': `${tile.lightness.toFixed(1)}%`,
          '--tile-l-hi': `${Math.min(tile.lightness + 4.5, 62).toFixed(1)}%`,
          '--tile-l-lo': `${Math.max(tile.lightness - 4.5, 20).toFixed(1)}%`,
          '--enter-index': index,
          transform: `translate3d(${round(tile.rect.x)}px, ${round(tile.rect.y)}px, 0)`,
          width: `${round(tile.rect.w)}px`,
          height: `${round(tile.rect.h)}px`,
        } as CSSProperties;

        return (
          <div
            key={tile.id}
            ref={(node) => {
              if (node) tileElsRef.current.set(tile.id, node);
              else tileElsRef.current.delete(tile.id);
            }}
            className="mosaic__tile"
            data-ink={tile.ink}
            style={style}
            title={`${project.name} · коэффициент важности ${project.importance.toFixed(1).replace('.', ',')} из 10 · награда ${project.reward} из 10 · ${isOngoing ? 'уже' : 'за'} ${duration} · расчётная сумма ${calculatedSum}`}
          >
            <div className="mosaic__tile-face">
              <div className="mosaic__tile-spot" />
              <div className="mosaic__tile-inner">
                <span className="mosaic__tile-top">
                  <span className="mosaic__tile-name">{project.name}</span>
                  <span className="mosaic__tile-sum" title={`Расчётная сумма: ${calculatedSum}`}>
                    <span className="mosaic__tile-sum-sign" aria-hidden="true">
                      ∑
                    </span>
                    <span>{calculatedSum}</span>
                  </span>
                </span>

                <span className="mosaic__tile-meta">
                  <span className="mosaic__tile-period">{period}</span>
                  <span
                    className={`mosaic__tile-duration${isOngoing ? ' mosaic__tile-duration--ongoing' : ''}`}
                  >
                    {duration}
                  </span>
                </span>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
