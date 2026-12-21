import type { WorkspaceFilterPayload } from './dataApi';
import type { ProjectDateSort, ProjectPeriod, WorkStatus } from './projectsStore';

const PERIOD_RE = /^(month|quarter|year|all|year:\d{4})$/;
const VALID_STATUSES: WorkStatus[] = ['active', 'completed', 'overdue'];

export const DEFAULT_WORKSPACE_FILTERS: WorkspaceFilterPayload = {
  period: 'year',
  sort: 'date-desc',
  query: '',
  directionIds: [],
  statuses: [],
  assigneeIds: [],
};

function parseList(value: string | null): string[] {
  if (!value) return [];
  const result: string[] = [];
  const seen = new Set<string>();
  for (const part of value.split(',')) {
    const item = part.trim();
    if (!item || seen.has(item)) continue;
    seen.add(item);
    result.push(item);
  }
  return result;
}

export function parseWorkspaceFilters(search: string): WorkspaceFilterPayload {
  const params = new URLSearchParams(search);
  const rawPeriod = params.get('period') || '';
  const period: ProjectPeriod = PERIOD_RE.test(rawPeriod)
    ? (rawPeriod as ProjectPeriod)
    : DEFAULT_WORKSPACE_FILTERS.period;
  const sort: ProjectDateSort =
    params.get('sort') === 'date-asc' ? 'date-asc' : DEFAULT_WORKSPACE_FILTERS.sort;
  const query = (params.get('q') || '').trim().slice(0, 120);
  const statuses = parseList(params.get('statuses')).filter((status): status is WorkStatus =>
    VALID_STATUSES.includes(status as WorkStatus),
  );
  return {
    period,
    sort,
    query,
    directionIds: parseList(params.get('directions')),
    statuses,
    assigneeIds: parseList(params.get('assignees')),
  };
}

export function serializeWorkspaceFilters(filters: WorkspaceFilterPayload): string {
  const params = new URLSearchParams();
  if (filters.period !== DEFAULT_WORKSPACE_FILTERS.period) params.set('period', filters.period);
  if (filters.sort !== DEFAULT_WORKSPACE_FILTERS.sort) params.set('sort', filters.sort);
  const query = filters.query.trim();
  if (query) params.set('q', query);
  if (filters.directionIds.length > 0) params.set('directions', filters.directionIds.join(','));
  if (filters.statuses.length > 0) params.set('statuses', filters.statuses.join(','));
  if (filters.assigneeIds.length > 0) params.set('assignees', filters.assigneeIds.join(','));
  const search = params.toString();
  return search ? `?${search}` : '';
}
