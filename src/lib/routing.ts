export const NAVIGATE_EVENT = 'showcase:navigate';

export interface AppLocation {
  pathname: string;
  search: string;
}

function normalizePathname(pathname: string): string {
  if (!pathname || pathname === '/') return '/';
  const normalized = pathname.replace(/\/+$/, '');
  return normalized || '/';
}

export function getLocation(): AppLocation {
  if (typeof window === 'undefined') return { pathname: '/', search: '' };
  return {
    pathname: normalizePathname(window.location.pathname),
    search: window.location.search,
  };
}

/** `/projects/:id` → id; для остальных маршрутов null. */
export function parseProjectIdFromPath(pathname: string): string | null {
  const match = /^\/projects\/([^/]+)\/?$/.exec(pathname);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

export function isAdminPath(pathname: string): boolean {
  return normalizePathname(pathname) === '/admin';
}

export function isDashboardPath(pathname: string): boolean {
  return normalizePathname(pathname) === '/dashboard';
}

export const DASHBOARD_PATH = '/dashboard';

export function projectPath(projectId: string): string {
  return `/projects/${encodeURIComponent(projectId)}`;
}

export function navigate(to: string, options: { replace?: boolean } = {}): void {
  if (typeof window === 'undefined') return;
  const current = `${window.location.pathname}${window.location.search}`;
  if (to === current) return;
  if (options.replace) window.history.replaceState(null, '', to);
  else window.history.pushState(null, '', to);
  window.dispatchEvent(new Event(NAVIGATE_EVENT));
}

export function subscribeLocation(listener: () => void): () => void {
  window.addEventListener('popstate', listener);
  window.addEventListener(NAVIGATE_EVENT, listener);
  return () => {
    window.removeEventListener('popstate', listener);
    window.removeEventListener(NAVIGATE_EVENT, listener);
  };
}
